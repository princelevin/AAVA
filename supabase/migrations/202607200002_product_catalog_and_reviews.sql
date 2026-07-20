-- Product catalog, AI versioning, media, pricing, and merchant review history.
-- This migration keeps the original columns on `products` as the current
-- storefront snapshot while normalized tables preserve every AI version.

alter type public.product_status add value if not exists 'pending_approval' after 'draft';

create type public.ai_run_status as enum ('processing', 'completed', 'failed');
create type public.content_review_status as enum ('pending', 'approved', 'rejected');
create type public.review_decision as enum ('approved', 'rejected');
create type public.media_origin as enum ('merchant_upload', 'ai_generated');
create type public.media_kind as enum ('product_photo', 'catalog_image', 'detail_image', 'social_image');
create type public.pricing_source as enum ('ai_suggestion', 'merchant_override');

alter table public.products
  add column sku text,
  add column currency text not null default 'INR',
  add column submitted_for_review_at timestamptz,
  add column approved_at timestamptz,
  add column archived_at timestamptz,
  add constraint products_currency_format_check check (currency ~ '^[A-Z]{3}$'),
  add constraint products_seller_sku_unique unique (seller_id, sku);

create table public.product_ai_analyses (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  version integer not null check (version > 0),
  status public.ai_run_status not null default 'processing',
  model text not null,
  prompt_version text,
  source_voice_transcript text,
  seller_context text,
  category text,
  subcategory text,
  fabric text,
  fabric_confidence numeric(4,3) check (fabric_confidence between 0 and 1),
  primary_color text,
  colors text[] not null default '{}',
  color_confidence numeric(4,3) check (color_confidence between 0 and 1),
  occasions text[] not null default '{}',
  styles text[] not null default '{}',
  pattern text,
  weave text,
  embellishments text[] not null default '{}',
  work_technique text,
  silhouette text,
  care_instructions text[] not null default '{}',
  product_attributes jsonb not null default '{}'::jsonb,
  confidence_scores jsonb not null default '{}'::jsonb,
  raw_response jsonb not null default '{}'::jsonb,
  error_message text,
  review_status public.content_review_status not null default 'pending',
  is_current boolean not null default true,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, version),
  constraint product_ai_analysis_completion_check check (
    (status = 'completed' and completed_at is not null and error_message is null)
    or (status = 'failed' and error_message is not null)
    or status = 'processing'
  )
);

create unique index product_ai_analyses_one_current_idx
  on public.product_ai_analyses(product_id)
  where is_current;
create index product_ai_analyses_product_created_idx
  on public.product_ai_analyses(product_id, created_at desc);
create index product_ai_analyses_review_queue_idx
  on public.product_ai_analyses(review_status, created_at)
  where review_status = 'pending';

create table public.product_listing_versions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  analysis_id uuid references public.product_ai_analyses(id) on delete set null,
  version integer not null check (version > 0),
  language text not null default 'en-IN',
  title text not null,
  description text not null,
  short_caption text,
  alt_text text,
  hashtags text[] not null default '{}',
  image_prompt text,
  model text not null,
  prompt_version text,
  generation_metadata jsonb not null default '{}'::jsonb,
  review_status public.content_review_status not null default 'pending',
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, version)
);

create unique index product_listing_versions_one_current_idx
  on public.product_listing_versions(product_id)
  where is_current;
create index product_listing_versions_review_queue_idx
  on public.product_listing_versions(review_status, created_at)
  where review_status = 'pending';

