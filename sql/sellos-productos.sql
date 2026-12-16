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
