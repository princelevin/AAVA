# Aava

Aava is an autonomous commerce operator for independent Indian fashion boutiques. The public homepage introduces the product; authenticated merchants get a private, tenant-scoped catalog, AI workflow, growth dashboard, and public storefront.

## Stack

- Next.js 16, React 19, TypeScript, and Tailwind CSS 4
- OpenAI for product vision, copy, pricing, image generation, fidelity checks, transcription, and natural-language search
- English and Telugu voice capture, with Telugu transcripts preserved in Telugu script
- Supabase Postgres and Storage
- Supabase Auth for email/password and Google sign-in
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
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

`.env.local` is ignored by Git. Keep the OpenAI and Supabase service-role keys server-only.

## Supabase resources

The product workflow uses the existing tables:

- `products` for lifecycle state, pricing, `truth_record`, and `text_assets`
- `product_images` for original and generated images
- `approvals` for merchant decisions and review checklists
- `agent_tasks` for background processing state and results

Commerce analytics adds:

- `product_visits` for storefront product views
- `enquiries` for WhatsApp and other customer contact intent
- `orders` for paid/completed sales and revenue

Apply these migrations in order in the Supabase SQL editor:

1. `supabase/migrations/202607210001_add_commerce_analytics.sql` adds visits, enquiries, orders, and Maanvi demo activity for the current month.
2. `supabase/migrations/202607210002_add_auth_and_tenancy.sql` adds merchant profiles, maps `business_id` to `auth.users.id`, migrates Maanvi's existing records, and replaces demo RLS with tenant-aware policies.
3. `supabase/migrations/202607210003_seed_maanvi_demo_catalog.sql` adds three idempotent published products and catalog-image records for Manvitha's Maanvi demo store.

For Google login, enable the Google provider in Supabase Auth and allow both `http://localhost:3000/auth/callback` and the deployed `/auth/callback` URL. Email/password authentication uses Supabase Auth directly.

The seeded demo login is `demo@maanvi.in` with password `demo123`. It represents Manvitha's boutique, Maanvi. Change the password before using the project beyond demos.

Storage uses `product-images`, `generated-assets`, and `audio`.

## Commands

```bash
pnpm dev       # local development
pnpm build     # production build
pnpm typecheck # TypeScript validation
pnpm lint      # ESLint
pnpm test      # production build and smoke tests
```

The public landing page is `/`. After authentication, merchants are sent to `/dashboard`; the primary workflow is `/products/new` → `/products/:productId` → `/shop?storefront=:storefrontSlug`. The growth dashboard is `/growth`.
