-- Starting data for a new Pulse database: plans, workout templates and the usual week.
-- Safe to run more than once.

insert into public.plans (id, name, price, description, perks, sort) values
  ('essencial', 'Pulse Força', 45, 'Treino de Força em grupo, ilimitado', array['Aulas de Força ilimitadas','Avaliação física trimestral','Plano de treino na app'], 1),
  ('reformer', 'Pulse Reformer', 60, 'Pilates Reformer 2x por semana', array['8 aulas Reformer / mês','Turmas até 6 pessoas','Mobilidade & Core incluída'], 2),
  ('total', 'Pulse Total', 79, 'Força + Reformer, acesso total', array['Força ilimitada','8 aulas Reformer / mês','Avaliação mensal','Prioridade em lista de espera'], 3),
  ('pt', 'PT Studio', 160, 'Personal Training, 8 sessões / mês', array['8 sessões individuais','Plano 100% personalizado','Acompanhamento nutricional','Acesso a todas as aulas'], 4)
on conflict (id) do update set name = excluded.name, price = excluded.price,
  description = excluded.description, perks = excluded.perks, sort = excluded.sort;

insert into public.workouts (id, name, focus, days) values
  ('forca-base', 'Força — Base', 'Construir força e técnica, 3x por semana', '[
    {"name":"Treino A","exercises":[
      {"name":"Agachamento com barra","sets":4,"reps":"6-8","rest":"2 min","note":"Controlar a descida, 3 s"},
      {"name":"Supino com halteres","sets":3,"reps":"8-10","rest":"90 s"},
      {"name":"Remada curvada","sets":3,"reps":"10","rest":"90 s"},
      {"name":"Prancha","sets":3,"reps":"40 s","rest":"45 s"}]},
    {"name":"Treino B","exercises":[
      {"name":"Peso morto romeno","sets":4,"reps":"8","rest":"2 min","note":"Costas neutras"},
      {"name":"Press militar","sets":3,"reps":"8","rest":"90 s"},
      {"name":"Lunge búlgaro","sets":3,"reps":"10 / perna","rest":"60 s"},
      {"name":"Farmer walk","sets":3,"reps":"30 m","rest":"60 s"}]}]'),
  ('longevidade', 'Saúde & Longevidade', 'Força funcional, mobilidade e equilíbrio', '[
    {"name":"Treino A","exercises":[
      {"name":"Goblet squat","sets":3,"reps":"10","rest":"75 s"},
      {"name":"Hip thrust","sets":3,"reps":"12","rest":"75 s"},
      {"name":"Puxada na polia","sets":3,"reps":"12","rest":"60 s"},
      {"name":"Dead bug","sets":3,"reps":"10 / lado","rest":"45 s"}]},
    {"name":"Treino B","exercises":[
      {"name":"Step-up","sets":3,"reps":"10 / perna","rest":"60 s"},
      {"name":"Flexões inclinadas","sets":3,"reps":"10","rest":"60 s"},
      {"name":"Remada unilateral","sets":3,"reps":"12","rest":"60 s"},
      {"name":"Equilíbrio unipodal","sets":3,"reps":"30 s","rest":"30 s"}]}]'),
  ('performance', 'Performance', 'Potência e força máxima, 4x por semana', '[
    {"name":"Inferior","exercises":[
      {"name":"Back squat","sets":5,"reps":"5","rest":"3 min"},
      {"name":"Box jump","sets":4,"reps":"5","rest":"90 s"},
      {"name":"Nordic curl","sets":3,"reps":"6","rest":"90 s"}]},
    {"name":"Superior","exercises":[
      {"name":"Supino","sets":5,"reps":"5","rest":"3 min"},
      {"name":"Elevações","sets":4,"reps":"Máx","rest":"2 min"},
      {"name":"Press militar","sets":3,"reps":"6","rest":"2 min"}]}]')
on conflict (id) do nothing;

-- The usual week (trainer left empty = the owner; change it in the Table Editor).
insert into public.schedule_template (weekday, start_time, type, title, duration_min, capacity)
select w, t::time, ty, ti, du, ca
from (values
  ('07:00','forca','Treino de Força',50,10), ('08:15','reformer','Pilates Reformer',50,6),
  ('12:30','reformer','Reformer Express',40,6), ('13:00','forca','Força Express',40,10),
  ('18:00','forca','Treino de Força',50,10), ('19:00','reformer','Pilates Reformer',50,6),
  ('20:00','mobilidade','Mobilidade & Core',45,12)) v(t, ty, ti, du, ca)
cross join generate_series(1, 5) w
where not exists (select 1 from public.schedule_template)
union all
select 6, t::time, ty, ti, du, ca
from (values
  ('09:00','forca','Treino de Força',60,12), ('10:15','reformer','Pilates Reformer',50,6),
  ('11:15','mobilidade','Mobilidade & Core',45,12)) v(t, ty, ti, du, ca)
where not exists (select 1 from public.schedule_template);
