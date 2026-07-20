import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().uuid() });
const decisionSchema = z.object({
  targetType: z.enum(["analysis", "listing", "pricing", "image"]),
  targetId: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  feedback: z.string().trim().max(2_000).optional(),
  fieldFeedback: z.record(z.string(), z.string().max(500)).default({}),
}).superRefine((value, context) => {
  if (value.decision === "rejected" && !value.feedback && Object.keys(value.fieldFeedback).length === 0) {
    context.addIssue({ code: "custom", message: "Rejected assets require feedback." });
  }
});

const requestSchema = z.object({
  decisions: z.array(decisionSchema).min(1).max(30),
  publishWhenReady: z.boolean().default(true),
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{2,39}$/).optional(),
}).superRefine((value, context) => {
  const targets = value.decisions.map((decision) => `${decision.targetType}:${decision.targetId}`);
  if (new Set(targets).size !== targets.length) {
    context.addIssue({ code: "custom", message: "Each asset may be reviewed only once per request." });
  }
});

const targetColumns = {
  analysis: "analysis_id",
  listing: "listing_version_id",
  pricing: "price_version_id",
  image: "media_id",
} as const;

class DuplicateSkuError extends Error {}

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function deterministicUuid(input: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest.slice(0, 16)].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function generatedSku(category: string | null, productId: string) {
  const categoryCode = (category ?? "PRD").replace(/[^a-z0-9]/gi, "").slice(0, 3).toUpperCase().padEnd(3, "X");
  return `AAV-${categoryCode}-${productId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

function extensionForMimeType(mimeType: string | null) {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

export async function POST(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  const promotedMedia: Array<{ id: string; path: string }> = [];

  try {
    const [{ productId }, body] = await Promise.all([
      context.params.then((params) => paramsSchema.parse(params)),
      request.json().catch(() => null).then((value) => requestSchema.parse(value)),
    ]);

    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in before reviewing product assets.", 401);

    const admin = createAdminClient();
    if (!admin) return apiError("Product publishing is not configured.", 503);

    const { data: product, error: productError } = await supabase.from("products")
      .select("id, seller_id, sku, category, status")
      .eq("id", productId)
      .eq("seller_id", sellerId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return apiError("Product not found.", 404);
    if (product.status === "published") return apiError("Published products cannot be reviewed through this draft workflow.", 409);

    const [allowedAnalysisResult, allowedListingResult, allowedPricingResult, allowedMediaResult] = await Promise.all([
      admin.from("product_ai_analyses").select("id").eq("product_id", productId).eq("is_current", true).maybeSingle(),
      admin.from("product_listing_versions").select("id").eq("product_id", productId).eq("is_current", true).maybeSingle(),
      admin.from("product_price_versions").select("id").eq("product_id", productId).eq("is_current", true).maybeSingle(),
      admin.from("product_media").select("id").eq("product_id", productId).eq("origin", "ai_generated"),
    ]);
    if (allowedAnalysisResult.error) throw allowedAnalysisResult.error;
    if (allowedListingResult.error) throw allowedListingResult.error;
    if (allowedPricingResult.error) throw allowedPricingResult.error;
    if (allowedMediaResult.error) throw allowedMediaResult.error;

    const allowedTargets = new Set([
      ...(allowedAnalysisResult.data ? [`analysis:${allowedAnalysisResult.data.id}`] : []),
      ...(allowedListingResult.data ? [`listing:${allowedListingResult.data.id}`] : []),
      ...(allowedPricingResult.data ? [`pricing:${allowedPricingResult.data.id}`] : []),
      ...(allowedMediaResult.data ?? []).map((media) => `image:${media.id}`),
    ]);
    if (body.decisions.some((decision) => !allowedTargets.has(`${decision.targetType}:${decision.targetId}`))) {
      return apiError("Review only the product's current analysis, listing, pricing, and generated images.", 409);
    }

    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    const reviewRows = await Promise.all(body.decisions.map(async (decision) => ({
      product_id: productId,
      reviewer_id: sellerId,
      decision: decision.decision,
      feedback: decision.feedback ?? null,
      field_feedback: decision.fieldFeedback,
      [targetColumns[decision.targetType]]: decision.targetId,
      client_request_id: await deterministicUuid(`${sellerId}:${productId}:${idempotencyKey}:${decision.targetType}:${decision.targetId}`),
    })));

    const { error: reviewError } = await supabase.from("merchant_content_reviews").upsert(reviewRows, {
      onConflict: "reviewer_id,client_request_id",
      ignoreDuplicates: true,
    });
    if (reviewError) throw reviewError;

    const [analysisResult, listingResult, pricingResult, mediaResult] = await Promise.all([
      admin.from("product_ai_analyses")
        .select("id, status, review_status")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_listing_versions")
        .select("id, title, short_description, description, short_caption, hashtags, review_status")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_price_versions")
        .select("id, currency, suggested_min, suggested_max, recommended_price, merchant_price, rationale, review_status")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_media")
        .select("id, kind, storage_bucket, storage_path, published_storage_path, mime_type, review_status")
        .eq("product_id", productId)
        .eq("origin", "ai_generated")
        .order("sort_order", { ascending: true }),
    ]);
    if (analysisResult.error) throw analysisResult.error;
    if (listingResult.error) throw listingResult.error;
    if (pricingResult.error) throw pricingResult.error;
    if (mediaResult.error) throw mediaResult.error;

    const analysis = analysisResult.data;
    const listing = listingResult.data;
    const pricing = pricingResult.data;
    const generatedMedia = mediaResult.data ?? [];
    const approvedMedia = generatedMedia.filter((media) => media.review_status === "approved");
    const blockers: string[] = [];

    if (!analysis || analysis.status !== "completed" || analysis.review_status !== "approved") blockers.push("current_analysis_not_approved");
    if (!listing || listing.review_status !== "approved") blockers.push("current_listing_not_approved");
    if (!pricing || pricing.review_status !== "approved") blockers.push("current_pricing_not_approved");
    if (pricing && pricing.merchant_price === null && pricing.recommended_price === null) blockers.push("approved_pricing_has_no_sell_price");
    if (generatedMedia.some((media) => media.review_status === "pending")) blockers.push("generated_images_pending_review");
    if (approvedMedia.length === 0) blockers.push("no_approved_generated_image");

    if (!body.publishWhenReady || blockers.length > 0 || !listing || !pricing) {
      return NextResponse.json({
        productId,
        published: false,
        status: body.decisions.some((decision) => decision.decision === "rejected") ? "draft" : product.status,
        blockers,
        decisionsProcessed: body.decisions.length,
      });
    }

    for (const media of approvedMedia) {
      if (media.published_storage_path) continue;
      const { data: source, error: downloadError } = await admin.storage.from(media.storage_bucket).download(media.storage_path);
      if (downloadError) throw downloadError;

      const publicPath = `${sellerId}/${productId}/${media.kind}-${media.id}.${extensionForMimeType(media.mime_type)}`;
      const { error: uploadError } = await admin.storage.from("storefront-media").upload(
        publicPath,
        new Uint8Array(await source.arrayBuffer()),
        { contentType: media.mime_type ?? "image/png", cacheControl: "31536000", upsert: true },
      );
      if (uploadError) throw uploadError;

      const { error: mediaUpdateError } = await admin.from("product_media")
        .update({ published_storage_path: publicPath })
        .eq("id", media.id);
      if (mediaUpdateError) {
        await admin.storage.from("storefront-media").remove([publicPath]);
        throw mediaUpdateError;
      }
      promotedMedia.push({ id: media.id, path: publicPath });
      media.published_storage_path = publicPath;
    }

    const finalSku = body.sku ?? product.sku ?? generatedSku(product.category, productId);
    const finalPrice = pricing.merchant_price ?? pricing.recommended_price;
    if (finalPrice === null) throw new Error("Approved pricing unexpectedly has no sell price");
    const primaryImage = approvedMedia.find((media) => media.kind === "catalog_image") ?? approvedMedia[0];

    const { data: publishedProduct, error: publishError } = await supabase.from("products").update({
      sku: finalSku,
      title: listing.title,
      description: listing.description,
      short_caption: listing.short_caption,
      hashtags: listing.hashtags,
      currency: pricing.currency,
      price_min: pricing.suggested_min,
      price_max: pricing.suggested_max,
      price: finalPrice,
      pricing_rationale: pricing.rationale,
      generated_image_path: primaryImage.published_storage_path,
      status: "published",
    }).eq("id", productId).eq("seller_id", sellerId).select("id, sku, status, published_at").single();
    if (publishError) {
      if (publishError.code === "23505") throw new DuplicateSkuError("That SKU is already in use");
      throw publishError;
    }

    return NextResponse.json({
      productId,
      sku: publishedProduct.sku,
      status: publishedProduct.status,
      published: true,
      publishedAt: publishedProduct.published_at,
      decisionsProcessed: body.decisions.length,
      publishedImageCount: approvedMedia.length,
    });
  } catch (error) {
    console.error("Aava product review failed", error);
    const admin = createAdminClient();
    if (admin && promotedMedia.length > 0) {
      await Promise.all([
        admin.storage.from("storefront-media").remove(promotedMedia.map((media) => media.path)),
        ...promotedMedia.map((media) => admin.from("product_media").update({ published_storage_path: null }).eq("id", media.id)),
      ]);
    }

    if (error instanceof z.ZodError) return apiError("Use valid asset decisions and include feedback for rejections.", 400);
    if (error instanceof DuplicateSkuError) return apiError("That SKU is already in use. Choose another SKU.", 409);
    return apiError("Aava could not record the review or publish this product.", 502);
  }
}
