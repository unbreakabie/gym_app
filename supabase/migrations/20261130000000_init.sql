-- Pulse Wellness Club: database, security rules and server functions.
-- Run once in the Supabase SQL editor (or `supabase db push`). Region: EU.
--
-- Who sees what:
--   * Owner (staff.is_owner) sees and manages everything.
--   * A PT sees and manages only their own clients. Every PT sees the whole class schedule
--     and who is booked in each class.
--   * A client sees only their own data. PT notes are never visible to clients.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table public.plans (
  id text primary key,
  name text not null,
  price numeric(8,2) not null check (price >= 0),
  description text not null default '',
  perks text[] not null default '{}',
  sort int not null default 0
);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references auth.users(id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  email text not null unique check (email = lower(trim(email)) and email like '%@%'),
  phone text not null default '',
  is_owner boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.workouts (
  id text primary key default gen_random_uuid()::text,
  name text not null,
  focus text not null default '',
  days jsonb not null default '[]',
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references auth.users(id) on delete set null,
  trainer_id uuid not null references public.staff(id),
  name text not null check (length(trim(name)) > 0),
  email text not null unique check (email = lower(trim(email)) and email like '%@%'),
  phone text not null default '',
  plan_id text not null references public.plans(id),
  founder boolean not null default false,
  due_day int not null default 8 check (due_day between 1 and 28),
  joined date not null default (now() at time zone 'Europe/Lisbon')::date,
  goal text not null default '',
  weekly_goal int not null default 3 check (weekly_goal between 1 and 7),
  workout_id text references public.workouts(id) on delete set null,
  risk_snooze_until date,
  contacted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.clients (trainer_id);

-- PT-only notes live in their own table so a client can never read them.
create table public.client_notes (
  client_id uuid primary key references public.clients(id) on delete cascade,
  notes text not null default '',
  updated_at timestamptz not null default now()
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.staff(id),
  type text not null check (type in ('forca','reformer','mobilidade','pt')),
  title text not null,
  starts_at timestamptz not null,
  duration_min int not null check (duration_min between 10 and 240),
  capacity int not null check (capacity between 1 and 100),
  cancelled boolean not null default false,
  cancel_message text,
  created_at timestamptz not null default now()
);
create index on public.classes (starts_at);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  status text not null check (status in ('booked','waitlist')),
  created_at timestamptz not null default clock_timestamp(),
  unique (class_id, client_id)
);
create index on public.bookings (client_id);

create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  at timestamptz not null default now(),
  day date not null default (now() at time zone 'Europe/Lisbon')::date,
  unique (client_id, day)
);

create table public.workout_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  at timestamptz not null default now(),
  day_name text not null
);
create index on public.workout_logs (client_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount numeric(8,2) not null check (amount >= 0),
  paid_at timestamptz,
  method text check (method in ('MB WAY','Multibanco','Cartão','Numerário','Transferência')),
  recorded_by uuid references public.staff(id) on delete set null,
  unique (client_id, month)
);

create table public.metrics (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  date date not null,
  weight numeric(5,1) not null check (weight between 20 and 300),
  fat numeric(4,1) not null check (fat between 2 and 70)
);
create index on public.metrics (client_id);

create table public.prs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  value numeric not null,
  prev numeric not null default 0
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  created_at timestamptz not null default now(),
  title text not null,
  body text not null,
  kind text not null check (kind in ('payment','class','news','workout')),
  read boolean not null default false
);
create index on public.notifications (client_id, created_at desc);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  title text not null,
  body text not null,
  tag text not null default 'Novidade',
  created_by uuid references public.staff(id) on delete set null
);

-- ---------------------------------------------------------------- helpers
-- SECURITY DEFINER so policies can look up the caller without recursing into RLS.
create function public.my_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where profile_id = auth.uid() and active
$$;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where profile_id = auth.uid() and active)
$$;

create function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where profile_id = auth.uid() and active and is_owner)
$$;

create function public.my_client_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from clients where profile_id = auth.uid()
$$;

-- The caller is the owner, or the PT this client belongs to.
create function public.can_manage_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner() or exists (
    select 1 from clients c where c.id = cid and c.trainer_id = public.my_staff_id())
$$;

-- The caller is the client, or can manage them.
create function public.can_see_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select cid = public.my_client_id() or public.can_manage_client(cid)
$$;

