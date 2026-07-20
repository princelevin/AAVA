# Supabase integration

Aava uses an existing Supabase project. This repository does not create or migrate its schema.

Runtime code is intentionally limited to these existing tables:

- `products` — product lifecycle plus `truth_record` and `text_assets` JSONB payloads
- `product_images` — original, catalog, lifestyle, and campaign image metadata
- `approvals` — merchant review decisions and checklist history
- `agent_tasks` — analysis, pricing, generation, and growth-task state

Storage uses the existing `product-images`, `generated-assets`, and `audio` buckets.

Add project credentials to `.env.local` using `.env.example` as the template. Do not commit `.env.local` or Supabase service-role keys.
