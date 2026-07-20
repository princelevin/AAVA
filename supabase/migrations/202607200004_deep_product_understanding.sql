-- Richer AI understanding for merchandising and audience positioning.

alter table public.product_ai_analyses
  add column occasion_reasoning jsonb not null default '[]'::jsonb,
  add column selling_points text[] not null default '{}',
  add column target_customer jsonb not null default '{}'::jsonb;

comment on column public.product_ai_analyses.occasion_reasoning is 'Evidence-grounded explanation for each suggested wearing occasion.';
comment on column public.product_ai_analyses.selling_points is 'Product-specific merchandising strengths supported by the analysis.';
comment on column public.product_ai_analyses.target_customer is 'Non-sensitive shopping needs, life stages, style preferences and wearing contexts.';
