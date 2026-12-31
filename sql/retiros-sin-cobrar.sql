-- Retiros sin cobrar (Gonzalo, 31/12/2026).
--
-- La marca habilita a una persona (una influencer, por ejemplo) a retirar productos
-- sin pagar. El operativo los aparta en la tablet (ahí baja el stock) y, cuando la
-- persona viene, firma y se los lleva. Si no vino, vuelven a la góndola y se suman.
-- Los de WiiGo Dietética los habilita Gonzalo. Ver lib/retiros.ts.
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

create table if not exists retiros_sin_cobrar (
  id_retiro uuid primary key default gen_random_uuid(),
  id_marca uuid not null references marcas (id_marca),
  id_local uuid not null references locales (id_local),
  nombre text not null,
  instagram text,
  hasta date not null,                -- último día que puede venir (inclusive)
  items jsonb not null default '[]',  -- [{ idVariante, nombre, cantidad, apartado }]
  estado text not null default 'HABILITADO'
    check (estado in ('HABILITADO', 'APARTADO', 'ENTREGADO', 'DEVUELTO', 'CANCELADO')),
  habilitado_en timestamptz not null default now(),
  habilitado_por text,
  apartado_en timestamptz,
  apartado_por text,
  cancelado_en timestamptz,           -- la marca lo canceló (si ya estaba apartado, falta devolverlo)
  cerrado_en timestamptz,             -- cuándo se entregó o volvió a la góndola
  cerrado_por text,
  firma text,                         -- PNG chico (data:image/png;base64,...)
  publico_en timestamptz,             -- la marca marcó que ya publicó
  costo numeric,                      -- lo que le costó a WiiGo (solo productos propios)
  error text                          -- si algo no se pudo aplicar, qué falta
);
create index if not exists retiros_marca on retiros_sin_cobrar (id_marca, habilitado_en desc);
create index if not exists retiros_abiertos on retiros_sin_cobrar (id_local) where estado in ('HABILITADO', 'APARTADO');
alter table retiros_sin_cobrar enable row level security;
