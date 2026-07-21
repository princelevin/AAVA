-- Aava core product workflow schema.
-- Safe to run on a new Supabase project and idempotent for existing demo projects.

create extension if not exists "uuid-ossp";

create table if not exists products (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  business_id text not null default 'demo',
  name text not null,
  category text not null,
  sku text unique,
  cost_price numeric(10,2) not null default 0,
  selling_price numeric(10,2),
  status text not null default 'draft'
    check (status in ('draft','analyzing','clarifying','pricing','generating','pending_approval','published','rejected')),
  merchant_note text,
  truth_record jsonb,
  text_assets jsonb,
  suggested_keywords text[] default '{}',
  stock_quantity int not null default 1,
  positioning text
);

create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists products_updated_at on products;
create trigger products_updated_at
  before update on products
  for each row execute function update_updated_at();

create table if not exists product_images (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz default now(),
  product_id uuid not null references products(id) on delete cascade,
  url text not null,
  image_type text not null default 'original'
    check (image_type in ('original', 'catalog', 'lifestyle', 'campaign')),
  fidelity_score numeric(5,2),
  fidelity_result jsonb,
  fidelity_passed boolean,
  rejection_reason text,
  display_order int not null default 0
);

create index if not exists product_images_product_id on product_images(product_id);

create table if not exists approvals (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz default now(),
  product_id uuid not null references products(id) on delete cascade,
  merchant_decision text not null default 'pending'
    check (merchant_decision in ('approved', 'rejected', 'pending')),
  decided_at timestamptz,
  checklist jsonb,
  notes text
);

create index if not exists approvals_product_id on approvals(product_id);

create table if not exists agent_tasks (
  id uuid primary key default uuid_generate_v4(),
  created_at timestamptz default now(),
  product_id uuid references products(id) on delete set null,
  task_type text not null,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed')),
  result jsonb,
  error text,
  duration_ms int
);

create index if not exists agent_tasks_product_id on agent_tasks(product_id);
create index if not exists agent_tasks_status on agent_tasks(status);

grant all on products to anon, authenticated, service_role;
grant all on product_images to anon, authenticated, service_role;
grant all on approvals to anon, authenticated, service_role;
grant all on agent_tasks to anon, authenticated, service_role;

alter table products enable row level security;
alter table product_images enable row level security;
alter table approvals enable row level security;
alter table agent_tasks enable row level security;

drop policy if exists "Allow all for demo" on products;
create policy "Allow all for demo" on products for all using (true) with check (true);
drop policy if exists "Allow all for demo" on product_images;
create policy "Allow all for demo" on product_images for all using (true) with check (true);
drop policy if exists "Allow all for demo" on approvals;
create policy "Allow all for demo" on approvals for all using (true) with check (true);
drop policy if exists "Allow all for demo" on agent_tasks;
create policy "Allow all for demo" on agent_tasks for all using (true) with check (true);
