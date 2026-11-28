-- Saldo a favor: el vuelto que no se pudo dar queda en la cuenta del cliente
-- (Gonzalo, 2026-11-28). Es plata del cliente, aparte de los puntos: se usa
-- en cualquier producto, sin tope y no vence. Sin regalo: se guarda lo justo.
-- Hasta $5.000 por vez (lib/saldoFavor.ts). Se puede correr más de una vez.

alter table clientes add column if not exists saldo_favor numeric not null default 0;

-- En la venta: cuánto vuelto quedó guardado (entró al cajón y es del cliente)
-- y cuánto saldo se usó para pagarla (no entró plata por eso).
alter table ventas add column if not exists vuelto_guardado numeric not null default 0;
alter table ventas add column if not exists saldo_favor_usado numeric not null default 0;

-- Cada movimiento, para poder explicarle al cliente de dónde salió su saldo.
create table if not exists saldo_favor_movimientos (
  id_movimiento uuid primary key default gen_random_uuid(),
  id_cliente uuid not null references clientes(id_cliente),
  id_venta uuid references ventas(id_venta),
  tipo text not null check (tipo in ('VUELTO', 'USO', 'REINTEGRO', 'AJUSTE')),
  monto numeric not null,
  saldo_nuevo numeric not null,
  usuario text,
  creado timestamptz not null default now()
);
create index if not exists saldo_favor_mov_cliente on saldo_favor_movimientos (id_cliente, creado desc);
create index if not exists saldo_favor_mov_venta on saldo_favor_movimientos (id_venta);
alter table saldo_favor_movimientos enable row level security;
