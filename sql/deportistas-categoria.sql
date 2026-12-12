-- Deportistas: categoría en cada competencia (12/12).
-- Para los deportes que no se miden en kilómetros (judo: «SM -90 kg»).
-- Correr una vez en el SQL Editor de Supabase. Se puede correr de nuevo sin problema.
alter table carreras_deportista add column if not exists categoria text;