create table public.product_price_versions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  analysis_id uuid references public.product_ai_analyses(id) on delete set null,
  version integer not null check (version > 0),
  source public.pricing_source not null default 'ai_suggestion',
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  cost_price numeric(12,2) check (cost_price is null or cost_price >= 0),
  suggested_min numeric(12,2) check (suggested_min is null or suggested_min >= 0),
  suggested_max numeric(12,2) check (suggested_max is null or suggested_max >= 0),
  recommended_price numeric(12,2) check (recommended_price is null or recommended_price >= 0),
  merchant_price numeric(12,2) check (merchant_price is null or merchant_price >= 0),
  rationale text,
  confidence numeric(4,3) check (confidence is null or confidence between 0 and 1),
  market_inputs jsonb not null default '{}'::jsonb,
  review_status public.content_review_status not null default 'pending',
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, version),
  constraint product_price_range_check check (
    suggested_min is null or suggested_max is null or suggested_min <= suggested_max
  )
);

create unique index product_price_versions_one_current_idx
  on public.product_price_versions(product_id)
  where is_current;
create index product_price_versions_review_queue_idx
  on public.product_price_versions(review_status, created_at)
  where review_status = 'pending';

create table public.product_media (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  origin public.media_origin not null,
  kind public.media_kind not null,
  storage_bucket text not null default 'product-media',
  storage_path text not null,
  published_storage_path text,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  sort_order integer not null default 0 check (sort_order >= 0),
  is_primary boolean not null default false,
  alt_text text,
  ai_model text,
  ai_prompt text,
  generation_metadata jsonb not null default '{}'::jsonb,
  review_status public.content_review_status,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (storage_bucket, storage_path),
  constraint generated_media_review_check check (
    origin <> 'ai_generated' or review_status is not null
  )
);

create unique index product_media_one_primary_per_kind_idx
  on public.product_media(product_id, kind)
  where is_primary;
create index product_media_product_sort_idx
  on public.product_media(product_id, kind, sort_order, created_at);
create index product_media_review_queue_idx
  on public.product_media(review_status, created_at)
  where review_status = 'pending';

create table public.merchant_content_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  reviewer_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  decision public.review_decision not null,
  feedback text,
  field_feedback jsonb not null default '{}'::jsonb,
  analysis_id uuid references public.product_ai_analyses(id) on delete restrict,
  listing_version_id uuid references public.product_listing_versions(id) on delete restrict,
  price_version_id uuid references public.product_price_versions(id) on delete restrict,
  media_id uuid references public.product_media(id) on delete restrict,
  client_request_id uuid not null default gen_random_uuid(),
  reviewed_at timestamptz not null default now(),
  unique (reviewer_id, client_request_id),
  constraint merchant_review_one_target_check check (
    num_nonnulls(analysis_id, listing_version_id, price_version_id, media_id) = 1
  ),
  constraint rejected_review_feedback_check check (
    decision <> 'rejected' or nullif(btrim(feedback), '') is not null or field_feedback <> '{}'::jsonb
  )
);

create index merchant_content_reviews_product_time_idx
  on public.merchant_content_reviews(product_id, reviewed_at desc);
