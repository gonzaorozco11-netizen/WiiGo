-- Mis objetivos (Gonzalo, 31/12/2026). Ver lib/objetivosMes.ts.
--
-- Las metas viven en el código (METAS); los avances salen de las ventas, los conteos y
-- las cajas. Acá va solo lo que no existía: los WhatsApp de clientes y qué ya se mostró.
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

-- Clientes que dijeron que sí a que les escribamos por WhatsApp, y quién lo consiguió.
create table if not exists contactos_whatsapp (
  id_contacto uuid primary key default gen_random_uuid(),
  telefono text not null unique,      -- solo números, con 549 adelante
  nombre text not null,
  interes text,                       -- qué le interesa
  acepto_en timestamptz not null default now(),  -- dijo que sí
  id_usuario uuid,                    -- quién lo consiguió
  usuario text,
  baja_en timestamptz                 -- pidió que no le escriban más
);
create index if not exists contactos_whatsapp_quien on contactos_whatsapp (id_usuario, acepto_en);
alter table contactos_whatsapp enable row level security;

-- Lo que ya se mostró, para no repetirlo: FRASE (una por día), LOGRO (un festejo por
-- objetivo y mes) y FELICITO (una felicitación por día al compañero).
create table if not exists objetivos_eventos (
  id_evento uuid primary key default gen_random_uuid(),
  id_usuario uuid not null,
  tipo text not null check (tipo in ('FRASE', 'LOGRO', 'FELICITO')),
  clave text not null,
  para uuid,
  creado timestamptz not null default now(),
  unique (id_usuario, tipo, clave)
);
create index if not exists objetivos_eventos_para on objetivos_eventos (para, creado);
alter table objetivos_eventos enable row level security;
