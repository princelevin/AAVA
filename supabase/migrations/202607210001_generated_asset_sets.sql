-- Store the three generated visual treatments, fidelity results, and complete listing copy.

alter type public.media_kind add value if not exists 'lifestyle_image';
alter type public.media_kind add value if not exists 'campaign_image';

create type public.image_fidelity_status as enum ('pending', 'passed', 'flagged', 'failed');

alter table public.product_media
  add column fidelity_status public.image_fidelity_status,
  add column fidelity_score numeric(4,3) check (fidelity_score is null or fidelity_score between 0 and 1),
  add column fidelity_report jsonb not null default '{}'::jsonb;

update public.product_media
set fidelity_status = 'pending'
where origin = 'ai_generated' and fidelity_status is null;

alter table public.product_media
  add constraint generated_media_fidelity_check check (
    origin <> 'ai_generated'
    or coalesce(fidelity_status = 'pending', false)
    or (
      fidelity_status is not null
      and fidelity_score is not null
      and fidelity_report <> '{}'::jsonb
    )
  );

alter table public.product_listing_versions
  add column short_description text,
  add column instagram_captions jsonb not null default '[]'::jsonb,
  add constraint product_listing_instagram_captions_array_check
    check (jsonb_typeof(instagram_captions) = 'array');

create index product_media_flagged_fidelity_idx
  on public.product_media(product_id, created_at desc)
  where fidelity_status = 'flagged';

comment on column public.product_media.fidelity_status is 'Automated visual-match gate; flagged images require merchant attention.';
comment on column public.product_media.fidelity_report is 'Structured GPT vision comparison against the merchant-uploaded originals.';
comment on column public.product_listing_versions.instagram_captions is 'Versioned Instagram caption variants and their hashtags.';
