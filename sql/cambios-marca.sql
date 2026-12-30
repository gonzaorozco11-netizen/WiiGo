-- Cambio de productos por vencer (Gonzalo, 30/12/2026).
--
-- La marca viene, se lleva lo que está por vencer y lo cambia por otro igual con
-- fecha nueva (o no deja nada). Lo carga el operativo en la tablet y firman los dos.
-- Cada fila es una visita; `items` guarda qué se llevó y qué dejó, con sus fechas.
-- Las firmas son PNG chicos (data:image/png;base64,...), como en recepcion-firmas.sql.
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

create table if not exists cambios_marca (
  id_cambio uuid primary key default gen_random_uuid(),
  id_marca uuid not null references marcas (id_marca),
  id_local uuid not null references locales (id_local),
  fecha timestamptz not null default now(),
  usuario text,                       -- el operativo que lo cargó
  vino_nombre text not null,          -- quién vino de la marca
  vino_firma text,
  local_firma text,
  items jsonb not null default '[]',  -- [{ nombre, idVariante, lleva, vencia, deja: [{ vence, soloMes, cantidad }] }]
  error text                          -- si algo no se pudo aplicar, qué falta
);
create index if not exists cambios_marca_marca on cambios_marca (id_marca, fecha desc);
alter table cambios_marca enable row level security;