create index merchant_content_reviews_reviewer_time_idx
  on public.merchant_content_reviews(reviewer_id, reviewed_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger seller_profiles_set_updated_at
before update on public.seller_profiles
for each row execute function public.set_updated_at();

create trigger products_set_updated_at
before update on public.products
for each row execute function public.set_updated_at();

create trigger product_ai_analyses_set_updated_at
before update on public.product_ai_analyses
for each row execute function public.set_updated_at();

create trigger product_listing_versions_set_updated_at
before update on public.product_listing_versions
for each row execute function public.set_updated_at();

create trigger product_price_versions_set_updated_at
before update on public.product_price_versions
for each row execute function public.set_updated_at();

create trigger product_media_set_updated_at
before update on public.product_media
for each row execute function public.set_updated_at();

create or replace function public.owns_product(target_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.products p
    where p.id = target_product_id
      and p.seller_id = (select auth.uid())
  );
$$;

create or replace function public.keep_only_latest_version_current()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_current then
    execute format(
      'update public.%I set is_current = false where product_id = $1 and is_current',
      tg_table_name
    ) using new.product_id;
  end if;
  return new;
end;
$$;

create trigger product_ai_analyses_keep_one_current
before insert on public.product_ai_analyses
for each row execute function public.keep_only_latest_version_current();

create trigger product_listing_versions_keep_one_current
before insert on public.product_listing_versions
for each row execute function public.keep_only_latest_version_current();

create trigger product_price_versions_keep_one_current
before insert on public.product_price_versions
for each row execute function public.keep_only_latest_version_current();

create or replace function public.apply_merchant_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_product_id uuid;
  next_status public.content_review_status;
begin
  next_status := case new.decision
    when 'approved' then 'approved'::public.content_review_status
    else 'rejected'::public.content_review_status
  end;

  if new.analysis_id is not null then
    select product_id into target_product_id from public.product_ai_analyses where id = new.analysis_id;
    update public.product_ai_analyses set review_status = next_status where id = new.analysis_id;
  elsif new.listing_version_id is not null then
    select product_id into target_product_id from public.product_listing_versions where id = new.listing_version_id;
    update public.product_listing_versions set review_status = next_status where id = new.listing_version_id;
  elsif new.price_version_id is not null then
    select product_id into target_product_id from public.product_price_versions where id = new.price_version_id;
    update public.product_price_versions set review_status = next_status where id = new.price_version_id;
  else
    select product_id into target_product_id from public.product_media where id = new.media_id;
    update public.product_media set review_status = next_status where id = new.media_id;
  end if;

  if target_product_id is null or target_product_id <> new.product_id then
    raise exception 'Review target does not belong to product %', new.product_id;
  end if;

  if new.decision = 'rejected' then
    update public.products
    set status = 'draft', approved_at = null
    where id = new.product_id and status <> 'published';
  end if;

  return new;
end;
$$;

create trigger merchant_content_review_apply
after insert on public.merchant_content_reviews
for each row execute function public.apply_merchant_review();

create or replace function public.enforce_product_lifecycle()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  status_changed boolean := true;
begin
  if tg_op = 'UPDATE' then
    status_changed := old.status is distinct from new.status;
  end if;

  if new.status::text = 'pending_approval'
    and status_changed then
    new.submitted_for_review_at = now();
  end if;

  if new.status = 'published'
    and status_changed then
    if not exists (
      select 1 from public.product_ai_analyses
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current AI analysis before publishing';
    end if;

    if not exists (
      select 1 from public.product_listing_versions
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current listing content before publishing';
    end if;

    if not exists (
      select 1 from public.product_price_versions
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current pricing before publishing';
    end if;

    if exists (
      select 1 from public.product_media
      where product_id = new.id
        and origin = 'ai_generated'
        and review_status <> 'approved'
    ) then
      raise exception 'Approve or remove every generated image before publishing';
    end if;

    new.approved_at = coalesce(new.approved_at, now());
    new.published_at = coalesce(new.published_at, now());
  end if;

  if new.status = 'archived'
    and status_changed then
    new.archived_at = now();
  end if;

  return new;
end;
$$;

create trigger products_enforce_lifecycle
before insert or update on public.products
for each row execute function public.enforce_product_lifecycle();

alter table public.product_ai_analyses enable row level security;
alter table public.product_listing_versions enable row level security;
alter table public.product_price_versions enable row level security;
alter table public.product_media enable row level security;
alter table public.merchant_content_reviews enable row level security;

create policy "sellers read product analyses"
on public.product_ai_analyses for select to authenticated
using (public.owns_product(product_id));

create policy "sellers create product analyses"
on public.product_ai_analyses for insert to authenticated
with check (public.owns_product(product_id) and review_status = 'pending');

create policy "sellers read listing versions"
on public.product_listing_versions for select to authenticated
using (public.owns_product(product_id));

create policy "sellers create listing versions"
on public.product_listing_versions for insert to authenticated
with check (public.owns_product(product_id) and review_status = 'pending');

create policy "approved published listings are public"
on public.product_listing_versions for select to anon, authenticated
using (
  review_status = 'approved'
  and exists (select 1 from public.products p where p.id = product_id and p.status = 'published')
);

create policy "sellers read price versions"
on public.product_price_versions for select to authenticated
using (public.owns_product(product_id));

create policy "sellers create price versions"
on public.product_price_versions for insert to authenticated
with check (public.owns_product(product_id) and review_status = 'pending');

create policy "sellers manage product media metadata"
on public.product_media for all to authenticated
using (public.owns_product(product_id))
with check (
  public.owns_product(product_id)
  and (
    (origin = 'merchant_upload' and review_status is null)
    or (origin = 'ai_generated' and review_status = 'pending')
  )
);

create policy "approved published media metadata is public"
on public.product_media for select to anon, authenticated
using (
  review_status = 'approved'
  and published_storage_path is not null
  and exists (select 1 from public.products p where p.id = product_id and p.status = 'published')
);

create policy "sellers read review history"
on public.merchant_content_reviews for select to authenticated
using (public.owns_product(product_id));

create policy "sellers create immutable reviews"
on public.merchant_content_reviews for insert to authenticated
with check (
  public.owns_product(product_id)
  and reviewer_id = (select auth.uid())
);

grant execute on function public.owns_product(uuid) to authenticated;
revoke all on public.product_ai_analyses from anon, authenticated;
revoke all on public.product_listing_versions from anon, authenticated;
revoke all on public.product_price_versions from anon, authenticated;
revoke all on public.product_media from anon, authenticated;
revoke all on public.merchant_content_reviews from anon, authenticated;
grant select, insert on public.product_ai_analyses to authenticated;
grant select, insert on public.product_listing_versions to authenticated;
grant select, insert on public.product_price_versions to authenticated;
grant select, insert, delete on public.product_media to authenticated;
grant update (sort_order, is_primary, alt_text, published_storage_path) on public.product_media to authenticated;
grant select, insert on public.merchant_content_reviews to authenticated;
grant select on public.product_listing_versions, public.product_media to anon;

-- Draft and generated media stay private. Approved assets can be copied into
-- `storefront-media` during the explicit publish operation.
update storage.buckets set public = false where id = 'product-media';

drop policy if exists "public can view product media" on storage.objects;

create policy "sellers view their private product media"
on storage.objects for select to authenticated
using (
  bucket_id = 'product-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'storefront-media',
  'storefront-media',
  true,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

create policy "public can view published storefront media"
on storage.objects for select to public
using (bucket_id = 'storefront-media');

create or replace view public.product_review_queue
with (security_invoker = true)
as
  select product_id, 'analysis'::text as target_type, id as target_id, review_status, created_at
  from public.product_ai_analyses where review_status = 'pending'
  union all
  select product_id, 'listing'::text, id, review_status, created_at
  from public.product_listing_versions where review_status = 'pending'
  union all
  select product_id, 'pricing'::text, id, review_status, created_at
  from public.product_price_versions where review_status = 'pending'
  union all
  select product_id, 'generated_image'::text, id, review_status, created_at
  from public.product_media where origin = 'ai_generated' and review_status = 'pending';

grant select on public.product_review_queue to authenticated;

comment on table public.products is 'Current product/storefront snapshot and lifecycle state.';
comment on table public.product_ai_analyses is 'Versioned structured understanding extracted by AI from photos and seller context.';
comment on table public.product_listing_versions is 'Versioned AI-generated titles, descriptions, captions, hashtags, and image prompts.';
comment on table public.product_price_versions is 'Versioned AI price recommendations and merchant overrides in INR or another ISO currency.';
comment on table public.product_media is 'Metadata for original uploads and AI-generated product assets stored in Supabase Storage.';
comment on table public.merchant_content_reviews is 'Immutable audit trail of merchant approvals and rejections for every AI output.';
