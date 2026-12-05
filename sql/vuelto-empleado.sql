-- Vuelto de su plata (Gonzalo, 2026-12-04): cuando no hay cambio en la caja,
-- el operativo le da el vuelto al cliente de su bolsillo. Queda anotado en la
-- venta a su nombre: la plata del cliente se queda en el cajón (el cierre la
-- espera) y el Dueño se la devuelve después («Ya se lo transferí» en Turnos).
-- Se puede correr más de una vez.

alter table ventas add column if not exists vuelto_empleado numeric not null default 0;
alter table ventas add column if not exists vuelto_empleado_id_usuario uuid references usuarios(id_usuario);
alter table ventas add column if not exists vuelto_empleado_nombre text;
alter table ventas add column if not exists vuelto_empleado_devuelto_el timestamptz;
alter table ventas add column if not exists vuelto_empleado_devuelto_por text;

-- Lo que el Dueño todavía tiene que devolver: Mis Tareas lo mira en cada inicio.
create index if not exists ventas_vuelto_empleado_sin_devolver
  on ventas (vuelto_empleado_id_usuario)
  where vuelto_empleado > 0 and vuelto_empleado_devuelto_el is null;
