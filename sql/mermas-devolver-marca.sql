-- Lo vencido que se da de baja desde «Por vencer» y es de una marca queda
-- apartado hasta que la marca lo retira (Gonzalo, 18/12). Estas dos columnas
-- guardan cuándo y quién se lo entregó. Correr una vez en el SQL Editor.
alter table mermas add column if not exists devuelto_a_marca_el timestamptz;
alter table mermas add column if not exists devuelto_a_marca_por text;
