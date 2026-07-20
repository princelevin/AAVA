-- Supabase Auth tenancy for Aava boutique owners.
-- business_id remains text for compatibility and always stores auth.users.id::text.

create table if not exists merchant_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text not null,
  owner_name text not null,
  boutique_name text not null,
  storefront_slug text not null unique,
  onboarding_complete boolean not null default true
);

create index if not exists merchant_profiles_storefront_slug
  on merchant_profiles(storefront_slug);

drop trigger if exists merchant_profiles_updated_at on merchant_profiles;
create trigger merchant_profiles_updated_at
  before update on merchant_profiles
  for each row execute function update_updated_at();

create or replace function public.aava_storefront_slug(boutique text, owner_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  base_slug text;
  candidate text;
begin
  base_slug := trim(both '-' from regexp_replace(lower(coalesce(boutique, 'boutique')), '[^a-z0-9]+', '-', 'g'));
  if base_slug = '' then base_slug := 'boutique'; end if;
  candidate := left(base_slug, 48);
  if exists (select 1 from merchant_profiles where storefront_slug = candidate and id <> owner_id) then
    candidate := left(base_slug, 39) || '-' || left(replace(owner_id::text, '-', ''), 8);
  end if;
  return candidate;
end;
$$;

create or replace function public.handle_aava_user_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  boutique text;
  owner text;
begin
  boutique := coalesce(nullif(new.raw_user_meta_data->>'boutique_name', ''), 'My Boutique');
  owner := coalesce(nullif(new.raw_user_meta_data->>'owner_name', ''), split_part(new.email, '@', 1), 'Merchant');
  insert into merchant_profiles (id, email, owner_name, boutique_name, storefront_slug)
  values (new.id, coalesce(new.email, ''), owner, boutique, aava_storefront_slug(boutique, new.id))
  on conflict (id) do update set
    email = excluded.email,
    owner_name = excluded.owner_name,
    boutique_name = excluded.boutique_name;
  return new;
end;
$$;

drop trigger if exists on_aava_auth_user_created on auth.users;
create trigger on_aava_auth_user_created
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_aava_user_created();

-- Backfill users created before this migration, including the Maanvi demo owner.
insert into merchant_profiles (id, email, owner_name, boutique_name, storefront_slug)
select
  id,
  coalesce(email, ''),
  coalesce(nullif(raw_user_meta_data->>'owner_name', ''), split_part(email, '@', 1), 'Merchant'),
  coalesce(nullif(raw_user_meta_data->>'boutique_name', ''), 'My Boutique'),
  aava_storefront_slug(coalesce(nullif(raw_user_meta_data->>'boutique_name', ''), 'My Boutique'), id)
from auth.users
on conflict (id) do update set
  email = excluded.email,
  owner_name = excluded.owner_name,
  boutique_name = excluded.boutique_name;

-- Migrate the original single-merchant records when the demo user exists.
update products
set business_id = (select id::text from auth.users where lower(email) = 'demo@maanvi.in' limit 1)
where business_id = 'demo'
  and exists (select 1 from auth.users where lower(email) = 'demo@maanvi.in');

update product_visits
set business_id = (select id::text from auth.users where lower(email) = 'demo@maanvi.in' limit 1)
where business_id = 'demo'
  and exists (select 1 from auth.users where lower(email) = 'demo@maanvi.in');

update enquiries
set business_id = (select id::text from auth.users where lower(email) = 'demo@maanvi.in' limit 1)
where business_id = 'demo'
  and exists (select 1 from auth.users where lower(email) = 'demo@maanvi.in');

update orders
set business_id = (select id::text from auth.users where lower(email) = 'demo@maanvi.in' limit 1)
where business_id = 'demo'
  and exists (select 1 from auth.users where lower(email) = 'demo@maanvi.in');

alter table merchant_profiles enable row level security;

drop policy if exists "Profiles are publicly readable" on merchant_profiles;
create policy "Profiles are publicly readable" on merchant_profiles
  for select using (true);
drop policy if exists "Owners update their profile" on merchant_profiles;
create policy "Owners update their profile" on merchant_profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Replace the original open demo policies with tenant-aware rules.
drop policy if exists "Allow all for demo" on products;
drop policy if exists "Public reads published products" on products;
drop policy if exists "Owners insert products" on products;
drop policy if exists "Owners update products" on products;
drop policy if exists "Owners delete products" on products;
create policy "Public reads published products" on products
  for select using (status = 'published' or business_id = auth.uid()::text);
create policy "Owners insert products" on products
  for insert with check (business_id = auth.uid()::text);
create policy "Owners update products" on products
  for update using (business_id = auth.uid()::text) with check (business_id = auth.uid()::text);
create policy "Owners delete products" on products
  for delete using (business_id = auth.uid()::text);

drop policy if exists "Allow all for demo" on product_images;
drop policy if exists "Public reads published product images" on product_images;
drop policy if exists "Owners manage product images" on product_images;
create policy "Public reads published product images" on product_images
  for select using (exists (select 1 from products p where p.id = product_id and (p.status = 'published' or p.business_id = auth.uid()::text)));
create policy "Owners manage product images" on product_images
  for all using (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text))
  with check (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text));

drop policy if exists "Allow all for demo" on approvals;
drop policy if exists "Owners manage approvals" on approvals;
create policy "Owners manage approvals" on approvals
  for all using (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text))
  with check (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text));

drop policy if exists "Allow all for demo" on agent_tasks;
drop policy if exists "Owners manage agent tasks" on agent_tasks;
create policy "Owners manage agent tasks" on agent_tasks
  for all using (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text))
  with check (exists (select 1 from products p where p.id = product_id and p.business_id = auth.uid()::text));

drop policy if exists "Allow all for demo" on product_visits;
drop policy if exists "Owners read visits" on product_visits;
create policy "Owners read visits" on product_visits
  for select using (business_id = auth.uid()::text);

drop policy if exists "Allow all for demo" on enquiries;
drop policy if exists "Owners read and update enquiries" on enquiries;
create policy "Owners read and update enquiries" on enquiries
  for all using (business_id = auth.uid()::text) with check (business_id = auth.uid()::text);

drop policy if exists "Allow all for demo" on orders;
drop policy if exists "Owners manage orders" on orders;
create policy "Owners manage orders" on orders
  for all using (business_id = auth.uid()::text) with check (business_id = auth.uid()::text);

-- Storage object paths begin with the authenticated owner UUID.
drop policy if exists "Owners upload product images" on storage.objects;
create policy "Owners upload product images" on storage.objects
  for insert to authenticated with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Owners manage product images" on storage.objects;
create policy "Owners manage product images" on storage.objects
  for all to authenticated using (bucket_id = 'product-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Owners manage generated assets" on storage.objects;
create policy "Owners manage generated assets" on storage.objects
  for all to authenticated using (bucket_id = 'generated-assets' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Owners manage audio" on storage.objects;
create policy "Owners manage audio" on storage.objects
  for all to authenticated using (bucket_id = 'audio' and (storage.foldername(name))[1] = auth.uid()::text);