-- ---------------------------------------------------------------- row level security
alter table public.plans enable row level security;
alter table public.staff enable row level security;
alter table public.workouts enable row level security;
alter table public.clients enable row level security;
alter table public.client_notes enable row level security;
alter table public.classes enable row level security;
alter table public.bookings enable row level security;
alter table public.checkins enable row level security;
alter table public.workout_logs enable row level security;
alter table public.payments enable row level security;
alter table public.metrics enable row level security;
alter table public.prs enable row level security;
alter table public.notifications enable row level security;
alter table public.announcements enable row level security;

create policy plans_read on public.plans for select to authenticated using (true);
create policy plans_owner on public.plans for all to authenticated using (public.is_owner()) with check (public.is_owner());

create policy staff_read on public.staff for select to authenticated using (public.is_staff());
create policy staff_owner_insert on public.staff for insert to authenticated with check (public.is_owner());
create policy staff_owner_update on public.staff for update to authenticated using (public.is_owner()) with check (public.is_owner());

create policy workouts_read on public.workouts for select to authenticated using (true);
create policy workouts_staff_insert on public.workouts for insert to authenticated with check (public.is_staff());
create policy workouts_staff_update on public.workouts for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy clients_read on public.clients for select to authenticated
  using (profile_id = auth.uid() or public.can_manage_client(id));
create policy clients_insert on public.clients for insert to authenticated
  with check (public.is_owner() or (public.is_staff() and trainer_id = public.my_staff_id()));
-- A PT can't hand a client to another PT; only the owner can.
create policy clients_update on public.clients for update to authenticated
  using (public.can_manage_client(id))
  with check (public.is_owner() or trainer_id = public.my_staff_id());
create policy clients_delete on public.clients for delete to authenticated using (public.is_owner());

create policy notes_all on public.client_notes for all to authenticated
  using (public.can_manage_client(client_id)) with check (public.can_manage_client(client_id));

create policy classes_read on public.classes for select to authenticated using (true);
create policy classes_insert on public.classes for insert to authenticated
  with check (public.is_owner() or (public.is_staff() and trainer_id = public.my_staff_id()));
create policy classes_update on public.classes for update to authenticated
  using (public.is_owner() or trainer_id = public.my_staff_id())
  with check (public.is_owner() or trainer_id = public.my_staff_id());

-- Bookings change only through book_class / cancel_booking below.
create policy bookings_read on public.bookings for select to authenticated
  using (client_id = public.my_client_id() or public.is_staff());

create policy checkins_read on public.checkins for select to authenticated using (public.can_see_client(client_id));
create policy logs_read on public.workout_logs for select to authenticated using (public.can_see_client(client_id));

create policy payments_read on public.payments for select to authenticated using (public.can_see_client(client_id));
create policy payments_write on public.payments for all to authenticated
  using (public.can_manage_client(client_id)) with check (public.can_manage_client(client_id));

create policy metrics_read on public.metrics for select to authenticated using (public.can_see_client(client_id));
create policy metrics_write on public.metrics for all to authenticated
  using (public.can_manage_client(client_id)) with check (public.can_manage_client(client_id));

create policy prs_read on public.prs for select to authenticated using (public.can_see_client(client_id));
create policy prs_write on public.prs for all to authenticated
  using (public.can_manage_client(client_id)) with check (public.can_manage_client(client_id));

create policy notifications_read on public.notifications for select to authenticated using (public.can_see_client(client_id));
create policy notifications_insert on public.notifications for insert to authenticated
  with check (public.can_manage_client(client_id));

create policy announcements_read on public.announcements for select to authenticated using (true);
create policy announcements_insert on public.announcements for insert to authenticated
  with check (public.is_staff() and created_by = public.my_staff_id());

-- Only signed-in users get table access; anonymous visitors get nothing.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- ---------------------------------------------------------------- server functions
-- Called right after sign-in. Links the signed-in email to a staff or client record
-- (added beforehand by the owner or a PT) and says who the user is.
create function public.whoami() returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  st staff;
  cl clients;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  update staff set profile_id = uid where profile_id is null and email = mail and mail <> '';
  update clients set profile_id = uid where profile_id is null and email = mail and mail <> ''
    and not exists (select 1 from staff where email = mail);
  select * into st from staff where profile_id = uid and active;
  if found then
    return json_build_object('role', 'trainer', 'staff_id', st.id, 'is_owner', st.is_owner, 'name', st.name);
  end if;
  select * into cl from clients where profile_id = uid;
  if found then
    return json_build_object('role', 'client', 'client_id', cl.id, 'name', cl.name);
  end if;
  return json_build_object('role', 'none', 'email', mail);
