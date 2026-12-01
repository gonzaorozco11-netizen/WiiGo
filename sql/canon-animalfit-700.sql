-- Animalfit pasa a $700.000 + IVA por mes (Gonzalo, 1/12/2026, después de la
-- reunión con Federico). Noviembre sigue proporcional: 16 de 30 días.
--   Noviembre: $373.333,33 + IVA $78.400 = $451.733,33 (antes $484.000).
-- Se corre una sola vez en el SQL Editor de Supabase. Si se corre de nuevo no
-- cambia nada (solo toca el cargo de noviembre que todavía dice $400.000 neto).

-- 1) El canon de diciembre en adelante.
update cargos_recurrentes_marca r
set monto_estimado = 700000
from marcas m
where m.id_marca = r.id_marca and m.nombre = 'Animalfit' and r.descripcion = 'Canon mensual';

-- 2) El cargo de noviembre que ya se cargó solo el 25/11, y los saldos de lo que vino después.
with nov as (
  select c.id_movimiento, c.id_marca, c.fecha, 451733.33 - c.importe as dif
  from movimientos_cuenta_comercial_marca c
  join marcas m on m.id_marca = c.id_marca
  where m.nombre = 'Animalfit' and c.tipo_cargo = 'CARGO_RECURRENTE'
    and c.periodo = '2026-11' and c.neto = 400000
),
despues as (
  update movimientos_cuenta_comercial_marca c
  set saldo_anterior = c.saldo_anterior + nov.dif, saldo_nuevo = c.saldo_nuevo + nov.dif
  from nov
  where c.id_marca = nov.id_marca and c.fecha > nov.fecha
  returning c.id_movimiento
)
update movimientos_cuenta_comercial_marca c
set neto = 373333.33, iva = 78400, importe = 451733.33,
    saldo_nuevo = c.saldo_anterior + 451733.33
from nov
where c.id_movimiento = nov.id_movimiento;

-- Para ver cómo quedó:
select m.nombre, r.monto_estimado from cargos_recurrentes_marca r join marcas m using (id_marca)
where r.descripcion = 'Canon mensual';
select m.nombre, c.periodo, c.neto, c.iva, c.importe, c.observaciones
from movimientos_cuenta_comercial_marca c join marcas m using (id_marca)
where c.tipo_cargo = 'CARGO_RECURRENTE' and c.periodo = '2026-11';

-- Y si hoy a las 6 salió el mail del canon (la pausa se publicó recién a las 10:56):
select m.nombre, a.*
from avisos_enviados a join marcas m using (id_marca)
where a.tipo = 'CANON';
