-- Idempotent Maanvi demo activity for the current calendar month.
-- Run after the demo user and catalog seed exist.

do $$
declare
  seed_product_id uuid;
  seed_business_id text;
begin
  select id::text into seed_business_id
  from auth.users
  where lower(email) = 'demo@maanvi.in'
  limit 1;

  if seed_business_id is null then
    raise exception 'Create demo@maanvi.in in Supabase Auth before running the Maanvi analytics seed.';
  end if;

  select id into seed_product_id
  from products
  where business_id = seed_business_id and status = 'published'
  order by (sku = 'MAANVI-NEELAM-001') desc, created_at asc
  limit 1;

  if seed_product_id is null then
    raise exception 'Run the Maanvi catalog seed before running the analytics seed.';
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
