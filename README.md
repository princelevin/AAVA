# Aava

Aava is an autonomous commerce operator for small Indian fashion sellers. Merchants upload product photos and a voice note; Aava analyses the garment, suggests pricing, generates listing imagery and copy, supports merchant approval, and publishes approved products to a searchable storefront.

## Stack

- Next.js 16, React 19, TypeScript, and Tailwind CSS 4
- OpenAI for product vision, copy, pricing, image generation, fidelity checks, transcription, and natural-language search
- English and Telugu voice capture, with Telugu transcripts preserved in Telugu script
- Supabase Postgres and Storage
- Vinext and Cloudflare Workers for Sites hosting

## Local setup

```bash
pnpm install
pnpm dev
```

The app runs at `http://localhost:3000`. Add local credentials to `.env.local`:

```env
OPENAI_API_KEY=
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

`.env.local` is ignored by Git. Keep the OpenAI and Supabase service-role keys server-only.

## Existing Supabase resources

Aava does not create or migrate the database. Runtime operations use only:

- `products` for lifecycle state, pricing, `truth_record`, and `text_assets`
- `product_images` for original and generated images
- `approvals` for merchant decisions and review checklists
- `agent_tasks` for background processing state and results

Storage uses `product-images`, `generated-assets`, and `audio`.

## Commands

```bash
pnpm dev       # local development
pnpm build     # production build
pnpm typecheck # TypeScript validation
pnpm lint      # ESLint
pnpm test      # production build and smoke tests
```

The primary workflow is `/products/new` → `/products/:productId` → `/shop`. The growth dashboard is available at `/growth`.
