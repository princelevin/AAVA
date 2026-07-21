import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${pathname}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the public Aava marketing homepage", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>Aava — Your autonomous commerce saathi<\/title>/i);
  assert.match(html, /Your eye for fashion/i);
  assert.match(html, /Get started/i);
  assert.match(html, /class="marketing-home"/i);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/i);
});

test("provides one persistent light and dark theme across every app surface", async () => {
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const toggle = await readFile(new URL("../components/theme-toggle.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(layout, /<ThemeToggle \/>/);
  assert.match(layout, /localStorage\.getItem\("aava-theme"\)/);
  assert.match(layout, /var theme = "light"/);
  assert.match(layout, /data-theme="light"/);
  assert.match(layout, /themeColor: "#f7f2e8"/);
  assert.match(toggle, /document\.documentElement\.dataset\.theme = theme/);
  assert.match(toggle, /useSyncExternalStore/);
  assert.match(toggle, /getServerThemeSnapshot/);
  assert.match(toggle, /getServerThemeSnapshot\(\): Theme \{\s*return "light";/);
  assert.doesNotMatch(toggle, /useState<Theme>/);
  assert.match(toggle, /localStorage\.setItem\(storageKey, nextTheme\)/);
  assert.match(toggle, /aria-label=\{`Switch to \$\{nextTheme\} theme`\}/);
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.match(css, /\.marketing-home, \.auth-shell, \.capture-shell, \.workflow-shell, \.ai-workflow-shell, \.customer-shop, \.growth-app/);
  assert.match(css, /\.dashboard-shell/);
  assert.match(css, /bottom: calc\(76px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\[data-theme="light"\] \.auth-card input \{/);
  assert.match(css, /background: #f8f3ea/);
  assert.match(css, /\.auth-card input:-webkit-autofill/);
});

test("uses real Supabase catalog and commerce analytics records", async () => {
  const files = [
    "../app/api/dashboard/route.ts",
    "../app/api/growth/route.ts",
    "../app/api/storefront/products/[productId]/visit/route.ts",
    "../app/api/storefront/products/[productId]/enquiry/route.ts",
    "../app/api/products/[productId]/orders/route.ts",
    "../supabase/migrations/202607210001_add_commerce_analytics.sql",
    "../supabase/migrations/202607210004_seed_maanvi_demo_analytics.sql",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /product_visits/);
  assert.match(source, /enquiries/);
  assert.match(source, /orders/);
  assert.match(source, /generate_series\(1, 300\)/);
  assert.match(source, /generate_series\(1, 18\)/);
  assert.doesNotMatch(source, /Neelam Handloom Saree|Gul Festive Lehenga|Store visits<\/p><strong>1,284/);
});

test("keeps Supabase operations scoped to the supplied schema", async () => {
  const files = [
    "../lib/supabase/aava.ts",
    "../proxy.ts",
    "../lib/products/analyse-product-job.ts",
    "../app/api/products/intake/route.ts",
    "../app/api/products/[productId]/workflow/route.ts",
    "../app/api/products/[productId]/review/route.ts",
    "../app/api/storefront/products/route.ts",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /products/);
  assert.match(source, /product_images/);
  assert.match(source, /approvals/);
  assert.match(source, /agent_tasks/);
  assert.match(source, /product-images/);
  assert.match(source, /generated-assets/);
  assert.match(source, /audio/);
  assert.doesNotMatch(source, /product_media|product_ai_analyses|product_listing_versions|product_price_versions|product_ingestion_jobs|merchant_content_reviews|product-media|product-audio|storefront-media/);
});

test("passes dashboard product IDs into the merchant workflow reliably", async () => {
  const dashboard = await readFile(new URL("../components/merchant-dashboard.tsx", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../app/(merchant)/products/[productId]/page.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /href=\{`\/products\/\$\{product\.id\}`\}/);
  assert.match(workflow, /usePathname/);
  assert.ok(workflow.includes("pathname.match(/^\\/products\\/([^/?#]+)/)"));
  assert.match(workflow, /if \(!productId\) throw new Error\("This product link is missing a valid product ID\."\)/);
  assert.match(workflow, /result\.product\.status === "published"/);
});

test("handles empty API responses without exposing a JSON parser error", async () => {
  const source = await readFile(new URL("../app/(merchant)/products/new/page.tsx", import.meta.url), "utf8");
  assert.match(source, /readApiResponse/);
  assert.match(source, /empty server response/);
  assert.match(source, /response\.status === 413/);
  assert.doesNotMatch(source, /response\.json\(\)/);
});

test("uploads product photos directly to Supabase instead of the hosted request body", async () => {
  const capture = await readFile(new URL("../app/(merchant)/products/new/page.tsx", import.meta.url), "utf8");
  const intake = await readFile(new URL("../app/api/products/intake/route.ts", import.meta.url), "utf8");
  const uploadTickets = await readFile(new URL("../app/api/products/intake/uploads/route.ts", import.meta.url), "utf8");
  const optimizer = await readFile(new URL("../lib/client/product-photo-upload.ts", import.meta.url), "utf8");
  assert.match(capture, /optimizeProductPhotos/);
  assert.match(capture, /uploadToSignedUrl/);
  assert.match(capture, /uploadedPhotos/);
  assert.match(capture, /"Content-Type": "application\/json"/);
  assert.doesNotMatch(capture, /formData\.append\("photos"/);
  assert.match(uploadTickets, /createSignedUploadUrl/);
  assert.match(uploadTickets, /\$\{businessId\}\/intake\/\$\{idempotencyKey\}/);
  assert.match(intake, /stagedPhotos/);
  assert.match(intake, /\.move\(stagedPhoto\.path, path\)/);
  assert.match(optimizer, /DEFAULT_MAX_EDGE = 2_048/);
  assert.match(optimizer, /STORAGE_TARGET_BYTES = 2_000_000/);
  assert.match(optimizer, /targetBytes/);
  assert.match(optimizer, /image\/jpeg/);
});

test("retries interrupted product uploads without risking duplicate products", async () => {
  const capture = await readFile(new URL("../app/(merchant)/products/new/page.tsx", import.meta.url), "utf8");
  assert.match(capture, /submitProductIntake/);
  assert.match(capture, /attempt < 2/);
  assert.match(capture, /Idempotency-Key/);
  assert.match(capture, /Your connection changed while Aava was uploading/);
  assert.doesNotMatch(capture, /setError\(submitError instanceof Error \? submitError\.message : "Failed to fetch"/);
});

test("keeps Telugu voice notes in the transcription pipeline", async () => {
  const files = [
    "../lib/language.ts",
    "../lib/openai/aava.ts",
    "../app/api/ai/transcribe/route.ts",
    "../app/api/products/intake/route.ts",
    "../app/(merchant)/products/new/page.tsx",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /speechRecognitionCode: "te-IN"/);
  assert.match(source, /formData\.append\("language", voiceLanguage\)/);
  assert.match(source, /audio\.transcriptions\.create/);
  assert.match(source, /language,/);
  assert.match(source, /తెలుగు/);
  assert.doesNotMatch(source, /audio\.translations\.create/);
});

test("does not transcribe a merchant-reviewed transcript twice", async () => {
  const job = await readFile(new URL("../lib/products/analyse-product-job.ts", import.meta.url), "utf8");
  assert.match(job, /const sellerContext = job\.sellerContext\?\.trim\(\) \|\| undefined/);
  assert.match(job, /if \(job\.voiceFile && !sellerContext\)/);
  assert.match(job, /transcription_source: sellerContext \? "merchant_edited" : job\.voiceFile \? "audio_fallback" : "none"/);
  assert.match(job, /const effectiveTranscript = sellerContext \?\? transcript/);
});

test("discards voice audio after transcription and submits only the editable transcript", async () => {
  const capture = await readFile(new URL("../app/(merchant)/products/new/page.tsx", import.meta.url), "utf8");
  assert.match(capture, /setVoiceCaptured\(true\)/);
  assert.match(capture, /voiceNote: null/);
  assert.match(capture, /Recording discarded/);
  assert.doesNotMatch(capture, /formData\.append\("voiceNote"/);
  assert.doesNotMatch(capture, /<audio controls/);
  assert.doesNotMatch(capture, /voiceUrl/);
});

test("accepts browser recorder MIME types that include codec parameters", async () => {
  const files = [
    "../lib/audio.ts",
    "../app/api/ai/transcribe/route.ts",
    "../app/api/products/intake/route.ts",
    "../app/(merchant)/products/new/page.tsx",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /split\(";", 1\)/);
  assert.match(source, /normalizeAudioMimeType\(audio\.type\)/);
  assert.match(source, /normalizeAudioMimeType\(voiceFileInput\.type\)/);
  assert.match(source, /audio\/webm;codecs=opus/);
});

test("uses the Maanvi house ratio for product cards and removes placeholder dashboard controls", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  const dashboard = await readFile(new URL("../components/merchant-dashboard.tsx", import.meta.url), "utf8");
  assert.match(css, /Maanvi house catalog uses one tall 1:2 frame/);
  assert.match(css, /\.dashboard-product-media,\s*\.customer-product-image \{[\s\S]*?aspect-ratio: 1 \/ 2;/);
  assert.match(css, /\.dashboard-product-media > \.pending-card-image \{ object-fit: contain;/);
  assert.match(css, /\.dashboard-product-skeleton > span \{ aspect-ratio: 1 \/ 2;/);
  assert.match(css, /\.customer-product-card:hover \.customer-product-image > img \{ transform: none; \}/);
  assert.doesNotMatch(css, /\.customer-product-card:hover \.customer-product-image img/);
  assert.match(css, /@media \(hover:hover\) and \(pointer:fine\)/);
  assert.match(css, /transition:transform \.34s cubic-bezier\(\.22,1,\.36,1\)/);
  assert.match(css, /\.customer-product-card:hover\{transform:translateY\(-8px\);box-shadow:/);
  assert.match(css, /\.customer-product-card:focus-visible/);
  assert.match(css, /\.catalog-image \{ position: relative; aspect-ratio: 1 \/ 2; overflow: hidden;/);
  assert.match(css, /\.catalog-sprite \{ position: absolute; top: -2%; width: auto; max-width: none; height: 104%; \}/);
  assert.match(css, /\.hero-photo img \{ position: relative; width: 100%; height: auto;/);
  assert.doesNotMatch(dashboard, /Aava is learning|View your plan|className="language"|className="notification"|Open account menu|More options for|<button>•••<\/button>/);
});

test("keeps published storefront products visible while their catalog image is being prepared", async () => {
  const source = await readFile(new URL("../app/api/storefront/products/route.ts", import.meta.url), "utf8");
  assert.match(source, /const generatedImages = availableImages\.filter/);
  assert.match(source, /generatedImages\.length \? generatedImages : originalImage \? \[originalImage\] : \[\]/);
  assert.doesNotMatch(source, /if \(!productImages\.length\) return \[\]/);
});

test("makes storefront search actionable and returns authenticated merchants to their dashboard", async () => {
  const shop = await readFile(new URL("../app/shop/page.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(shop, /function focusStorefrontSearch\(\)/);
  assert.match(shop, /input\.scrollIntoView\(\{ behavior: "smooth", block: "center" \}\)/);
  assert.match(shop, /input\.focus\(\{ preventScroll: true \}\)/);
  assert.match(shop, /supabase\.auth\.getUser\(\)/);
  assert.match(shop, /isMerchant && <Link className="merchant-dashboard-return" href="\/dashboard">/);
  assert.match(shop, /aria-controls="shop-search"/);
  assert.match(css, /\.merchant-dashboard-return/);
});

test("seeds the Maanvi demo catalog and falls back when a stored image disappears", async () => {
  const media = await readFile(new URL("../components/product-media.tsx", import.meta.url), "utf8");
  const seed = await readFile(new URL("../supabase/migrations/202607210003_seed_maanvi_demo_catalog.sql", import.meta.url), "utf8");
  const intake = await readFile(new URL("../app/api/products/intake/route.ts", import.meta.url), "utf8");
  assert.match(media, /onError=\{\(\) => setFailedSource\(src\)\}/);
  assert.match(media, /aava-demo-product-media/);
  assert.match(seed, /Neelam Handloom Saree/);
  assert.match(seed, /Meher Block Print Set/);
  assert.match(seed, /Gul Festive Lehenga/);
  assert.match(seed, /on conflict \(id\) do update/);
  assert.match(intake, /supabase\.storage\.from\(AAVA_BUCKETS\.originals\)\.upload/);
  assert.match(intake, /`\$\{businessId\}\/\$\{product\.id\}\/original\//);
});

test("creates professional listing images from the merchant's real product photos", async () => {
  const files = [
    "../lib/openai.ts",
    "../lib/openai/aava.ts",
    "../app/api/products/[productId]/generate-assets/route.ts",
    "../app/(merchant)/products/[productId]/page.tsx",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /gpt-image-2/);
  assert.match(source, /images\.edit/);
  assert.doesNotMatch(source, /input_fidelity/);
  assert.match(source, /originalPhotos/);
  assert.match(source, /visualStyle: z\.enum\(\["auto", \.\.\.visualStyles\]\)/);
  assert.match(source, /"vintage", "modern", "elegant", "minimal", "festive", "editorial"/);
  assert.match(source, /requested_visual_style/);
  assert.match(source, /normalizeDirectionText/);
  assert.match(source, /requested_visual_style: body\.visualStyle/);
  assert.match(source, /status: "pricing"/);
  assert.match(source, /requestedVisualStyle/);
  assert.match(source, /setPositioning\(result\.product\.positioning\)/);
  assert.match(source, /setCostPrice\(String\(result\.product\.costPrice\)\)/);
  assert.match(source, /generationAttempts = 2/);
  assert.match(source, /fidelityThreshold: 0\.92/);
  assert.match(source, /border band sequence, pallu geometry, motif spacing, zari pattern/);
  assert.match(source, /This must not look like a filtered, sharpened or background-blurred phone photo/);
  assert.match(source, /styleReference/);
  assert.match(source, /demo\/maanvi-catalog-triptych\.png/);
  assert.match(source, /Aava house-studio reference/);
  assert.match(source, /headless beige canvas dress-form mannequin/);
  assert.match(source, /warm textured beige plaster wall/);
  assert.match(source, /Do not show a person, face, limbs, skin, hanger, clothing rack or flat-lay/);
  assert.match(source, /Review all \{generatedImages\.length\} image tabs separately/);
  assert.match(source, /remainingImageCount/);
  assert.match(source, /aria-label=\{`\$\{titleCase\(image\.type\)\} image, \$\{decision \?\? "pending"\}`\}/);
});

test("renders editable controls in the light theme instead of retaining dark fields", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /Native controls must inherit the active light palette/);
  assert.match(css, /\[data-theme="light"\] :is\([\s\S]*?textarea,[\s\S]*?select[\s\S]*?background-color: #fffdf8 !important;/);
  assert.match(css, /-webkit-text-fill-color: #211d30/);
  assert.match(css, /select option \{ background: #fffdf8; color: #211d30; \}/);
  assert.match(css, /Composite, semantic, and native states need the same complete theme treatment/);
  assert.match(css, /\.target-modal label>div, \.cost-row label>div, \.delivery-toggle>div/);
  assert.match(css, /\.delivery-toggle button\.selected/);
  assert.match(css, /\.reject-feedback \{[\s\S]*?background-color: #fff8f7 !important;/);
  assert.match(css, /:is\(input, textarea, select\):disabled/);
  assert.match(css, /\.weekly-focus-card input\[type="checkbox"\]/);
});

test("prepares an approval-gated vertical product Reel for merchant-controlled sharing", async () => {
  const files = [
    "../lib/openai.ts",
    "../lib/openai/aava.ts",
    "../app/api/products/[productId]/video/route.ts",
    "../app/api/products/[productId]/workflow/route.ts",
    "../app/(merchant)/products/[productId]/page.tsx",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /OPENAI_VIDEO_MODEL/);
  assert.match(source, /videos\.create/);
  assert.match(source, /videos\.retrieve/);
  assert.match(source, /videos\.downloadContent/);
  assert.match(source, /size: "720x1280"/);
  assert.match(source, /seconds: "8"/);
  assert.match(source, /const VIDEO_FRAME_WIDTH = 720/);
  assert.match(source, /const VIDEO_FRAME_HEIGHT = 1280/);
  assert.match(source, /Math\.min\(VIDEO_FRAME_WIDTH \/ source\.width, VIDEO_FRAME_HEIGHT \/ source\.height\)/);
  assert.match(source, /jpeg\.encode\(\{ data: output, width: VIDEO_FRAME_WIDTH, height: VIDEO_FRAME_HEIGHT \}, 92\)/);
  assert.match(source, /merchant_decision !== "approved"/);
  assert.match(source, /soft solo felt-piano instrumental/);
  assert.match(source, /Absolutely no visible text of any kind/);
  assert.match(source, /broad, even pleats arranged on a soft warm-ivory textile surface/);
  assert.match(source, /one continuous, very slow diagonal camera glide/);
  assert.match(source, /one natural hand may enter briefly from the frame edge/);
  assert.match(source, /The merchant's product is the absolute source of truth and wins over every style instruction/);
  assert.match(source, /simple, intimate and tactile rather than cinematic or busy/);
  assert.match(source, /warm natural light/);
  assert.match(source, /Regenerate premium reveal/);
  assert.match(source, /approved-catalog-source/);
  assert.match(source, /merchant-original-source/);
  assert.match(source, /truth\.analysis\.category === "saree"/);
  assert.match(source, /videoSource\.image_type === "original" \? AAVA_BUCKETS\.originals : AAVA_BUCKETS\.generated/);
  assert.match(source, /regenerate: z\.boolean\(\)\.default\(false\)/);
  assert.doesNotMatch(source, /tanpura-like ambient bed/);
  assert.doesNotMatch(source, /deep navy\/plum studio atmosphere/);
  assert.match(source, /navigator\.share/);
  assert.match(source, /SHARE TO WHATSAPP/);
  assert.match(source, /SHARE TO INSTAGRAM/);
  assert.match(source, /Aava never posts automatically/);
});

test("uses Supabase Auth sessions as the tenant boundary", async () => {
  const files = [
    "../components/auth-form.tsx",
    "../lib/auth.ts",
    "../lib/supabase/aava.ts",
    "../app/(merchant)/layout.tsx",
    "../supabase/migrations/202607210002_add_auth_and_tenancy.sql",
  ];
  const source = (await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.match(source, /signInWithPassword/);
  assert.match(source, /signUp/);
  assert.match(source, /provider: "google"/);
  assert.match(source, /business_id = auth\.uid\(\)::text/);
  assert.match(source, /requireAuthenticatedUser/);
  assert.match(source, /supabase\.auth\.getUser/);
  assert.doesNotMatch(source, /x-aava-business-id/);
});

test("lets a signed-in merchant delete only their own product and stored media", async () => {
  const route = await readFile(new URL("../app/api/products/[productId]/route.ts", import.meta.url), "utf8");
  const dashboard = await readFile(new URL("../components/merchant-dashboard.tsx", import.meta.url), "utf8");
  assert.match(route, /export async function DELETE/);
  assert.match(route, /requireBusinessId\(request\)/);
  assert.match(route, /\.eq\("business_id", businessId\)/);
  assert.match(route, /AAVA_BUCKETS\.originals/);
  assert.match(route, /AAVA_BUCKETS\.generated/);
  assert.match(route, /AAVA_BUCKETS\.audio/);
  assert.match(route, /\.from\(AAVA_TABLES\.products\)[\s\S]*?\.delete\(\)/);
  assert.match(dashboard, /method: "DELETE"/);
  assert.match(dashboard, /window\.confirm/);
  assert.match(dashboard, /dashboard-product-delete/);
});
