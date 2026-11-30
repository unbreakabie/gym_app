// Reads the club's data from Supabase into the same AppState shape the screens already use,
// and turns screen actions into database calls. What each person may see or change is
// enforced by the database (row level security), not here.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AppState, ClassSession, ClassType, Client, Notification, PayMethod, Session, Trainer,
  addDays, localIso, monthlyFee, monthLabel, paymentStatus,
} from './data';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export type WhoAmI =
  | { role: 'trainer'; staff_id: string; is_owner: boolean; name: string }
  | { role: 'client'; client_id: string; name: string }
  | { role: 'none'; email: string };

export const toSession = (w: WhoAmI): Session | null =>
  w.role === 'trainer' ? { role: 'trainer', staffId: w.staff_id, isOwner: w.is_owner, name: w.name }
    : w.role === 'client' ? { role: 'client', clientId: w.client_id, name: w.name }
      : null;

const local = (ts: string | null | undefined) => (ts ? localIso(new Date(ts)) : undefined);
const num = (x: unknown) => (x == null ? 0 : Number(x));

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

function mapClient(r: Row): Client {
  const notes = Array.isArray(r.client_notes) ? r.client_notes[0] : r.client_notes;
  return {
    id: r.id, name: r.name, phone: r.phone, email: r.email,
    planId: r.plan_id, founder: r.founder, dueDay: r.due_day, joined: r.joined,
    goal: r.goal, notes: notes?.notes ?? '', workoutId: r.workout_id,
    weeklyGoal: r.weekly_goal, trainerId: r.trainer_id,
    riskSnoozeUntil: r.risk_snooze_until ?? undefined, contactedAt: local(r.contacted_at),
    payments: (r.payments ?? []).map((p: Row) => ({ month: p.month, amount: num(p.amount), paidAt: local(p.paid_at), method: p.method ?? undefined })),
    metrics: (r.metrics ?? []).map((m: Row) => ({ date: m.date, weight: num(m.weight), fat: num(m.fat) }))
      .sort((a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date)),
    prs: (r.prs ?? []).map((p: Row) => ({ name: p.name, value: num(p.value), prev: num(p.prev) })),
    checkins: (r.checkins ?? []).map((c: Row) => local(c.at)!).sort().reverse(),
    workoutLog: (r.workout_logs ?? []).map((l: Row) => ({ date: local(l.at)!, day: l.day_name }))
      .sort((a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)),
    notifications: (r.notifications ?? []).map((n: Row): Notification => ({ id: n.id, date: local(n.created_at)!, title: n.title, body: n.body, read: n.read, kind: n.kind }))
      .sort((a: Notification, b: Notification) => b.date.localeCompare(a.date)).slice(0, 60),
  };
}

const filler = (n: number, tag: string) => Array.from({ length: Math.max(0, n) }, (_, i) => `_${tag}${i}`);

