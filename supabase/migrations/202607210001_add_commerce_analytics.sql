-- Aava commerce analytics for Maanvi / Maanvi's boutique.
-- Safe to run more than once in the Supabase SQL editor.

create table if not exists product_visits (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz not null default now(),
  business_id text not null default 'demo',
  product_id uuid not null references products(id) on delete cascade,
  session_id text,
  source text not null default 'storefront',
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists product_visits_business_created_at
  on product_visits(business_id, created_at desc);
create index if not exists product_visits_product_created_at
  on product_visits(product_id, created_at desc);
create unique index if not exists product_visits_seed_key
  on product_visits(business_id, (metadata->>'seed_key'))
  where metadata ? 'seed_key';

create table if not exists enquiries (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text not null default 'demo',
  product_id uuid not null references products(id) on delete cascade,
  session_id text,
  channel text not null default 'whatsapp'
    check (channel in ('whatsapp', 'instagram', 'phone', 'storefront', 'other')),
  status text not null default 'new'
    check (status in ('new', 'contacted', 'converted', 'closed')),
  message text,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists enquiries_business_created_at
  on enquiries(business_id, created_at desc);
create index if not exists enquiries_product_created_at
  on enquiries(product_id, created_at desc);
create unique index if not exists enquiries_seed_key
  on enquiries(business_id, (metadata->>'seed_key'))
  where metadata ? 'seed_key';

create table if not exists orders (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sold_at timestamptz not null default now(),
  business_id text not null default 'demo',
  product_id uuid references products(id) on delete set null,
  order_number text not null unique,
  quantity int not null default 1 check (quantity > 0),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  total_amount numeric(12,2) not null check (total_amount >= 0),
  status text not null default 'completed'
    check (status in ('pending', 'paid', 'completed', 'cancelled', 'refunded')),
  source text not null default 'manual',
  customer_name text,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists orders_business_sold_at
  on orders(business_id, sold_at desc);
create index if not exists orders_product_sold_at
  on orders(product_id, sold_at desc);
create index if not exists orders_status
  on orders(status);
create unique index if not exists orders_seed_key
  on orders(business_id, (metadata->>'seed_key'))
  where metadata ? 'seed_key';

drop trigger if exists enquiries_updated_at on enquiries;
create trigger enquiries_updated_at
  before update on enquiries
  for each row execute function update_updated_at();

drop trigger if exists orders_updated_at on orders;
create trigger orders_updated_at
  before update on orders
  for each row execute function update_updated_at();

alter table product_visits enable row level security;
alter table enquiries enable row level security;
alter table orders enable row level security;

drop policy if exists "Allow all for demo" on product_visits;
create policy "Allow all for demo" on product_visits
  for all using (true) with check (true);

drop policy if exists "Allow all for demo" on enquiries;
create policy "Allow all for demo" on enquiries
  for all using (true) with check (true);

drop policy if exists "Allow all for demo" on orders;
create policy "Allow all for demo" on orders
  for all using (true) with check (true);

-- Idempotent Maanvi demo activity for the current calendar month.
-- It attaches to an existing published product and never creates fake products.
do $$
declare
  seed_product_id uuid;
  seed_business_id text;
begin
  select id::text into seed_business_id
  from auth.users
  where lower(email) = 'demo@maanvi.in'
  limit 1;
  seed_business_id := coalesce(seed_business_id, 'demo');

  select id into seed_product_id
  from products
  where business_id = seed_business_id and status = 'published'
  order by (sku = 'AAVA-2025-001') desc, created_at asc
  limit 1;

  if seed_product_id is null then
    raise notice 'No published demo product found; Maanvi analytics seed skipped.';
    return;
  end if;

  insert into product_visits (
    created_at, business_id, product_id, session_id, source, metadata
  )
  select
    date_trunc('month', now()) + ((visit_no - 1) * ((now() - date_trunc('month', now())) / 300)),
    seed_business_id,
    seed_product_id,
    'maanvi-seed-visitor-' || lpad(visit_no::text, 3, '0'),
    case when visit_no % 5 = 0 then 'instagram' else 'storefront' end,
    jsonb_build_object(
      'seed_key', 'maanvi-visit-' || lpad(visit_no::text, 3, '0'),
      'image_type', case when visit_no <= 125 then 'catalog' else 'lifestyle' end
    )
  from generate_series(1, 300) as visits(visit_no)
  on conflict do nothing;

  insert into enquiries (
    created_at, updated_at, business_id, product_id, session_id, channel, status, message, metadata
  )
  select
    date_trunc('month', now()) + ((enquiry_no - 1) * ((now() - date_trunc('month', now())) / 18)),
    date_trunc('month', now()) + ((enquiry_no - 1) * ((now() - date_trunc('month', now())) / 18)),
    seed_business_id,
    seed_product_id,
    'maanvi-seed-enquiry-' || lpad(enquiry_no::text, 2, '0'),
    case when enquiry_no <= 14 then 'whatsapp' else 'instagram' end,
    case when enquiry_no <= 6 then 'converted' when enquiry_no <= 12 then 'contacted' else 'new' end,
    case when enquiry_no % 3 = 0 then 'Is this available for an upcoming function?' else 'Please share availability and delivery details.' end,
    jsonb_build_object('seed_key', 'maanvi-enquiry-' || lpad(enquiry_no::text, 2, '0'))
  from generate_series(1, 18) as enquiries_seed(enquiry_no)
  on conflict do nothing;

  insert into orders (
    created_at, updated_at, sold_at, business_id, product_id, order_number,
    quantity, unit_price, total_amount, status, source, metadata
  )
  select
    date_trunc('month', now()) + ((sale_no - 1) * ((now() - date_trunc('month', now())) / 16)),
    date_trunc('month', now()) + ((sale_no - 1) * ((now() - date_trunc('month', now())) / 16)),
    date_trunc('month', now()) + ((sale_no - 1) * ((now() - date_trunc('month', now())) / 16)),
    seed_business_id,
    seed_product_id,
    'MAANVI-' || to_char(now(), 'YYYYMM') || '-' || lpad(sale_no::text, 3, '0'),
    1,
    sale_amount,
    sale_amount,
    'completed',
    case when sale_no % 4 = 0 then 'instagram' else 'whatsapp' end,
    jsonb_build_object('seed_key', 'maanvi-order-' || to_char(now(), 'YYYYMM') || '-' || lpad(sale_no::text, 2, '0'))
  from unnest(array[
    2490::numeric, 2490, 2490, 2490,
    3190, 3190, 3190, 3190, 3190, 3190,
    2150, 2150, 2150, 2150, 2150, 2150
  ]) with ordinality as seeded_orders(sale_amount, sale_no)
  on conflict do nothing;
end $$;
