-- Redondeo en efectivo (Gonzalo, 17/12): el cliente entrega un poco menos (hasta $50)
-- y la diferencia la pone WiiGo. La venta y la factura quedan por el total; acá se
-- anota cuánto faltó, para que el arqueo cuadre y se vea cuánto nos cuesta.
-- Correr una vez en el SQL Editor de Supabase.
alter table ventas add column if not exists redondeo_efectivo integer not null default 0;