/** Loads everything the signed-in person is allowed to see. */
export async function loadState(sb: SupabaseClient, session: Session, today = new Date()): Promise<AppState> {
  const from = addDays(today, -14).toISOString();
  const to = addDays(today, 35).toISOString();
  const staff = session.role === 'trainer';

  const [plans, workouts, ann, coaches, clients, classes, counts, roster, team] = await Promise.all([
    sb.from('plans').select('*').order('sort'),
    sb.from('workouts').select('*').order('created_at'),
    sb.from('announcements').select('*').order('created_at', { ascending: false }).limit(20),
    sb.rpc('coaches'),
    sb.from('clients').select('*, payments(*), metrics(*), prs(*), checkins(at), workout_logs(at, day_name), notifications(*), client_notes(notes)').order('name'),
    sb.from('classes').select('*').gte('starts_at', from).lt('starts_at', to).order('starts_at'),
    sb.rpc('class_counts', { p_from: from, p_to: to }),
    staff ? sb.rpc('class_roster', { p_from: from, p_to: to }) : Promise.resolve({ data: [], error: null }),
    staff ? sb.from('staff').select('*').order('created_at') : Promise.resolve({ data: [], error: null }),
  ]);

  const coachName = new Map<string, string>((check<Row[]>(coaches, 'coaches') ?? []).map(c => [c.id, c.name]));
  const countBy = new Map<string, Row>((check<Row[]>(counts, 'class_counts') ?? []).map(c => [c.class_id, c]));
  const people: Record<string, string> = {};
  const rosterBy = new Map<string, { booked: string[]; waitlist: string[] }>();
  for (const r of check<Row[]>(roster as never, 'class_roster') ?? []) {
    people[r.client_id] = r.client_name;
    const e = rosterBy.get(r.class_id) ?? { booked: [], waitlist: [] };
    (r.status === 'booked' ? e.booked : e.waitlist).push(r.client_id);
    rosterBy.set(r.class_id, e);
  }
  const me = session.clientId;

  const classList: ClassSession[] = (check<Row[]>(classes, 'classes') ?? []).map(r => {
    let attendees: string[]; let waitlist: string[];
    if (staff) {
      const e = rosterBy.get(r.id);
      attendees = e?.booked ?? []; waitlist = e?.waitlist ?? [];
    } else {
      // Clients only learn how many places are taken, plus their own place.
      const c = countBy.get(r.id);
      const booked = num(c?.booked), waiting = num(c?.waiting);
      attendees = c?.my_status === 'booked' && me ? [me, ...filler(booked - 1, 'b')] : filler(booked, 'b');
      waitlist = filler(waiting, 'w');
      if (c?.my_status === 'waitlist' && me) waitlist.splice(Math.max(0, num(c.my_pos) - 1), 1, me);
    }
    return {
      id: r.id, type: r.type as ClassType, title: r.title, coach: coachName.get(r.trainer_id) ?? 'Pulse',
      start: local(r.starts_at)!, duration: r.duration_min, capacity: r.capacity,
      attendees, waitlist, cancelled: r.cancelled, trainerId: r.trainer_id,
    };
  });

  const trainers: Trainer[] = (check<Row[]>(team as never, 'staff') ?? []).map(t => ({
    id: t.id, name: t.name, email: t.email, phone: t.phone, isOwner: t.is_owner, active: t.active, signedUp: !!t.profile_id,
  }));

  return {
    version: 3,
    plans: (check<Row[]>(plans, 'plans') ?? []).map(p => ({ id: p.id, name: p.name, price: num(p.price), desc: p.description, perks: p.perks ?? [] })),
    workouts: (check<Row[]>(workouts, 'workouts') ?? []).map(w => ({ id: w.id, name: w.name, focus: w.focus, days: w.days ?? [] })),
    announcements: (check<Row[]>(ann, 'announcements') ?? []).map(a => ({ id: a.id, date: local(a.created_at)!, title: a.title, body: a.body, tag: a.tag })),
    clients: (check<Row[]>(clients, 'clients') ?? []).map(mapClient),
    classes: classList,
    trainers: trainers.length ? trainers : [...coachName].map(([id, name]) => ({ id, name, email: '', phone: '', isOwner: false, active: true })),
    people,
    session,
  };
}

/** Tables whose changes refresh the screens on every phone. */
export const LIVE_TABLES = ['classes', 'bookings', 'payments', 'notifications', 'clients', 'checkins', 'announcements'];

const PATCH_COLUMNS: Partial<Record<keyof Client, string>> = {
  name: 'name', phone: 'phone', email: 'email', planId: 'plan_id', founder: 'founder', dueDay: 'due_day',
  goal: 'goal', workoutId: 'workout_id', weeklyGoal: 'weekly_goal', trainerId: 'trainer_id',
  riskSnoozeUntil: 'risk_snooze_until',
};

