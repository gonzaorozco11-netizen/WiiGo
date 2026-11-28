-- Recordatorios de pedidos online listos (Gonzalo, 2026-11-28): cuándo se le
-- mandó al cliente «tu pedido te espera» y «último día para retirarlo», para
-- mandar uno solo de cada uno. Se puede correr más de una vez sin romper nada.

alter table pedidos_online add column if not exists recordado_at timestamptz;
alter table pedidos_online add column if not exists ultimo_dia_at timestamptz;
