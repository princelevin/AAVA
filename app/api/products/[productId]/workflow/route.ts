import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().uuid() });

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  try {
    const { productId } = paramsSchema.parse(await context.params);
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in to open this product workflow.", 401);

    const admin = createAdminClient();
    if (!admin) return apiError("Product workflow storage is not configured.", 503);

    const { data: product, error: productError } = await supabase.from("products")
      .select("id, seller_id, title, category, fabric, color, work, occasions, price, price_min, price_max, status, sku, ai_confidence, created_at")
      .eq("id", productId)
      .eq("seller_id", sellerId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return apiError("Product not found.", 404);

    const requestedJobId = new URL(request.url).searchParams.get("jobId");
    let jobQuery = admin.from("product_ingestion_jobs")
      .select("id, status, attempts, error_message, created_at, started_at, completed_at")
      .eq("product_id", productId);
    if (requestedJobId) jobQuery = jobQuery.eq("id", requestedJobId);

    const [analysisResult, pricingResult, listingResult, mediaResult, jobResult] = await Promise.all([
      admin.from("product_ai_analyses")
        .select("id, status, review_status, raw_response, category, fabric, primary_color, colors, occasions, styles, target_customer, selling_points, confidence_scores, source_voice_transcript, seller_context")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_price_versions")
        .select("id, currency, cost_price, suggested_min, suggested_max, recommended_price, merchant_price, rationale, confidence, market_inputs, review_status")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_listing_versions")
        .select("id, language, title, short_description, description, short_caption, instagram_captions, hashtags, generation_metadata, review_status")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      admin.from("product_media")
        .select("id, origin, kind, storage_bucket, storage_path, alt_text, sort_order, review_status, fidelity_status, fidelity_score, fidelity_report")
        .eq("product_id", productId)
        .order("sort_order", { ascending: true }),
      jobQuery.order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (analysisResult.error) throw analysisResult.error;
    if (pricingResult.error) throw pricingResult.error;
    if (listingResult.error) throw listingResult.error;
    if (mediaResult.error) throw mediaResult.error;
    if (jobResult.error) throw jobResult.error;

    const media = await Promise.all((mediaResult.data ?? []).map(async (item) => {
      const { data, error } = await admin.storage.from(item.storage_bucket).createSignedUrl(item.storage_path, 60 * 60);
      if (error) throw error;
      return {
        id: item.id,
        origin: item.origin,
        type: item.kind.replace("_image", "").replace("product_photo", "original"),
        imageUrl: data.signedUrl,
        altText: item.alt_text,
        reviewStatus: item.review_status,
        fidelity: item.origin === "ai_generated" ? {
          status: item.fidelity_status,
          flagged: item.fidelity_status === "flagged",
          score: item.fidelity_score,
          report: item.fidelity_report,
        } : null,
      };
    }));

    return NextResponse.json({
      product,
      analysis: analysisResult.data,
      pricing: pricingResult.data,
      listing: listingResult.data,
      originals: media.filter((item) => item.origin === "merchant_upload"),
      generatedImages: media.filter((item) => item.origin === "ai_generated"),
      ingestionJob: jobResult.data,
    });
  } catch (error) {
    console.error("Aava product workflow lookup failed", error);
    if (error instanceof z.ZodError) return apiError("Invalid product ID.", 400);
    return apiError("Aava could not load this product workflow.", 500);
  }
}