/** Database calls behind each screen action. Each throws a readable error on failure. */
export function liveApi(sb: SupabaseClient, getState: () => AppState) {
  const run = async (p: PromiseLike<{ error: { message: string } | null; data?: unknown }>, what: string) => {
    const r = await p;
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.data;
  };
  const session = () => getState().session!;
  const notify = (clientIds: string[], title: string, body: string, kind: Notification['kind']) =>
    clientIds.length ? run(sb.from('notifications').insert(clientIds.map(client_id => ({ client_id, title, body, kind }))), 'notificar') : Promise.resolve(null);

  return {
    async book(classId: string) {
      return (await run(sb.rpc('book_class', { p_class: classId }), 'reservar')) as 'booked' | 'waitlist';
    },
    async cancelBooking(classId: string, clientId: string) {
      const self = clientId === session().clientId;
      await run(sb.rpc('cancel_booking', { p_class: classId, p_client: self ? null : clientId }), 'cancelar reserva');
    },
    async markPaid(clientId: string, month: string, method: PayMethod) {
      const s = getState();
      const c = s.clients.find(x => x.id === clientId)!;
      await run(sb.from('payments').upsert({
        client_id: clientId, month, amount: monthlyFee(s, c), paid_at: new Date().toISOString(), method, recorded_by: session().staffId ?? null,
      }, { onConflict: 'client_id,month' }), 'registar pagamento');
      await notify([clientId], 'Pagamento recebido', `Mensalidade de ${monthLabel(month)} confirmada (${method}). Obrigado.`, 'payment');
    },
    async unmarkPaid(clientId: string, month: string) {
      await run(sb.from('payments').update({ paid_at: null, method: null }).eq('client_id', clientId).eq('month', month), 'anular pagamento');
    },
    async remind(clientIds: string[], month: string) {
      await notify(clientIds, 'Lembrete de pagamento', `A mensalidade de ${monthLabel(month)} ainda não foi paga. Fala com o teu PT para pagar.`, 'payment');
    },
    overdue(month: string) {
      return getState().clients.filter(c => c.joined.slice(0, 7) <= month && paymentStatus(c, month) === 'overdue').map(c => c.id);
    },
    async announce(title: string, body: string, tag: string) {
      return (await run(sb.rpc('announce', { p_title: title, p_body: body, p_tag: tag }), 'publicar aviso')) as number;
    },
    async addClass(c: Omit<ClassSession, 'id' | 'attendees' | 'waitlist'>) {
      await run(sb.from('classes').insert({
        trainer_id: c.trainerId ?? session().staffId, type: c.type, title: c.title,
        starts_at: new Date(c.start).toISOString(), duration_min: c.duration, capacity: c.capacity,
      }), 'criar aula');
    },
    async cancelClass(id: string, message?: string) {
      return (await run(sb.rpc('cancel_class', { p_class: id, p_message: message ?? null }), 'cancelar aula')) as number;
    },
    async addClient(d: Pick<Client, 'name' | 'phone' | 'email' | 'planId' | 'founder' | 'goal'> & { trainerId?: string }) {
      const today = new Date();
      const row = (await run(sb.from('clients').insert({
        trainer_id: d.trainerId ?? session().staffId, name: d.name, phone: d.phone, email: d.email.trim().toLowerCase(),
        plan_id: d.planId, founder: d.founder, goal: d.goal, due_day: Math.min(today.getDate(), 28),
      }).select('id').single(), 'adicionar cliente')) as { id: string };
      await notify([row.id], 'Bem-vindo ao Pulse', 'A tua conta está ativa. Reserva já a tua primeira aula.', 'news');
    },
    async updateClient(id: string, patch: Partial<Client>) {
      const cur = getState().clients.find(c => c.id === id);
      const cols: Row = {};
      for (const [k, col] of Object.entries(PATCH_COLUMNS)) {
        if (k in patch) cols[col!] = (patch as Row)[k] ?? null;
      }
      if ('contactedAt' in patch) cols.contacted_at = patch.contactedAt ? new Date(patch.contactedAt).toISOString() : null;
      if (typeof cols.email === 'string') cols.email = cols.email.trim().toLowerCase();
      if (Object.keys(cols).length) await run(sb.from('clients').update(cols).eq('id', id), 'guardar cliente');
      if ('notes' in patch) {
        await run(sb.from('client_notes').upsert({ client_id: id, notes: patch.notes ?? '', updated_at: new Date().toISOString() }), 'guardar notas');
      }
      if (patch.notifications && cur) {
        const known = new Set(cur.notifications.map(n => n.id));
        const fresh = patch.notifications.filter(n => !known.has(n.id));
        await Promise.all(fresh.map(n => notify([id], n.title, n.body, n.kind)));
      }
    },
    async addMetric(clientId: string, m: { date: string; weight: number; fat: number }) {
      await run(sb.from('metrics').insert({ client_id: clientId, date: m.date.slice(0, 10), weight: m.weight, fat: m.fat }), 'guardar avaliação');
    },
    async checkIn(clientId: string) {
      const self = clientId === session().clientId;
      return (await run(sb.rpc('check_in', { p_client: self ? null : clientId }), 'check-in')) as boolean;
    },
    async logWorkout(day: string) {
      await run(sb.rpc('log_workout', { p_day: day }), 'registar treino');
    },
    async readNotifications() {
      await run(sb.rpc('mark_notifications_read'), 'notificações');
    },
    async setWeeklyGoal(clientId: string, goal: number) {
      if (session().role === 'client') await run(sb.rpc('set_weekly_goal', { p_goal: goal }), 'objetivo');
      else await run(sb.from('clients').update({ weekly_goal: goal }).eq('id', clientId), 'objetivo');
    },
    async addTrainer(t: { name: string; email: string; phone: string; isOwner: boolean }) {
      await run(sb.from('staff').insert({ name: t.name, email: t.email.trim().toLowerCase(), phone: t.phone, is_owner: t.isOwner }), 'adicionar PT');
    },
    async setTrainerActive(id: string, active: boolean) {
      await run(sb.from('staff').update({ active }).eq('id', id), 'atualizar PT');
    },
    async generateSchedule(weeks: number) {
      return (await run(sb.rpc('generate_schedule', { p_weeks: weeks }), 'gerar horário')) as number;
    },
  };
}

export type LiveApi = ReturnType<typeof liveApi>;

/** Turns database errors into short Portuguese messages for the toast. */
export function friendly(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  if (/duplicate key.*email/i.test(m)) return 'Já existe alguém com esse email';
  if (/row-level security|not allowed|permission denied|42501/i.test(m)) return 'Não tens permissão para isto';
  if (/class cancelled/.test(m)) return 'Esta aula foi cancelada';
  if (/already started/.test(m)) return 'Esta aula já começou';
  if (/Failed to fetch|Network request failed|network/i.test(m)) return 'Sem ligação. Tenta outra vez';
  return 'Algo correu mal. Tenta outra vez';
}
