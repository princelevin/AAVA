-- Aava initial schema. Run with `supabase db push` after linking a Supabase project.

create extension if not exists "pgcrypto";

create type public.product_status as enum ('draft', 'published', 'archived');

create table public.seller_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  business_name text not null,
  display_name text,
  city text,
  preferred_language text default 'en',
  instagram_handle text,
  whatsapp_number text,
  storefront_slug text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.seller_profiles(id) on delete cascade,
  title text not null,
  category text not null,
  fabric text,
  color text,
  work text,
  occasions text[] not null default '{}',
  description text,
  short_caption text,
  hashtags text[] not null default '{}',
  price_min numeric(12,2),
  price_max numeric(12,2),
  price numeric(12,2) not null,
  pricing_rationale text,
  ai_confidence numeric(4,3),
  original_image_path text,
  generated_image_path text,
  ai_analysis jsonb not null default '{}'::jsonb,
  status public.product_status not null default 'draft',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_seller_id_idx on public.products(seller_id);
create index products_status_idx on public.products(status);

alter table public.seller_profiles enable row level security;
alter table public.products enable row level security;

create policy "sellers manage their profile"
on public.seller_profiles for all to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

create policy "sellers manage their products"
on public.products for all to authenticated
using ((select auth.uid()) = seller_id)
with check ((select auth.uid()) = seller_id);

create policy "published products are publicly readable"
on public.products for select to anon, authenticated
using (status = 'published');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-media',
  'product-media',
  true,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do nothing;

create policy "public can view product media"
on storage.objects for select to public
using (bucket_id = 'product-media');

create policy "sellers upload into their folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "sellers update their media"
on storage.objects for update to authenticated
using (
  bucket_id = 'product-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "sellers delete their media"
on storage.objects for delete to authenticated
using (
  bucket_id = 'product-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
