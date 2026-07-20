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

- `POST /api/products/intake` — accepts authenticated multipart photo and voice-note uploads, creates a draft product, and queues background AI analysis.
- `GET /api/products/intake?jobId=...` — returns the authenticated merchant's analysis-job status.
- `POST /api/products/:productId/analysis` — downloads the merchant's stored photos, creates a new deep-understanding version, and updates the product's current AI snapshot.
- `POST /api/products/:productId/pricing-options` — combines the current approved-or-pending understanding with a `budget`, `mid`, or `premium` position and returns three saved pricing strategies.
- `POST /api/products/:productId/generate-assets` — generates catalog, lifestyle, and campaign images, checks each against the originals, and saves complete listing and Instagram copy for review.
- `POST /api/products/:productId/review` — records immutable approvals or rejections per asset and publishes the product with a SKU once every requirement is satisfied.
- `GET /api/storefront/products` — returns only published products, optionally scoped to a storefront and ranked from a natural-language customer search.
- `POST /api/ai/transcribe` — converts a recorded voice note to text with Whisper.
- `POST /api/ai/analyze` — sends up to six photos plus seller context to the Responses API and returns a strict product schema.
- `POST /api/ai/generate-image` — creates a vertical catalog image and stores it in Supabase Storage when configured.
- `POST /api/products` — saves a product for the authenticated seller through Supabase Row Level Security.

### Product intake request

Send `multipart/form-data` with 1–6 `photos`, one `voiceNote`, and optional `sellerContext`. Use an `Idempotency-Key` header when retrying the same upload. A successful request returns HTTP `202` with the draft product ID and analysis-job ID.

```bash
curl -X POST http://localhost:3000/api/products/intake \
  -H 'Idempotency-Key: product-upload-001' \
  -F 'photos=@front.jpg' \
  -F 'photos=@border-detail.jpg' \
  -F 'voiceNote=@merchant-note.webm' \
  -F 'sellerContext=Festive saree sourced for the Diwali collection'
```

The background task downloads the new private files, transcribes the voice note, runs product analysis, writes normalized analysis/listing/pricing versions, updates the product snapshot, and marks the job `completed` or `failed`.

### Deep analysis and pricing requests

Both routes require a signed-in Supabase merchant and verify that the product belongs to that merchant. Deep analysis has no request body:

```bash
curl -X POST http://localhost:3000/api/products/PRODUCT_UUID/analysis \
  -b supabase-session-cookies.txt
```

Pricing requires a positioning choice. Cost and target margin are optional but improve the recommendation:

```bash
curl -X POST http://localhost:3000/api/products/PRODUCT_UUID/pricing-options \
  -b supabase-session-cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"positioning":"mid","costPrice":1800,"targetMarginPercent":35}'
```

The response contains exactly three increasing strategies: `fast_moving`, `balanced`, and `higher_margin`. The complete result is also stored as a pending `product_price_versions` version so it can enter the merchant review flow. These options use product attributes and merchant inputs; they do not claim to be live market research.

### Complete image and content generation

Once the product has a completed, non-rejected analysis, generate the complete asset set with an optional language, tone, image quality, and fidelity threshold:

```bash
curl -X POST http://localhost:3000/api/products/PRODUCT_UUID/generate-assets \
  -b supabase-session-cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"language":"en-IN","tone":"premium and warm","quality":"hd","fidelityThreshold":0.82}'
```

The route returns signed URLs for the clean catalog, lifestyle, and campaign images. Every image includes a `passed` or `flagged` fidelity status, score, and structured comparison report. It also returns a title, short and long descriptions, highlights, three Instagram caption angles, hashtags, and image alt text. Images and copy are stored with `pending` review status.

Because `dall-e-3` accepts a written prompt rather than the original product photos, fidelity is checked after generation with the vision model. Treat flagged images as unsuitable for automatic publishing and send them through merchant review.

### Review and publish

Review the current analysis, listing, pricing, and each generated image by ID. Rejections require feedback. Send an `Idempotency-Key` when retrying the same review request:

```bash
curl -X POST http://localhost:3000/api/products/PRODUCT_UUID/review \
  -b supabase-session-cookies.txt \
  -H 'Idempotency-Key: review-product-001' \
  -H 'Content-Type: application/json' \
  -d '{
    "publishWhenReady": true,
    "decisions": [
      {"targetType":"analysis","targetId":"ANALYSIS_UUID","decision":"approved"},
      {"targetType":"listing","targetId":"LISTING_UUID","decision":"approved"},
      {"targetType":"pricing","targetId":"PRICING_UUID","decision":"approved"},
      {"targetType":"image","targetId":"IMAGE_UUID","decision":"approved"}
    ]
  }'
```

When the current analysis, listing, and pricing are approved, every generated image has been reviewed, and at least one image is approved, Aava assigns a stable SKU and publishes the product. Approved images are copied to the public `storefront-media` bucket. Rejected images remain in the audit history but are excluded from the storefront.

### Customer storefront search

The storefront route is public. Omit `storefront` to search across all sellers, or provide a seller's storefront slug:

```bash
curl 'http://localhost:3000/api/storefront/products?storefront=vanya-by-meera&q=something%20for%20a%20wedding%20under%202000&limit=12'
```

Only published products with approved current copy and pricing are candidates. GPT interprets the customer's request and ranks real product IDs; Aava then enforces the returned minimum and maximum price filters against the stored prices before responding.

All OpenAI operations are centralized in `lib/openai/aava.ts`. It exposes typed helpers for product analysis, pricing, listing copy, catalog image generation, generated-image fidelity checks, Whisper transcription, and natural-language product search. Keep this module in server code only.

`dall-e-3` is prompt-only and cannot receive the original product photo as a reference image. Aava therefore generates from the structured product description and uses `gpt-4.1` to compare the output against the originals before merchant approval. For production-grade image identity preservation, switch the image model to one that supports image editing/reference inputs.

## Product data model

The Supabase schema keeps `products` as the current storefront snapshot and stores AI work in append-only versions:

- `product_ai_analyses` for fabric, colors, occasion reasoning, style, pattern, weave, embellishments, non-sensitive target-customer guidance, selling points, confidence, and raw model output.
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
