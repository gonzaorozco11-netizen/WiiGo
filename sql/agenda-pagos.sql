-- Pagos y cobros con fecha (Gonzalo, 17/12): echeq emitidos, impuestos, cobros que no
-- son canon… Cada uno con su día, aviso en el Inicio y por mail, y la foto del
-- comprobante al marcarlo hecho. Y en los gastos: qué factura te dieron y la foto
-- del comprobante de pago. Correr una vez en el SQL Editor de Supabase.

create table if not exists agenda_pagos (
  id_item uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('PAGO', 'COBRO')),
  titulo text not null,
  a_quien text,
  monto numeric(14, 2),
  fecha date not null,
  medio text,                 -- ECHEQ, TRANSFERENCIA, EFECTIVO, DEBITO, OTRO
  numero text,                -- n.º de echeq u operación
  -- Si es un gasto del local: al marcarlo pagado se anota solo en Gastos.
  -- Sin categoría (pago a un proveedor de mercadería) no se anota, para no contarlo dos veces.
  id_categoria uuid references categorias_gasto(id_categoria),
  id_subcategoria uuid references subcategorias_gasto(id_subcategoria),
  grupo uuid,                 -- los echeq cargados juntos («5 echeq de una»)
  cuota int,
  cuotas int,
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'HECHO', 'ANULADO')),
  hecho_el timestamptz,
  hecho_por text,
  comprobante_path text,
  id_gasto uuid references gastos(id_gasto) on delete set null,
  nota text,
  creado_por text,
  creado_el timestamptz not null default now()
);
create index if not exists agenda_pagos_fecha on agenda_pagos(fecha) where estado = 'PENDIENTE';
alter table agenda_pagos enable row level security;

alter table gastos add column if not exists tipo_factura text;   -- A_SOCIEDAD, A_PERSONAL, CONSUMIDOR_FINAL, SIN_FACTURA
alter table gastos add column if not exists pago_path text;      -- foto del comprobante de pago

-- Las fotos (facturas, tickets y comprobantes de pago) van al bucket que ya usan los gastos.
insert into storage.buckets (id, name, public) values ('comprobantes-gasto', 'comprobantes-gasto', false)
on conflict (id) do nothing;
