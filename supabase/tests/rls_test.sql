-- Security tests: run with ./run.sh against a throwaway local Postgres.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create schema t;
grant usage on schema t to authenticated, anon;
create function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
-- Runs a statement and passes if it is refused.
create function t.refused(stmt text, msg text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok  % (%)', msg, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', msg;
end $$;
grant execute on all functions in schema t to authenticated, anon;

-- People: Mike (owner), Nídia (PT), Ana (Mike's client), Bruno (Nídia's client),
-- Carla (Mike's client, no account yet), Zé (signed up, not added by anyone).
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', 'mike@pulse.pt'),
  ('00000000-0000-0000-0000-00000000000b', 'nidia@pulse.pt'),
  ('00000000-0000-0000-0000-00000000000c', 'ana@mail.pt'),
  ('00000000-0000-0000-0000-00000000000d', 'bruno@mail.pt'),
  ('00000000-0000-0000-0000-00000000000e', 'ze@mail.pt');
insert into staff (id, name, email, is_owner) values
  ('10000000-0000-0000-0000-00000000000a', 'Mike', 'mike@pulse.pt', true),
  ('10000000-0000-0000-0000-00000000000b', 'Nídia', 'nidia@pulse.pt', false);
insert into clients (id, trainer_id, name, email, plan_id) values
  ('20000000-0000-0000-0000-00000000000c', '10000000-0000-0000-0000-00000000000a', 'Ana', 'ana@mail.pt', 'total'),
  ('20000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-00000000000b', 'Bruno', 'bruno@mail.pt', 'essencial'),
  ('20000000-0000-0000-0000-00000000000f', '10000000-0000-0000-0000-00000000000a', 'Carla', 'carla@mail.pt', 'pt');
insert into client_notes values ('20000000-0000-0000-0000-00000000000c', 'Lesão no joelho esquerdo', now());
insert into metrics (client_id, date, weight, fat) values ('20000000-0000-0000-0000-00000000000c', current_date, 64.5, 25);
insert into classes (id, trainer_id, type, title, starts_at, duration_min, capacity) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', 'forca', 'Força', now() + interval '1 day', 50, 1),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', 'forca', 'Força tarde', now() + interval '2 day', 50, 5);

-- ---------------------------------------------------------------- anonymous
set role anon;
select t.refused('select * from clients', 'anonymous visitors cannot read clients');
select t.refused('select public.whoami()', 'anonymous visitors cannot call functions');
reset role;

-- ---------------------------------------------------------------- sign-in linking
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","email":"mike@pulse.pt"}', false);
select t.ok((public.whoami() ->> 'role') = 'trainer' and (public.whoami() ->> 'is_owner')::bool, 'Mike signs in as owner');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","email":"NIDIA@pulse.pt"}', false);
select t.ok((public.whoami() ->> 'role') = 'trainer' and not (public.whoami() ->> 'is_owner')::bool, 'Nídia signs in as PT (email case ignored)');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","email":"ana@mail.pt"}', false);
select t.ok((public.whoami() ->> 'role') = 'client', 'Ana signs in as client');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000d","email":"bruno@mail.pt"}', false);
select t.ok((public.whoami() ->> 'role') = 'client', 'Bruno signs in as client');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000e","email":"ze@mail.pt"}', false);
select t.ok((public.whoami() ->> 'role') = 'none', 'Zé, not added by anyone, gets no role');
select t.ok((select count(*) from clients) = 0, 'Zé sees no clients');
select t.ok((select count(*) from payments) = 0 and (select count(*) from metrics) = 0, 'Zé sees no payments or health data');
select t.refused('select public.book_class(''30000000-0000-0000-0000-000000000001'')', 'Zé cannot book');

-- ---------------------------------------------------------------- PT sees only their clients
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","email":"nidia@pulse.pt"}', false);
select t.ok((select array_agg(name) from clients) = array['Bruno'], 'Nídia sees only Bruno');
select t.ok((select count(*) from client_notes) = 0, 'Nídia cannot read notes on Mike''s clients');
select t.ok((select count(*) from metrics) = 0, 'Nídia cannot read Ana''s health data');
update clients set goal = 'x' where name = 'Ana';
select t.ok((select count(*) from clients where goal = 'x') = 0, 'Nídia cannot change Ana');
select t.refused($$insert into clients (trainer_id, name, email, plan_id) values ('10000000-0000-0000-0000-00000000000a', 'X', 'x@mail.pt', 'total')$$, 'Nídia cannot add a client for Mike');
select t.refused($$update clients set trainer_id = '10000000-0000-0000-0000-00000000000a' where name = 'Bruno'$$, 'Nídia cannot hand Bruno to Mike');
insert into clients (trainer_id, name, email, plan_id) values ('10000000-0000-0000-0000-00000000000b', 'Duarte', 'duarte@mail.pt', 'reformer');
select t.ok((select count(*) from clients) = 2, 'Nídia can add her own client');
select t.refused($$insert into payments (client_id, month, amount, paid_at) values ('20000000-0000-0000-0000-00000000000c', '2026-11', 79, now())$$, 'Nídia cannot record a payment for Ana');
insert into payments (client_id, month, amount, paid_at, method) values ('20000000-0000-0000-0000-00000000000d', '2026-11', 45, now(), 'Numerário');
select t.ok((select count(*) from payments) = 1, 'Nídia records Bruno''s payment');
select t.refused($$insert into staff (name, email) values ('Novo', 'novo@pulse.pt')$$, 'a PT cannot add staff');
select t.refused('select public.generate_schedule(1)', 'a PT cannot generate the schedule');

-- ---------------------------------------------------------------- owner sees everything
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","email":"mike@pulse.pt"}', false);
select t.ok((select count(*) from clients) = 4, 'Mike (owner) sees every client');
select t.ok((select count(*) from client_notes) = 1, 'Mike reads his notes');
update clients set trainer_id = '10000000-0000-0000-0000-00000000000a' where name = 'Duarte';
select t.ok((select trainer_id from clients where name = 'Duarte') = '10000000-0000-0000-0000-00000000000a', 'the owner can move a client to another PT');
insert into staff (name, email) values ('Rui', 'rui@pulse.pt');
select t.ok((select count(*) from staff) = 3, 'the owner adds a PT');

-- ---------------------------------------------------------------- client sees only themselves
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","email":"ana@mail.pt"}', false);
select t.ok((select array_agg(name) from clients) = array['Ana'], 'Ana sees only herself');
select t.ok((select count(*) from client_notes) = 0, 'Ana cannot read the PT''s notes about her');
select t.ok((select count(*) from metrics) = 1, 'Ana sees her own measurements');
select t.ok((select count(*) from staff) = 0, 'Ana cannot read the staff list');
select t.ok((select count(*) from public.coaches()) = 3, 'Ana can see coach names');
select t.refused($$insert into payments (client_id, month, amount, paid_at) values ('20000000-0000-0000-0000-00000000000c', '2026-11', 0, now())$$, 'Ana cannot mark herself as paid');
update clients set founder = true where name = 'Ana';
select t.ok((select not founder from clients where name = 'Ana'), 'Ana cannot give herself the founder discount');
select t.refused($$insert into notifications (client_id, title, body, kind) values ('20000000-0000-0000-0000-00000000000d', 'x', 'y', 'news')$$, 'Ana cannot send notifications');
select public.set_weekly_goal(4);
select t.ok((select weekly_goal from clients where name = 'Ana') = 4, 'Ana sets her weekly goal');
select t.ok(public.check_in(), 'Ana checks in');
select t.ok(not public.check_in(), 'a second check-in on the same day is ignored');
select t.refused('select public.check_in(''20000000-0000-0000-0000-00000000000d'')', 'Ana cannot check in Bruno');
select t.refused($$select public.announce('x', 'y')$$, 'a client cannot post announcements');

-- ---------------------------------------------------------------- booking and waitlist
select t.ok(public.book_class('30000000-0000-0000-0000-000000000001') = 'booked', 'Ana books the last place');
select t.ok(public.book_class('30000000-0000-0000-0000-000000000001') = 'booked', 'booking twice changes nothing');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000d","email":"bruno@mail.pt"}', false);
select t.ok(public.book_class('30000000-0000-0000-0000-000000000001') = 'waitlist', 'Bruno goes on the waitlist');
select t.ok((select my_status = 'waitlist' and my_pos = 1 and booked = 1 and waiting = 1
  from public.class_counts(now(), now() + interval '7 day') where class_id = '30000000-0000-0000-0000-000000000001'), 'Bruno sees he is 1st on the waitlist');
select t.ok((select count(*) from bookings) = 1, 'Bruno sees only his own booking');
select t.ok((select count(*) from public.class_roster(now(), now() + interval '7 day')) = 0, 'clients cannot see who else booked');
select t.refused('select public.cancel_booking(''30000000-0000-0000-0000-000000000001'', ''20000000-0000-0000-0000-00000000000c'')', 'Bruno cannot cancel Ana''s booking');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","email":"ana@mail.pt"}', false);
select public.cancel_booking('30000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000d","email":"bruno@mail.pt"}', false);
select t.ok((select status from bookings where class_id = '30000000-0000-0000-0000-000000000001') = 'booked', 'Bruno moves up when Ana cancels');
select t.ok((select count(*) from notifications where title = 'Entraste na aula') = 1, 'Bruno is notified he got the place');

-- ---------------------------------------------------------------- cancelling classes
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","email":"nidia@pulse.pt"}', false);
select t.ok((select count(*) from public.class_roster(now(), now() + interval '7 day')) = 1, 'a PT sees who is booked');
select t.refused('select public.cancel_class(''30000000-0000-0000-0000-000000000001'')', 'Nídia cannot cancel Mike''s class');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","email":"mike@pulse.pt"}', false);
select t.ok(public.cancel_class('30000000-0000-0000-0000-000000000001', 'Avaria no ar condicionado.') = 1, 'Mike cancels and 1 client is notified');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000d","email":"bruno@mail.pt"}', false);
select t.refused('select public.book_class(''30000000-0000-0000-0000-000000000001'')', 'nobody can book a cancelled class');

-- ---------------------------------------------------------------- announcements and schedule
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","email":"nidia@pulse.pt"}', false);
select t.ok(public.announce('Natal', 'Fechamos a 25.') = 4, 'a PT posts an announcement to every client');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","email":"mike@pulse.pt"}', false);
select t.ok(public.generate_schedule(1) > 0, 'the owner generates next week''s classes');
select t.ok(public.generate_schedule(1) = 0, 'running it again adds nothing');
reset role;
\echo ALL TESTS PASSED
