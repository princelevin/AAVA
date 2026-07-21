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