end $$;

-- Coach names for the schedule (clients can't read the staff table).
create function public.coaches() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select s.id, s.name from staff s where auth.uid() is not null
$$;

-- Places taken in each class, plus the caller's own status and waitlist position.
create function public.class_counts(p_from timestamptz, p_to timestamptz)
returns table (class_id uuid, booked int, waiting int, my_status text, my_pos int)
language sql stable security definer set search_path = public as $$
  with b as (
    select b.*, row_number() over (partition by b.class_id, b.status order by b.created_at) as pos
    from bookings b join classes c on c.id = b.class_id
    where c.starts_at >= p_from and c.starts_at < p_to
  )
  select c.id,
    (select count(*) from b where b.class_id = c.id and b.status = 'booked')::int,
    (select count(*) from b where b.class_id = c.id and b.status = 'waitlist')::int,
    (select b.status from b where b.class_id = c.id and b.client_id = public.my_client_id()),
    (select b.pos::int from b where b.class_id = c.id and b.client_id = public.my_client_id())
  from classes c
  where auth.uid() is not null and c.starts_at >= p_from and c.starts_at < p_to
$$;

-- Who is in each class, for the PTs running them.
create function public.class_roster(p_from timestamptz, p_to timestamptz)
returns table (class_id uuid, client_id uuid, client_name text, status text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.class_id, b.client_id, cl.name, b.status, b.created_at
  from bookings b join classes c on c.id = b.class_id join clients cl on cl.id = b.client_id
  where public.is_staff() and c.starts_at >= p_from and c.starts_at < p_to
  order by b.created_at
$$;

create function public.book_class(p_class uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_client_id();
  cls classes;
  taken int;
  st text;
begin
  if me is null then raise exception 'only clients can book' using errcode = '42501'; end if;
  select * into cls from classes where id = p_class for update;
  if not found then raise exception 'class not found'; end if;
  if cls.cancelled then raise exception 'class cancelled'; end if;
  if cls.starts_at <= now() then raise exception 'class already started'; end if;
  select status into st from bookings where class_id = p_class and client_id = me;
  if found then return st; end if;
  select count(*) into taken from bookings where class_id = p_class and status = 'booked';
  st := case when taken < cls.capacity then 'booked' else 'waitlist' end;
  insert into bookings (class_id, client_id, status) values (p_class, me, st);
  return st;
end $$;

-- A client cancels their own booking, or a PT removes one of their clients.
-- The first person on the waitlist takes the free place and is notified.
create function public.cancel_booking(p_class uuid, p_client uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  who uuid := coalesce(p_client, public.my_client_id());
  cls classes;
  was text;
  nxt uuid;
begin
  if who is null or not (who = public.my_client_id() or public.can_manage_client(who)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into cls from classes where id = p_class for update;
  delete from bookings where class_id = p_class and client_id = who returning status into was;
  if was = 'booked' and not cls.cancelled and cls.starts_at > now() then
    select client_id into nxt from bookings where class_id = p_class and status = 'waitlist'
      order by created_at limit 1;
    if nxt is not null then
      update bookings set status = 'booked' where class_id = p_class and client_id = nxt;
      insert into notifications (client_id, title, body, kind) values (nxt, 'Entraste na aula',
        format('Abriu um lugar em %s de %s. A tua reserva está confirmada.', cls.title,
          to_char(cls.starts_at at time zone 'Europe/Lisbon', 'DD/MM "às" HH24:MI')), 'class');
    end if;
  end if;
end $$;

create function public.cancel_class(p_class uuid, p_message text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  cls classes;
  n int;
begin
  select * into cls from classes where id = p_class for update;
  if not found or not (public.is_owner() or cls.trainer_id = public.my_staff_id()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update classes set cancelled = true, cancel_message = nullif(trim(p_message), '') where id = p_class;
  insert into notifications (client_id, title, body, kind)
    select client_id, 'Aula cancelada',
      format('%s de %s foi cancelada.%s', cls.title,
        to_char(cls.starts_at at time zone 'Europe/Lisbon', 'DD/MM "às" HH24:MI'),
        coalesce(' ' || nullif(trim(p_message), ''), '')), 'class'
    from bookings where class_id = p_class and status = 'booked';
  get diagnostics n = row_count;
  return n;
end $$;

-- A client checks themselves in (once a day), or a PT checks in one of their clients.
create function public.check_in(p_client uuid default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  who uuid := coalesce(p_client, public.my_client_id());
begin
  if who is null or not (who = public.my_client_id() or public.can_manage_client(who)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into checkins (client_id) values (who) on conflict (client_id, day) do nothing;
  return found;
end $$;

create function public.log_workout(p_day text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_client_id();
begin
  if me is null then raise exception 'only clients' using errcode = '42501'; end if;
  insert into workout_logs (client_id, day_name) values (me, left(p_day, 80));
end $$;

create function public.set_weekly_goal(p_goal int) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_client_id();
begin
  if me is null then raise exception 'only clients' using errcode = '42501'; end if;
  if p_goal not between 1 and 7 then raise exception 'goal must be 1-7'; end if;
  update clients set weekly_goal = p_goal where id = me;
end $$;

create function public.mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update notifications set read = true where client_id = public.my_client_id() and not read
$$;

-- Posts a club-wide announcement and notifies every client.
create function public.announce(p_title text, p_body text, p_tag text default 'Novidade') returns int
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_staff_id();
  n int;
begin
  if me is null then raise exception 'staff only' using errcode = '42501'; end if;
  insert into announcements (title, body, tag, created_by) values (p_title, p_body, p_tag, me);
  insert into notifications (client_id, title, body, kind) select id, p_title, p_body, 'news' from clients;
  get diagnostics n = row_count;
  return n;
end $$;

-- Helpers are for policies and functions; nobody calls them unauthenticated.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- ---------------------------------------------------------------- live updates
-- Lets both phones refresh when something changes (Supabase Realtime respects RLS).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.classes, public.bookings, public.payments, public.notifications, public.clients,
      public.checkins, public.announcements;
  end if;
end $$;

-- ---------------------------------------------------------------- weekly schedule
-- The usual week. The owner turns it into real classes with generate_schedule().
create table public.schedule_template (
  id uuid primary key default gen_random_uuid(),
  weekday int not null check (weekday between 0 and 6), -- 0 = domingo
  start_time time not null,
  type text not null check (type in ('forca','reformer','mobilidade','pt')),
  title text not null,
  trainer_id uuid references public.staff(id) on delete set null, -- empty = the owner
  duration_min int not null default 50,
  capacity int not null default 10
);
alter table public.schedule_template enable row level security;
create policy template_read on public.schedule_template for select to authenticated using (public.is_staff());
create policy template_owner on public.schedule_template for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.schedule_template to authenticated;

-- Creates the classes of the next p_weeks weeks from the template. Safe to run again:
-- a class that already exists at the same time with the same title is skipped.
create function public.generate_schedule(p_weeks int default 4) returns int
language plpgsql security definer set search_path = public as $$
declare
  owner_id uuid;
  n int;
begin
  if not public.is_owner() then raise exception 'owner only' using errcode = '42501'; end if;
  owner_id := public.my_staff_id();
  insert into classes (trainer_id, type, title, starts_at, duration_min, capacity)
  select coalesce(t.trainer_id, owner_id), t.type, t.title,
         (d + t.start_time) at time zone 'Europe/Lisbon', t.duration_min, t.capacity
  from generate_series((now() at time zone 'Europe/Lisbon')::date,
                       (now() at time zone 'Europe/Lisbon')::date + least(greatest(p_weeks, 1), 12) * 7 - 1,
                       interval '1 day') as g(d0)
  cross join lateral (select g.d0::date as d) x
  join schedule_template t on t.weekday = extract(dow from x.d)
  where (x.d + t.start_time) at time zone 'Europe/Lisbon' > now()
    and not exists (select 1 from classes c
      where c.starts_at = (x.d + t.start_time) at time zone 'Europe/Lisbon' and c.title = t.title);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.generate_schedule(int) from public, anon;
grant execute on function public.generate_schedule(int) to authenticated;
