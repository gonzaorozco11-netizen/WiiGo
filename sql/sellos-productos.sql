-- Sellos de los productos (Gonzalo, 16/12).
-- El equipo revisa cada paquete en la tablet (pantalla /sellos) y toca los sellos
-- que trae. Los sellos son las mismas «preferencias» de la pantalla asesora
-- (filtros_producto / producto_filtros); acá queda además qué octógonos tiene y
-- quién lo revisó. Correr una vez en el SQL Editor de Supabase.

create table if not exists sellos_revision (
  id_producto uuid primary key references productos(id_producto) on delete cascade,
  octogonos text[] not null default '{}',
  sin_sellos boolean not null default false,
  revisado_por text,
  revisado_en timestamptz not null default now()
);
alter table sellos_revision enable row level security;

-- Vencimientos de lo envasado (16/12): en la misma revisión se cargan las fechas que hay
-- en la góndola, cada una con cuántas unidades. Se reemplazan enteras cada vez que se
-- revisa o se controla. Lo fraccionado no va acá: sale de las tandas de Fraccionar.
create table if not exists vencimientos_lotes (
  id_lote uuid primary key default gen_random_uuid(),
  id_producto uuid not null references productos(id_producto) on delete cascade,
  vence date not null,
  solo_mes boolean not null default false,
  cantidad integer not null check (cantidad > 0),
  cargado_por text,
  cargado_en timestamptz not null default now()
);
create index if not exists vencimientos_lotes_producto on vencimientos_lotes(id_producto);
alter table vencimientos_lotes enable row level security;

-- Cuándo se miraron las fechas de cada producto por última vez (y si no trae fecha).
alter table sellos_revision add column if not exists fechas_en timestamptz;
alter table sellos_revision add column if not exists sin_fecha boolean not null default false;
alter table sellos_revision add column if not exists stock_al_revisar integer;

-- «Tiene otro sello» (16/12): lo que no está en la lista lo escriben los chicos y le
-- llega a Gonzalo en Catálogo asesor para decidir si se suma como preferencia.
alter table sellos_revision add column if not exists otro_sello text;
alter table sellos_revision add column if not exists otro_sello_resuelto boolean not null default false;

-- Los sellos nuevos. En la pantalla asesora aparecen recién cuando algún producto los tiene.
insert into filtros_producto (nombre, nombre_en, nombre_pt, orden, estado)
select v.nombre, v.en, v.pt, v.orden, 'ACTIVO'
from (values
  ('VEGANO', 'VEGAN', 'VEGANO', 5),
  ('ORGÁNICO', 'ORGANIC', 'ORGÂNICO', 6),
  ('KOSHER', 'KOSHER', 'KOSHER', 7),
  ('LIBRE DE OCTÓGONOS', 'NO WARNING LABELS', 'SEM SELOS DE ADVERTÊNCIA', 8)
) as v(nombre, en, pt, orden)
where not exists (select 1 from filtros_producto f where upper(f.nombre) = v.nombre);
