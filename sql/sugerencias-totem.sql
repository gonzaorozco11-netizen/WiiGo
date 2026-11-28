-- Sugerencias del tótem (Gonzalo, 2026-11-28): cada vez que el tótem ofrece
-- algo antes de pagar (un combo, un complemento, lo que se compra junto o algo
-- de impulso) queda anotado y si el cliente dijo que sí. Sirve para ver qué
-- sugerencias venden y sacar las que nadie acepta.
-- Se puede correr más de una vez sin romper nada.

create table if not exists sugerencias_totem (
  id_sugerencia uuid primary key default gen_random_uuid(),
  id_local      uuid not null,
  tipo          text not null check (tipo in ('COMBO', 'COMPLEMENTO', 'JUNTOS', 'IMPULSO')),
  id_producto   uuid not null,
  aceptada      boolean not null default false,
  total_carrito numeric not null default 0,
  creado_en     timestamptz not null default now()
);
create index if not exists sugerencias_totem_fecha on sugerencias_totem (creado_en);
alter table sugerencias_totem enable row level security;
