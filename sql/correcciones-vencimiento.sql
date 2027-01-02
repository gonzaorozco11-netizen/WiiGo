-- «La fecha está mal cargada» (Gonzalo, 2/1/2027).
--
-- Lo que fraccionamos lleva el vencimiento que se cargó al embolsar. Si se cargó mal, el
-- operativo pone la fecha que dice la bolsa grande con una foto, y Gonzalo lo aprueba.
-- Recién ahí cambia la fecha y se imprimen etiquetas nuevas. Nunca se cambia sin foto.
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

create table if not exists correcciones_vencimiento (
  id_correccion uuid primary key default gen_random_uuid(),
  id_producto uuid not null references productos (id_producto) on delete cascade,
  id_variante uuid not null references variantes_producto (id_variante) on delete cascade,
  nombre text not null,
  tandas uuid[] not null,              -- las de fraccionados que tienen esa fecha y siguen en la góndola
  lotes text,                          -- los códigos de lote, para mostrar
  decia date not null,
  dice date not null,                  -- lo que se lee en la bolsa grande
  bolsitas integer not null check (bolsitas > 0),
  foto_path text not null,
  -- PENDIENTE → APROBADA (falta cambiar las etiquetas) → LISTA, o RECHAZADA.
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'LISTA')),
  pedido_por text,
  creado timestamptz not null default now(),
  resuelto_por text,
  resuelto_en timestamptz,
  listo_por text,
  listo_en timestamptz
);
-- Un solo pedido abierto por producto y fecha.
create unique index if not exists correcciones_vencimiento_abierta on correcciones_vencimiento (id_producto, decia) where estado = 'PENDIENTE';
create index if not exists correcciones_vencimiento_estado on correcciones_vencimiento (estado, creado desc);
alter table correcciones_vencimiento enable row level security;
