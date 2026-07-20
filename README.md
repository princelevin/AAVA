# Aava

Aava is an AI-powered commerce operator for small Indian fashion sellers. A seller adds product photos and a voice note; Aava analyses the garment, drafts accurate product copy, recommends an INR selling price, creates catalog-quality imagery, and prepares the product for a storefront.

## Stack

- Next.js 16 App Router, React 19, TypeScript and Tailwind CSS 4
- OpenAI Responses API with `gpt-4.1` for text, vision, structured product analysis, fidelity checks and search ranking
- OpenAI Images API with the requested `dall-e-3` model for prompt-based catalog image generation
- OpenAI Audio Transcriptions API with the requested `whisper-1` model
- Supabase Postgres, Auth and Storage
- Vinext/Cloudflare build adapter for OpenAI Sites hosting

## Local setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy the environment template:

   ```bash
   cp .env.example .env.local
   ```

3. Add your OpenAI API key and Supabase project values to `.env.local`.

4. Link a Supabase project and apply the migration in `supabase/migrations`:

   ```bash
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

5. Start the app:

   ```bash
   pnpm dev
   ```

The app runs at `http://localhost:3000`.

## Environment variables

| Variable | Exposure | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Server only | Authenticates OpenAI API calls |
| `OPENAI_TEXT_MODEL` | Server only | Copy, pricing and search model; defaults to `gpt-4.1` |
| `OPENAI_VISION_MODEL` | Server only | Product analysis and image-checking model; defaults to `gpt-4.1` |
| `OPENAI_IMAGE_MODEL` | Server only | Catalog image model; defaults to `dall-e-3` |
| `OPENAI_TRANSCRIPTION_MODEL` | Server only | Voice transcription; defaults to `whisper-1` |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser-safe | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser-safe | Supabase publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Stores generated images; never expose publicly |

## Server routes

- `POST /api/ai/transcribe` — converts a recorded voice note to text with Whisper.
- `POST /api/ai/analyze` — sends up to six photos plus seller context to the Responses API and returns a strict product schema.
- `POST /api/ai/generate-image` — creates a vertical catalog image and stores it in Supabase Storage when configured.
- `POST /api/products` — saves a product for the authenticated seller through Supabase Row Level Security.

All OpenAI operations are centralized in `lib/openai/aava.ts`. It exposes typed helpers for product analysis, pricing, listing copy, catalog image generation, generated-image fidelity checks, Whisper transcription, and natural-language product search. Keep this module in server code only.

`dall-e-3` is prompt-only and cannot receive the original product photo as a reference image. Aava therefore generates from the structured product description and uses `gpt-4.1` to compare the output against the originals before merchant approval. For production-grade image identity preservation, switch the image model to one that supports image editing/reference inputs.

## Product data model

The Supabase schema keeps `products` as the current storefront snapshot and stores AI work in append-only versions:

- `product_ai_analyses` for fabric, colors, occasion, style, pattern, weave, embellishments, confidence, and raw model output.
- `product_listing_versions` for generated titles, descriptions, captions, hashtags, alt text, and image prompts.
- `product_price_versions` for AI price ranges, recommendations, merchant overrides, rationale, and confidence.
- `product_media` for original and generated image metadata, with bytes stored in Supabase Storage.
- `merchant_content_reviews` for immutable, timestamped approvals and rejections with seller feedback.

See `supabase/README.md` for the lifecycle, storage model, and review examples.

## Security choices

- OpenAI and Supabase service keys never enter client-side code.
- Product analysis uses a strict JSON schema and validates responses with Zod.
- Supabase tables use Row Level Security; product writes derive the seller from verified auth claims.
- Uploads are restricted by count, MIME type and size before being sent to OpenAI.
- Pricing is presented as an AI recommendation, not a guaranteed market valuation.

## Next milestones

- Add Supabase sign-up/onboarding and seller profile creation.
- Upload original photos before analysis and associate storage paths with products.
- Add approval-first Instagram and WhatsApp publishing adapters.
- Add a dynamic storefront route per seller slug.
- Add evals for garment accuracy, unsupported claims and pricing consistency.
