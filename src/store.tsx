// Shared app state for both the client and the trainer app.
//
// Two modes behind the same actions:
//  * live: the club's real data in Supabase, after signing in with an email code.
//  * demo: example data kept on this phone (AsyncStorage), for showing the app.
// Screens don't need to know which one is running, except where `live` changes the wording.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AppState, Announcement, ClassSession, Client, Metric, Notification, PayMethod, Trainer,
  addDays, ensureSchedule, localIso, monthKey, monthLabel, paymentStatus, seed, uid,
} from './data';
import { sb, hasBackend } from './supabase';
import { LIVE_TABLES, WhoAmI, friendly, liveApi, loadState, toSession } from './live';

const KEY = 'pulse-app-state-v2';
const MODE_KEY = 'pulse-mode';

export type AuthStatus = 'loading' | 'signedOut' | 'noAccess' | 'ready';
type NewClient = Pick<Client, 'name' | 'phone' | 'email' | 'planId' | 'founder' | 'goal'> & { trainerId?: string };
type NewTrainer = { name: string; email: string; phone: string; isOwner: boolean };

interface Store {
  s: AppState;
  ready: boolean;
  /** True when showing the club's real data. */
  live: boolean;
  /** A Supabase project is configured, so real sign-in is available. */
  hasBackend: boolean;
  auth: { status: AuthStatus; email?: string };
  toastMsg: string | null;
  toast: (msg: string) => void;
  /** Sends a 6-digit code by email. Returns an error message, or null. */
  sendCode: (email: string) => Promise<string | null>;
  /** Checks the code and signs in. Returns an error message, or null. */
  verifyCode: (email: string, code: string) => Promise<string | null>;
  startDemo: () => void;
  refresh: () => Promise<void>;
  /** Demo only: sign in as a client (client id) or a PT (staff id). */
  login: (role: 'client' | 'trainer', id?: string) => void;
  logout: () => void;
  resetDemo: () => void;
  book: (classId: string, clientId: string) => void;
  cancelBooking: (classId: string, clientId: string) => void;
  markPaid: (clientId: string, month: string, method: PayMethod) => void;
  unmarkPaid: (clientId: string, month: string) => void;
  remind: (clientId: string, month: string) => void;
  remindAll: (month: string) => number;
  announce: (title: string, body: string, tag: string) => void;
  addClass: (c: Omit<ClassSession, 'id' | 'attendees' | 'waitlist'>) => void;
  cancelClass: (id: string, message?: string) => void;
  addClient: (c: NewClient) => void;
  updateClient: (id: string, patch: Partial<Client>) => void;
  addMetric: (clientId: string, m: Metric) => void;
  checkIn: (clientId: string) => void;
  logWorkout: (clientId: string, day: string) => void;
  readNotifications: (clientId: string) => void;
  setWeeklyGoal: (clientId: string, goal: number) => void;
  snoozeRisk: (clientId: string, days?: number) => void;
  markContacted: (clientId: string) => void;
  addTrainer: (t: NewTrainer) => void;
  setTrainerActive: (id: string, active: boolean) => void;
  generateSchedule: (weeks: number) => void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

const note = (title: string, body: string, kind: Notification['kind']): Notification =>
  ({ id: uid(), date: localIso(new Date()), title, body, read: false, kind });

const EMPTY: AppState = { version: 3, plans: [], clients: [], classes: [], workouts: [], announcements: [], session: null, trainers: [] };

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [demo, setDemo] = useState<AppState>(() => seed());
  const [liveS, setLiveS] = useState<AppState>(EMPTY);
  const [mode, setMode] = useState<'demo' | 'live'>(hasBackend ? 'live' : 'demo');
  const [auth, setAuth] = useState<{ status: AuthStatus; email?: string }>({ status: hasBackend ? 'loading' : 'signedOut' });
  const [demoReady, setDemoReady] = useState(false);
  const [toastMsg, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveRef = useRef(liveS);
  liveRef.current = liveS;

  const toast = useCallback((msg: string) => {
    setToast(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  /* ---------------- demo data on this phone ---------------- */
  useEffect(() => {
    (async () => {
      try {
        const [raw, savedMode] = await Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(MODE_KEY)]);
        if (raw) {
          const saved = JSON.parse(raw) as AppState;
          const fresh = seed();
          saved.clients = saved.clients.map((c, i) => ({ ...c, weeklyGoal: c.weeklyGoal ?? 3, trainerId: c.trainerId ?? (i % 3 === 2 ? 't2' : 't1') }));
          saved.classes = ensureSchedule(saved.classes, saved.clients.map(c => c.id)).map(c => ({ ...c, trainerId: c.trainerId ?? (c.coach === 'Nídia' ? 't2' : 't1') }));
          // Demo saved before the Admin account existed: add it, and Mike becomes a regular PT.
          saved.trainers = saved.trainers?.some(t => t.id === 't0') ? saved.trainers : fresh.trainers;
          setDemo(saved);
        }
        if (hasBackend && savedMode === 'demo') setMode('demo');
      } catch { /* fall back to seed */ }
      setDemoReady(true);
    })();
  }, []);

  useEffect(() => {
    if (demoReady) AsyncStorage.setItem(KEY, JSON.stringify(demo)).catch(() => {});
  }, [demo, demoReady]);

  useEffect(() => {
    if (demoReady && hasBackend) AsyncStorage.setItem(MODE_KEY, mode).catch(() => {});
  }, [mode, demoReady]);

  /* ---------------- live data from Supabase ---------------- */
  const signedIn = useCallback(async (email?: string) => {
    if (!sb) return;
    const { data, error } = await sb.rpc('whoami');
    if (error) { setAuth({ status: 'signedOut' }); toast(friendly(error)); return; }
    const session = toSession(data as WhoAmI);
    if (!session) { setLiveS(EMPTY); setAuth({ status: 'noAccess', email: (data as { email?: string }).email ?? email }); return; }
    try {
      setLiveS(await loadState(sb, session));
      setAuth({ status: 'ready', email });
    } catch (e) {
      toast(friendly(e));
      setAuth({ status: 'signedOut' });
    }
  }, [toast]);

  const refresh = useCallback(async () => {
    const session = liveRef.current.session;
    if (!sb || !session) return;
    try { setLiveS(await loadState(sb, session)); } catch (e) { toast(friendly(e)); }
  }, [toast]);

  useEffect(() => {
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      if (data.session) signedIn(data.session.user.email);
      else setAuth({ status: 'signedOut' });
    });
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { setLiveS(EMPTY); setAuth({ status: 'signedOut' }); }
    });
    return () => sub.subscription.unsubscribe();
  }, [signedIn]);

  // When anything changes in the club (a booking, a payment, a notification), refresh.
  const sessionKey = liveS.session ? `${liveS.session.role}:${liveS.session.staffId ?? liveS.session.clientId}` : '';
  useEffect(() => {
    if (!sb || !sessionKey) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const later = () => { if (pending) clearTimeout(pending); pending = setTimeout(refresh, 400); };
    const channel = sb.channel(`pulse-${sessionKey}`);
    for (const table of LIVE_TABLES) channel.on('postgres_changes', { event: '*', schema: 'public', table }, later);
    channel.subscribe();
    return () => { if (pending) clearTimeout(pending); sb?.removeChannel(channel); };
  }, [sessionKey, refresh]);

  const api = useMemo(() => (sb ? liveApi(sb, () => liveRef.current) : null), []);

  /* ---------------- demo actions ---------------- */
  const s = demo, setS = setDemo;
  const mapClient = (id: string, f: (c: Client) => Client) =>
    setS(p => ({ ...p, clients: p.clients.map(c => (c.id === id ? f(c) : c)) }));

  const demoStore = useMemo<Omit<Store, 's' | 'ready' | 'live' | 'hasBackend' | 'auth' | 'toastMsg' | 'toast' | 'sendCode' | 'verifyCode' | 'startDemo' | 'refresh'>>(() => ({
    login: (role, id) => setS(p => {
      if (role !== 'trainer') return { ...p, session: { role, clientId: id } };
      const t = (p.trainers ?? []).find(x => x.id === id) ?? (p.trainers ?? [])[0];
      return { ...p, session: { role, staffId: t?.id ?? 't1', isOwner: t?.isOwner ?? true, name: t?.name ?? 'Mike' } };
    }),
    logout: () => {
      setS(p => ({ ...p, session: null }));
      if (hasBackend) setMode('live');
    },
    resetDemo: () => { setS({ ...seed(), session: s.session }); toast('Dados de demonstração repostos'); },

    book: (classId, clientId) => {
      const cls = s.classes.find(c => c.id === classId);
      if (!cls) return;
      const full = cls.attendees.length >= cls.capacity;
      setS(p => ({
        ...p, classes: p.classes.map(c => c.id !== classId ? c : full
          ? { ...c, waitlist: [...c.waitlist, clientId] }
          : { ...c, attendees: [...c.attendees, clientId] }),
      }));
      toast(full ? 'Ficaste em lista de espera' : 'Reserva confirmada');
    },
    cancelBooking: (classId, clientId) => {
      setS(p => ({
        ...p,
        classes: p.classes.map(c => {
          if (c.id !== classId) return c;
          let attendees = c.attendees.filter(x => x !== clientId);
          let waitlist = c.waitlist.filter(x => x !== clientId);
          if (attendees.length < c.capacity && waitlist.length) { attendees = [...attendees, waitlist[0]]; waitlist = waitlist.slice(1); }
          return { ...c, attendees, waitlist };
        }),
      }));
      toast('Reserva cancelada');
    },

    markPaid: (clientId, month, method) => {
      mapClient(clientId, c => {
        const exists = c.payments.some(x => x.month === month);
        const fee = Math.round(s.plans.find(pl => pl.id === c.planId)!.price * (c.founder ? 0.8 : 1) * 100) / 100;
        const payments = exists
          ? c.payments.map(x => x.month === month ? { ...x, paidAt: localIso(new Date()), method } : x)
          : [...c.payments, { month, amount: fee, paidAt: localIso(new Date()), method }];
        return { ...c, payments, notifications: [note('Pagamento recebido', `Mensalidade de ${monthLabel(month)} confirmada (${method}). Obrigado.`, 'payment'), ...c.notifications] };
      });
      toast(`Pagamento de ${monthLabel(month)} registado`);
    },
    unmarkPaid: (clientId, month) => {
      mapClient(clientId, c => ({ ...c, payments: c.payments.map(x => x.month === month ? { month: x.month, amount: x.amount } : x) }));
      toast('Pagamento anulado');
    },
    remind: (clientId, month) => {
      mapClient(clientId, c => ({ ...c, notifications: [note('Lembrete de pagamento', `A mensalidade de ${monthLabel(month)} ainda não foi paga. Podes pagar diretamente na app.`, 'payment'), ...c.notifications] }));
      toast('Lembrete enviado');
    },
    remindAll: (month) => {
      const se = s.session;
      const targets = s.clients
        .filter(c => !(se?.role === 'trainer' && !se.isOwner && c.trainerId !== se.staffId))
        .filter(c => paymentStatus(c, month) === 'overdue').map(c => c.id);
      setS(p => ({
        ...p, clients: p.clients.map(c => targets.includes(c.id)
          ? { ...c, notifications: [note('Lembrete de pagamento', `A mensalidade de ${monthLabel(month)} está em atraso. Podes pagar diretamente na app.`, 'payment'), ...c.notifications] }
          : c),
      }));
      toast(targets.length ? `${targets.length} lembretes enviados` : 'Ninguém em atraso');
      return targets.length;
    },

    announce: (title, body, tag) => {
      const a: Announcement = { id: uid(), date: localIso(new Date()), title, body, tag };
      setS(p => ({ ...p, announcements: [a, ...p.announcements], clients: p.clients.map(c => ({ ...c, notifications: [note(title, body, 'news'), ...c.notifications] })) }));
      toast('Aviso publicado para todos os clientes');
    },
    addClass: (c) => {
      setS(p => ({ ...p, classes: [...p.classes, { ...c, id: uid(), attendees: [], waitlist: [] }].sort((a, b) => a.start.localeCompare(b.start)) }));
      toast('Aula criada');
    },
    cancelClass: (id, message) => {
      const cls = s.classes.find(c => c.id === id);
      setS(p => ({
        ...p,
        classes: p.classes.map(c => c.id === id ? { ...c, cancelled: true } : c),
        clients: p.clients.map(c => cls && cls.attendees.includes(c.id)
          ? { ...c, notifications: [note('Aula cancelada', `${cls.title} de ${cls.start.slice(8, 10)}/${cls.start.slice(5, 7)} às ${cls.start.slice(11, 16)} foi cancelada.${message ? ` ${message}` : ''}`, 'class'), ...c.notifications] }
          : c),
      }));
      toast('Aula cancelada — clientes notificados');
    },
    addClient: (data) => {
      const today = new Date();
      const c: Client = {
        id: uid(), ...data, trainerId: data.trainerId ?? s.session?.staffId ?? 't1',
        dueDay: Math.min(today.getDate(), 28), joined: localIso(today).slice(0, 10), notes: '',
        workoutId: null, payments: [], metrics: [], prs: [], checkins: [], workoutLog: [], weeklyGoal: 3,
        notifications: [note('Bem-vindo ao Pulse', 'A tua conta está ativa. Reserva já a tua primeira aula.', 'news')],
      };
      setS(p => ({ ...p, clients: [c, ...p.clients] }));
      toast(`${data.name} adicionado`);
    },
    updateClient: (id, patch) => mapClient(id, c => ({ ...c, ...patch })),
    addMetric: (clientId, m) => { mapClient(clientId, c => ({ ...c, metrics: [...c.metrics, m] })); toast('Avaliação registada'); },
    checkIn: (clientId) => {
      const today = localIso(new Date()).slice(0, 10);
      const client = s.clients.find(c => c.id === clientId);
      if (client?.checkins.some(x => x.startsWith(today))) { toast('Check-in de hoje já registado'); return; }
      mapClient(clientId, c => ({ ...c, checkins: [localIso(new Date()), ...c.checkins] }));
      toast('Check-in registado');
    },
    logWorkout: (clientId, day) => {
      mapClient(clientId, c => ({ ...c, workoutLog: [{ date: localIso(new Date()), day }, ...c.workoutLog] }));
      toast('Treino concluído');
    },
    readNotifications: (clientId) => mapClient(clientId, c => ({ ...c, notifications: c.notifications.map(n => ({ ...n, read: true })) })),
    setWeeklyGoal: (clientId, goal) => { mapClient(clientId, c => ({ ...c, weeklyGoal: goal })); toast(`Objetivo: ${goal} treinos por semana`); },
    snoozeRisk: (clientId, days = 7) => {
      mapClient(clientId, c => ({ ...c, riskSnoozeUntil: localIso(addDays(new Date(), days)).slice(0, 10) }));
      toast(`Alerta adiado ${days} dias`);
    },
    markContacted: (clientId) => {
      mapClient(clientId, c => ({ ...c, contactedAt: localIso(new Date()), riskSnoozeUntil: localIso(addDays(new Date(), 7)).slice(0, 10) }));
      toast('Registado. Voltamos a avisar se continuar sem treinar');
    },
    addTrainer: (t) => {
      const tr: Trainer = { id: uid(), ...t, active: true, signedUp: false };
      setS(p => ({ ...p, trainers: [...(p.trainers ?? []), tr] }));
      toast(`${t.name} adicionado à equipa`);
    },
    setTrainerActive: (id, active) => {
      setS(p => ({ ...p, trainers: (p.trainers ?? []).map(x => x.id === id ? { ...x, active } : x) }));
      toast(active ? 'Acesso reativado' : 'Acesso desativado');
    },
    generateSchedule: () => {
      setS(p => ({ ...p, classes: ensureSchedule(p.classes, p.clients.map(c => c.id)) }));
      toast('Horário atualizado');
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [s, toast]);

  /* ---------------- live actions ---------------- */
  const liveStore = useMemo<typeof demoStore | null>(() => {
    if (!api || !sb) return null;
    // Runs a database call, refreshes the screens and shows a toast. Errors become a toast too.
    const act = (fn: () => Promise<unknown>, ok?: string | ((r: never) => string)) => {
      fn().then(async r => {
        await refresh();
        if (ok) toast(typeof ok === 'string' ? ok : ok(r as never));
      }).catch(e => toast(friendly(e)));
    };
    const L = () => liveRef.current;
    return {
      login: () => {},
      logout: () => { sb!.auth.signOut().catch(() => {}); setLiveS(EMPTY); setAuth({ status: 'signedOut' }); },
      resetDemo: () => toast('Só existe na demonstração'),
      book: (classId) => act(() => api.book(classId), (st: 'booked' | 'waitlist') => st === 'waitlist' ? 'Ficaste em lista de espera' : 'Reserva confirmada'),
      cancelBooking: (classId, clientId) => act(() => api.cancelBooking(classId, clientId), 'Reserva cancelada'),
      markPaid: (clientId, month, method) => act(() => api.markPaid(clientId, month, method), `Pagamento de ${monthLabel(month)} registado`),
      unmarkPaid: (clientId, month) => act(() => api.unmarkPaid(clientId, month), 'Pagamento anulado'),
      remind: (clientId, month) => act(() => api.remind([clientId], month), 'Lembrete enviado'),
      remindAll: (month) => {
        const targets = api.overdue(month);
        if (!targets.length) { toast('Ninguém em atraso'); return 0; }
        act(() => api.remind(targets, month), `${targets.length} lembretes enviados`);
        return targets.length;
      },
      announce: (title, body, tag) => act(() => api.announce(title, body, tag), 'Aviso publicado para todos os clientes'),
      addClass: (c) => act(() => api.addClass(c), 'Aula criada'),
      cancelClass: (id, message) => act(() => api.cancelClass(id, message), (n: number) => `Aula cancelada — ${n} ${n === 1 ? 'cliente notificado' : 'clientes notificados'}`),
      addClient: (d) => act(() => api.addClient(d), `${d.name} adicionado. Pode entrar com o email ${d.email.trim().toLowerCase()}`),
      updateClient: (id, patch) => act(() => api.updateClient(id, patch)),
      addMetric: (clientId, m) => act(() => api.addMetric(clientId, m), 'Avaliação registada'),
      checkIn: (clientId) => act(() => api.checkIn(clientId), (ok: boolean) => ok ? 'Check-in registado' : 'Check-in de hoje já registado'),
      logWorkout: (_clientId, day) => act(() => api.logWorkout(day), 'Treino concluído'),
      readNotifications: () => {
        if (!L().clients.some(c => c.notifications.some(n => !n.read))) return;
        act(() => api.readNotifications());
      },
      setWeeklyGoal: (clientId, goal) => act(() => api.setWeeklyGoal(clientId, goal), `Objetivo: ${goal} treinos por semana`),
      snoozeRisk: (clientId, days = 7) => act(() => api.updateClient(clientId, { riskSnoozeUntil: localIso(addDays(new Date(), days)).slice(0, 10) }), `Alerta adiado ${days} dias`),
      markContacted: (clientId) => act(() => api.updateClient(clientId, { contactedAt: localIso(new Date()), riskSnoozeUntil: localIso(addDays(new Date(), 7)).slice(0, 10) }), 'Registado. Voltamos a avisar se continuar sem treinar'),
      addTrainer: (t) => act(() => api.addTrainer(t), `${t.name} adicionado. Pode entrar com o email ${t.email.trim().toLowerCase()}`),
      setTrainerActive: (id, active) => act(() => api.setTrainerActive(id, active), active ? 'Acesso reativado' : 'Acesso desativado'),
      generateSchedule: (weeks) => act(() => api.generateSchedule(weeks), (n: number) => n ? `${n} aulas criadas` : 'O horário já estava completo'),
    };
  }, [api, refresh, toast]);

  const live = mode === 'live' && !!liveStore;

  // In the demo, a PT who isn't the owner sees only their own clients, as in the real app.
  const demoView = useMemo<AppState>(() => {
    const se = demo.session;
    if (se?.role !== 'trainer' || se.isOwner) return demo;
    const mine = demo.clients.filter(c => c.trainerId === se.staffId);
    const ids = new Set(mine.map(c => c.id));
    const people: Record<string, string> = {};
    demo.clients.forEach(c => { if (!ids.has(c.id)) people[c.id] = c.name; });
    return { ...demo, clients: mine, people };
  }, [demo]);

  const store = useMemo<Store>(() => ({
    ...(live ? liveStore! : demoStore),
    s: live ? liveS : demoView,
    ready: live ? auth.status !== 'loading' : demoReady,
    live, hasBackend, auth, toastMsg, toast, refresh,
    startDemo: () => { setDemo(p => ({ ...p, session: null })); setMode('demo'); },
    sendCode: async (email) => {
      if (!sb) return 'Sem servidor configurado';
      const { error } = await sb.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
      if (error) return /rate|seconds/i.test(error.message) ? 'Espera um minuto antes de pedir outro código' : friendly(error);
      return null;
    },
    verifyCode: async (email, code) => {
      if (!sb) return 'Sem servidor configurado';
      const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
      if (error) return /expired|invalid/i.test(error.message) ? 'Código errado ou expirado' : friendly(error);
      setMode('live');
      await signedIn(email.trim().toLowerCase());
      return null;
    },
  }), [live, liveStore, demoStore, liveS, demoView, auth, demoReady, toastMsg, toast, refresh, signedIn]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export const currentMonth = () => monthKey(new Date());
