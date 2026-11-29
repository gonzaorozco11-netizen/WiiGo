-- Historias de Instagram de los clientes (Gonzalo, 2026-11-28).
--
-- Al pagar, el comprobante del celular trae una historia armada con lo que
-- compró (8 formatos con humor, app/comprobante/[idVenta]/historia). Si la
-- sube y etiqueta a @wiigo.arg, a WiiGo le llega la mención; en la pantalla
-- «Historias» se busca el número de compra que se ve en la foto y se toca
-- «Se subió»: se suman 200 puntos (una vez por mes por cliente) y le llega un
-- mail. Se puede correr más de una vez sin romper nada.

-- Las aprobadas: una por compra.
create table if not exists historias_instagram (
  id_historia uuid primary key default gen_random_uuid(),
  id_venta uuid not null unique references ventas(id_venta),
  id_cliente uuid not null references clientes(id_cliente),
  formato text,
  puntos integer not null default 0,
  aprobado_por text,
  aprobado_at timestamptz not null default now()
);
create index if not exists historias_instagram_cliente on historias_instagram (id_cliente, aprobado_at desc);

-- Lo que hacen en el celular (compartir / guardar), para saber qué formato gusta más.
create table if not exists historias_eventos (
  id_evento uuid primary key default gen_random_uuid(),
  id_venta uuid not null references ventas(id_venta),
  formato text not null,
  accion text not null check (accion in ('COMPARTIR', 'GUARDAR')),
  creado timestamptz not null default now()
);
create index if not exists historias_eventos_venta on historias_eventos (id_venta, creado desc);

-- El @ de Instagram que escribe el cliente al compartir (28/11): en «Historias»
-- los chicos lo encuentran por la mención, sin buscar el número en la foto.
alter table historias_eventos add column if not exists instagram text;

-- Solo el servidor (service role) las toca.
alter table historias_instagram enable row level security;
alter table historias_eventos enable row level security;
