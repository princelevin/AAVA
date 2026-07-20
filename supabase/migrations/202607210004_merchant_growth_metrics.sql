-- Merchant-set targets and optional imported commerce performance snapshots.

create table public.merchant_growth_settings (
  seller_id uuid primary key references public.seller_profiles(id) on delete cascade,
  monthly_revenue_target numeric(12,2) not null default 75000 check (monthly_revenue_target > 0),
  target_month date not null default date_trunc('month', current_date)::date,
  ai_plan jsonb,
  ai_model text,
  analysed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.merchant_performance_snapshots (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.seller_profiles(id) on delete cascade,
  metric_date date not null,
  revenue numeric(12,2) not null default 0 check (revenue >= 0),
  orders integer not null default 0 check (orders >= 0),
  storefront_views integer not null default 0 check (storefront_views >= 0),
  enquiries integer not null default 0 check (enquiries >= 0),
  catalog_image_engagements integer not null default 0 check (catalog_image_engagements >= 0),
  lifestyle_image_engagements integer not null default 0 check (lifestyle_image_engagements >= 0),
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (seller_id, metric_date, source)
);

create index merchant_performance_seller_date_idx
  on public.merchant_performance_snapshots(seller_id, metric_date desc);

create trigger merchant_growth_settings_set_updated_at
before update on public.merchant_growth_settings
for each row execute function public.set_updated_at();

create trigger merchant_performance_snapshots_set_updated_at
before update on public.merchant_performance_snapshots
for each row execute function public.set_updated_at();

alter table public.merchant_growth_settings enable row level security;
alter table public.merchant_performance_snapshots enable row level security;

create policy "sellers manage their growth settings"
on public.merchant_growth_settings for all to authenticated
using (seller_id = (select auth.uid()))
with check (seller_id = (select auth.uid()));

create policy "sellers manage their performance snapshots"
on public.merchant_performance_snapshots for all to authenticated
using (seller_id = (select auth.uid()))
with check (seller_id = (select auth.uid()));

revoke all on public.merchant_growth_settings from anon, authenticated;
revoke all on public.merchant_performance_snapshots from anon, authenticated;
grant select, insert, update on public.merchant_growth_settings to authenticated;
grant select, insert, update, delete on public.merchant_performance_snapshots to authenticated;

comment on table public.merchant_growth_settings is 'Merchant-authored revenue targets used by the Aava growth operator.';
comment on table public.merchant_performance_snapshots is 'Daily commerce metrics imported from order and engagement channels.';
