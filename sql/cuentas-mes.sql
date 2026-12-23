-- Cuentas del mes (23/12/2026): a qué mes se imputa un pago o cobro con fecha.
-- Ej.: la luz de diciembre que se paga el 10 de enero cuenta en diciembre.
-- Correr una sola vez en Supabase (SQL Editor → New query → pegar → Run).
-- Sin esto todo funciona igual, pero lo pendiente cuenta en el mes de su fecha.

alter table agenda_pagos add column if not exists periodo text; -- YYYY-MM
