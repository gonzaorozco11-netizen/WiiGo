-- Firmas de cada entrega (Gonzalo, 15/12/2026).
--
-- Cuando el local recibe la mercadería de una marca firman los dos: quien la
-- trae (nombre y apellido, de la marca) y el operativo que la recibe. La marca
-- las ve en su portal, en «Mis entregas», al lado de lo que llegó.
--
-- Las firmas se guardan como imagen PNG chica (data:image/png;base64,...,
-- unos pocos KB, ver components/PadFirma.tsx). Quien recibe ya queda en la
-- columna `usuario` de siempre.
--
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.

alter table recepciones add column if not exists entrego_nombre text;
alter table recepciones add column if not exists entrego_firma text;
alter table recepciones add column if not exists recibio_firma text;
