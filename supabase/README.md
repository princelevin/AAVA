# Aava Supabase data model

The schema separates the current product snapshot from versioned AI work. This lets the storefront stay fast while preserving exactly what the AI generated and what the merchant reviewed.

## Core tables

| Table | Purpose |
| --- | --- |
| `seller_profiles` | Merchant identity and storefront settings. |
| `products` | Product ownership, SKU, lifecycle status, and the currently selected storefront fields. |
| `product_media` | Metadata for every original upload and AI-generated catalog, lifestyle, or campaign image, including fidelity score, status, and report. File bytes live in Supabase Storage. |
| `product_ai_analyses` | Versioned understanding of fabric, colors, occasion reasoning, style, pattern, weave, embellishments, silhouette, care, non-sensitive target customer, selling points, confidence, and the raw model result. |
| `product_listing_versions` | Versioned AI-generated title, short and long descriptions, Instagram caption variants, hashtags, alt text, and image prompts. |
| `product_price_versions` | Versioned AI price ranges, recommendations, merchant overrides, rationale, and confidence. |
| `merchant_content_reviews` | Append-only approvals and rejections, including timestamp, reviewer, feedback, and field-level feedback. |
| `product_voice_notes` | Private merchant voice-note metadata, transcript, model, and transcription status. |
| `product_ingestion_jobs` | Durable queued/running/completed/failed state for asynchronous product analysis. |

`product_review_queue` combines every pending analysis, listing, price, and generated image into one seller-scoped view.

## Lifecycle

Products use `draft → pending_approval → published → archived`. A rejection moves an unpublished product back to `draft`. The review API publishes only when the merchant requests publication and the current analysis, copy, pricing, and image-review requirements are satisfied.

AI analyses, listing copy, pricing suggestions, and generated images each carry their own `pending`, `approved`, or `rejected` review state. New AI attempts are inserted as new versions instead of overwriting earlier work.

Rejected generated images remain in the immutable audit trail but do not block an otherwise ready product. Pending images block publication, and at least one approved generated image must be copied to `storefront-media` before the product can become public.

## Review examples

Approve listing copy:

```sql
insert into public.merchant_content_reviews (
  product_id,
  listing_version_id,
  decision
) values (
  'PRODUCT_UUID',
  'LISTING_VERSION_UUID',
  'approved'
);
```

Reject a generated image with structured feedback:

```sql
insert into public.merchant_content_reviews (
  product_id,
  media_id,
  decision,
  feedback,
  field_feedback
) values (
  'PRODUCT_UUID',
  'MEDIA_UUID',
  'rejected',
  'The border motif changed and the purple is too bright.',
  '{"border": "preserve exactly", "color": "match original photo"}'::jsonb
);
```

The insert trigger updates the target's current review status. Review rows themselves cannot be updated or deleted by merchants, so the audit history remains intact.

## Storage

- `product-media` is private and stores originals plus generated drafts under `<seller-id>/<product-id>/...`.
- `product-audio` is private and stores merchant voice notes under `<seller-id>/<product-id>/...`.
- `storefront-media` is public and should receive only approved assets during the explicit publish operation.
- Database rows store paths and searchable metadata, not image bytes.

## Apply locally

After linking the Supabase CLI to a project:

```bash
supabase db push
```

For a brand-new project, all migration files run in timestamp order.
