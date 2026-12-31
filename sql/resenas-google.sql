-- A qué clientes se les pidió la opinión en Google (Gonzalo, 31/12/2026).
--
-- El equipo anota el nombre; Gonzalo marca quién la dejó mirando el perfil. A propósito no
-- hay meta, premio ni filtro por estrellas: Google prohíbe pedirle al personal una cantidad
-- de reseñas y pedir solo las buenas (support.google.com/contributionpolicy/answer/7400114).
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

create table if not exists resenas_google (
  id_resena uuid primary key default gen_random_uuid(),
  cliente text not null,
  id_usuario uuid,
  usuario text,
  pedida_en timestamptz not null default now(),
  dejada_en timestamptz               -- Gonzalo vio la reseña en Google
);
create index if not exists resenas_google_quien on resenas_google (id_usuario, pedida_en desc);
alter table resenas_google enable row level security;
