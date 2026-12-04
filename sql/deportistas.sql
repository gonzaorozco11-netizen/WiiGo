-- Deportistas WiiGo (Gonzalo, 2026-12-04): deportistas amateurs de Mendoza que se
-- muestran en la pantalla asesora como las nutricionistas, con sus carreras, sus
-- fotos y lo que usan de WiiGo. Por ahora sin código ni descuento, y entran gratis.
-- Los carga WiiGo desde Base de Datos → Deportistas.
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin romper nada.

-- 1) El deportista.
--    deporte: el que se muestra arriba del nombre (ULTRA TRAIL, JUDO…), 16 letras como máximo.
--    linea: la de cursiva («Amateur · En la montaña desde 2019»).
--    chip_1..3: las 3 etiquetas de la historia (zona · especialidad · dónde), nada que se venza.
--    foto_foco: dónde está él en la foto («50% 30%»), para recortarla sin cortarle la cara.
--    id_profesional: su nutricionista (sale en su ficha y él en la de ella).
create table if not exists deportistas (
  id_deportista    uuid primary key default gen_random_uuid(),
  nombre           text not null,
  apellido         text,
  deporte          text not null check (char_length(deporte) between 1 and 16),
  frase            text,
  linea            text,
  chip_1           text,
  chip_2           text,
  chip_3           text,
  instagram        text,
  team             text,
  fecha_nacimiento date,
  foto             text,
  foto_foco        text,
  id_profesional   uuid references profesionales(id_profesional) on delete set null,
  publicado        boolean not null default false,
  orden            integer not null default 0,
  estado           text not null default 'ACTIVO' check (estado in ('ACTIVO', 'INACTIVO')),
  creado_el        timestamptz not null default now()
);
alter table deportistas enable row level security;
-- Su próxima carrera: sale con cuenta regresiva y se esconde sola cuando pasa la fecha.
alter table deportistas add column if not exists proxima_nombre text;
alter table deportistas add column if not exists proxima_lugar text;
alter table deportistas add column if not exists proxima_fecha date;

-- 2) Sus carreras (o torneos), cada una con su foto.
create table if not exists carreras_deportista (
  id_carrera     uuid primary key default gen_random_uuid(),
  id_deportista  uuid not null references deportistas(id_deportista) on delete cascade,
  nombre         text not null,
  lugar          text,
  anio           integer check (anio between 1950 and 2100),
  km             numeric check (km > 0),
  foto           text,
  foto_foco      text,
  orden          integer not null default 0,
  creada_el      timestamptz not null default now()
);
create index if not exists carreras_deportista_idx on carreras_deportista(id_deportista);
alter table carreras_deportista enable row level security;

-- 3) Lo que usa de WiiGo. CARRERA = «En carrera» (lo que lleva) · DIA = «Antes de la carrera» (con qué se suplementa).
create table if not exists productos_deportista (
  id             uuid primary key default gen_random_uuid(),
  id_deportista  uuid not null references deportistas(id_deportista) on delete cascade,
  id_producto    uuid not null references productos(id_producto) on delete cascade,
  grupo          text not null check (grupo in ('CARRERA', 'DIA')),
  titulo         text,               -- nombre corto para la pantalla («Creatina Star»); si no, el del catálogo
  cuando         text,
  orden          integer not null default 0,
  unique (id_deportista, id_producto)
);
create index if not exists productos_deportista_idx on productos_deportista(id_deportista);
alter table productos_deportista enable row level security;

-- 4) Las fotos: públicas, las muestra la pantalla del local.
insert into storage.buckets (id, name, public)
values ('fotos-deportistas', 'fotos-deportistas', true)
on conflict (id) do nothing;
