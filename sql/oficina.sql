-- La oficina de agentes (Gonzalo, 31/12/2026). Ver lib/oficina.ts.
--
-- Una tarea es una carpeta que pasa por todas las áreas, una por una, y termina en el
-- pizarrón de Gonzalo para aprobar. Correr una vez en el SQL Editor de Supabase.
-- Se puede correr de nuevo sin problema.

create table if not exists oficina_tareas (
  id_tarea uuid primary key default gen_random_uuid(),
  pedido text not null,                 -- lo que pidió Gonzalo
  estado text not null default 'EN_CAMINO' check (estado in ('EN_CAMINO', 'PARA_APROBAR', 'APROBADA', 'NO_VA')),
  ruta text[] not null,                 -- por qué áreas pasa, en orden (crece si Gonzalo pide un cambio)
  paso int not null default 0,          -- en cuál va
  contexto text not null default '',    -- los números del negocio al momento de pedirla
  productos jsonb not null default '[]',-- los productos que pueden elegir
  pieza jsonb,                          -- lo que queda armado: título, texto, producto, formato, cuándo
  equipo jsonb not null default '[]',   -- tareas para los chicos, si se aprueba
  cambios int not null default 0,       -- cuántas veces Gonzalo pidió un cambio
  trabajando_desde timestamptz,         -- un agente la tiene en la mano (para no pagar dos veces)
  error text,
  creado timestamptz not null default now(),
  resuelto_en timestamptz
);
create index if not exists oficina_tareas_estado on oficina_tareas (estado, creado desc);
alter table oficina_tareas enable row level security;

-- Lo que hizo cada agente en cada paso.
create table if not exists oficina_pasos (
  id_paso uuid primary key default gen_random_uuid(),
  id_tarea uuid not null references oficina_tareas (id_tarea) on delete cascade,
  orden int not null,
  agente text not null,
  aporte text not null,
  ojo text,                             -- lo que Gonzalo tiene que mirar antes de aprobar
  creado timestamptz not null default now(),
  unique (id_tarea, orden)
);
alter table oficina_pasos enable row level security;

-- El cuaderno de cada agente: las correcciones de Gonzalo, que usan desde la próxima tarea.
create table if not exists oficina_lecciones (
  id_leccion uuid primary key default gen_random_uuid(),
  agente text not null,
  texto text not null,
  id_tarea uuid references oficina_tareas (id_tarea) on delete set null,
  creado timestamptz not null default now()
);
create index if not exists oficina_lecciones_agente on oficina_lecciones (agente, creado desc);
alter table oficina_lecciones enable row level security;
