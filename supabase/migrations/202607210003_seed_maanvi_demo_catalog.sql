-- Three presentation-ready products for Manvitha's Maanvi demo account.
-- Safe to run more than once. The shared catalog image is uploaded separately
-- to generated-assets/demo/maanvi-catalog-triptych.png by the project setup.

do $$
declare
  demo_business_id text;
  demo_image_base text := 'https://tajsykzjvlhnzmgkcizo.supabase.co/storage/v1/object/public/generated-assets/demo/maanvi-catalog-triptych.png';
begin
  select id::text into demo_business_id
  from auth.users
  where lower(email) = 'demo@maanvi.in'
  limit 1;

  if demo_business_id is null then
    raise exception 'Create demo@maanvi.in in Supabase Auth before running the Maanvi catalog seed.';
  end if;

  insert into products (
    id, business_id, name, category, sku, cost_price, selling_price, status,
    merchant_note, truth_record, text_assets, suggested_keywords,
    stock_quantity, positioning
  ) values
  (
    '00000000-0000-0000-0000-000000000001', demo_business_id,
    'Neelam Handloom Saree', 'saree', 'MAANVI-NEELAM-001', 1550, 2490, 'published',
    'Maanvi demo catalog product.',
    jsonb_build_object('analysis_status','completed','analysis',jsonb_build_object(
      'fabric','Cotton-silk','color','Deep indigo','colors',jsonb_build_array('Indigo','Antique gold'),
      'work','Woven gold border','occasions',jsonb_build_array('Festive gatherings','Wedding guest'),
      'styles',jsonb_build_array('Elegant','Handloom-inspired'),
      'description','A deep indigo saree with a restrained woven gold border and an elegant, timeless drape.'
    )),
    jsonb_build_object('title','Neelam Handloom Saree','short_description','Deep indigo cotton-silk with a woven gold border.','long_description','A refined deep indigo saree designed for festive gatherings and elegant occasion dressing. The restrained gold border keeps the look timeless and easy to style.','hashtags',jsonb_build_array('#Maanvi','#IndigoSaree','#IndianWear')),
    array['indigo saree','cotton silk','gold border','festive saree'], 4, 'mid'
  ),
  (
    '00000000-0000-0000-0000-000000000002', demo_business_id,
    'Meher Block Print Set', 'kurta_set', 'MAANVI-MEHER-002', 1080, 1890, 'published',
    'Maanvi demo catalog product.',
    jsonb_build_object('analysis_status','completed','analysis',jsonb_build_object(
      'fabric','Cotton','color','Burnt orange','colors',jsonb_build_array('Burnt orange','Warm beige'),
      'work','Block-inspired all-over print','occasions',jsonb_build_array('Everyday wear','Casual gatherings'),
      'styles',jsonb_build_array('Modern','Easy festive'),
      'description','A fresh burnt-orange kurta set with coordinated trousers and dupatta for polished everyday dressing.'
    )),
    jsonb_build_object('title','Meher Block Print Set','short_description','A breathable burnt-orange cotton set with coordinated dupatta.','long_description','An easy three-piece look in warm burnt orange, finished with a delicate block-inspired print and coordinated borders. Made for comfortable everyday polish and intimate festive occasions.','hashtags',jsonb_build_array('#Maanvi','#KurtaSet','#EverydayIndianWear')),
    array['orange kurta set','cotton set','block print','everyday wear'], 6, 'mid'
  ),
  (
    '00000000-0000-0000-0000-000000000003', demo_business_id,
    'Gul Festive Lehenga', 'lehenga', 'MAANVI-GUL-003', 3900, 5800, 'published',
    'Maanvi demo catalog product.',
    jsonb_build_object('analysis_status','completed','analysis',jsonb_build_object(
      'fabric','Organza-blend','color','Dusty rose','colors',jsonb_build_array('Dusty rose','Antique gold'),
      'work','All-over gold embroidery','occasions',jsonb_build_array('Wedding','Sangeet','Festive celebration'),
      'styles',jsonb_build_array('Festive','Elegant'),
      'description','A dusty-rose lehenga with delicate gold embroidery, coordinated blouse and sheer dupatta.'
    )),
    jsonb_build_object('title','Gul Festive Lehenga','short_description','Dusty rose occasionwear with delicate gold embroidery.','long_description','A graceful dusty-rose lehenga set with all-over gold embroidery, a coordinated blouse and a light sheer dupatta. The soft colour and detailed border make it a memorable wedding-season piece.','hashtags',jsonb_build_array('#Maanvi','#FestiveLehenga','#WeddingWear')),
    array['pink lehenga','wedding lehenga','gold embroidery','festive wear'], 2, 'premium'
  )
  on conflict (id) do update set
    business_id = excluded.business_id,
    name = excluded.name,
    category = excluded.category,
    sku = excluded.sku,
    cost_price = excluded.cost_price,
    selling_price = excluded.selling_price,
    status = excluded.status,
    merchant_note = excluded.merchant_note,
    truth_record = excluded.truth_record,
    text_assets = excluded.text_assets,
    suggested_keywords = excluded.suggested_keywords,
    stock_quantity = excluded.stock_quantity,
    positioning = excluded.positioning;

  insert into product_images (
    id, product_id, url, image_type, fidelity_score, fidelity_result,
    fidelity_passed, rejection_reason, display_order
  ) values
    ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',demo_image_base || '#left','catalog',1,jsonb_build_object('source','maanvi_demo_seed'),true,null,0),
    ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002',demo_image_base || '#center','catalog',1,jsonb_build_object('source','maanvi_demo_seed'),true,null,0),
    ('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000003',demo_image_base || '#right','catalog',1,jsonb_build_object('source','maanvi_demo_seed'),true,null,0)
  on conflict (id) do update set
    product_id = excluded.product_id,
    url = excluded.url,
    image_type = excluded.image_type,
    fidelity_score = excluded.fidelity_score,
    fidelity_result = excluded.fidelity_result,
    fidelity_passed = excluded.fidelity_passed,
    rejection_reason = excluded.rejection_reason,
    display_order = excluded.display_order;
end $$;
