-- «Lo pagué» en Liquidaciones (Gonzalo, 1/12/2026): al cerrar la liquidación de
-- una marca queda anotado cuánto se le pagó en efectivo y cuánto por
-- transferencia, y el efectivo sale de la Caja Administración.
--
-- Se corre una sola vez en el SQL Editor de Supabase. Se puede correr de nuevo
-- sin romper nada.

alter table liquidaciones add column if not exists pagado_efectivo numeric(12,2);
alter table liquidaciones add column if not exists pagado_transferencia numeric(12,2);

-- El egreso de efectivo de la caja apunta a su liquidación.
alter table movimientos_caja_admin add column if not exists id_liquidacion uuid references liquidaciones(id_liquidacion);

-- Para ver que quedó (tiene que devolver las 3 columnas):
select table_name, column_name from information_schema.columns
where (table_name = 'liquidaciones' and column_name in ('pagado_efectivo', 'pagado_transferencia'))
   or (table_name = 'movimientos_caja_admin' and column_name = 'id_liquidacion');
