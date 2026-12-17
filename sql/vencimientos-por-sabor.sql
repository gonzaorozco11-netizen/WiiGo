-- Vencimientos por sabor (Gonzalo, 18/12): las barritas Crudda, las proteínas, los
-- pancakes… tienen sabores, y cada sabor puede tener otra fecha. Cada fecha cargada
-- en «Revisar productos» ahora dice de qué sabor es. Lo de un solo sabor sigue igual
-- (id_variante vacío). Correr una vez en el SQL Editor de Supabase.
alter table vencimientos_lotes
  add column if not exists id_variante uuid references variantes_producto(id_variante) on delete cascade;
create index if not exists vencimientos_lotes_variante on vencimientos_lotes(id_variante);
