import { NextResponse } from "next/server";
import { z } from "zod";
import { analyseProduct, type BinaryImage } from "@/lib/openai/aava";
import { AAVA_BUCKETS, AAVA_TABLES, asTruthRecord, isAuthenticationError, requireBusinessId, mimeTypeFromPath, requireAavaAdmin, safeTaskError, storagePathFromPublicUrl } from "@/lib/supabase/aava";

export const runtime = "nodejs";
const paramsSchema = z.object({ productId: z.string().uuid() });

function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  const supabase = requireAavaAdmin();
  let taskId: string | undefined;
  try {
    const { productId } = paramsSchema.parse(await context.params);
    const businessId = await requireBusinessId(request);
    if (!process.env.OPENAI_API_KEY) return apiError("AI analysis is not configured.", 503);
    const [{ data: product, error: productError }, { data: images, error: imagesError }] = await Promise.all([
      supabase.from(AAVA_TABLES.products).select("id, business_id, merchant_note, truth_record").eq("id", productId).eq("business_id", businessId).maybeSingle(),
      supabase.from(AAVA_TABLES.images).select("url, display_order").eq("product_id", productId).eq("image_type", "original").order("display_order", { ascending: true }).limit(6),
    ]);
    if (productError) throw productError;
    if (imagesError) throw imagesError;
    if (!product) return apiError("Product not found.", 404);
    if (!images?.length) return apiError("This product has no stored photos to analyse.", 409);

    const { data: task, error: taskError } = await supabase.from(AAVA_TABLES.tasks).insert({ product_id: productId, task_type: "deep_analysis", status: "running", result: { business_id: businessId } }).select("id").single();
    if (taskError) throw taskError;
    taskId = task.id;
    await supabase.from(AAVA_TABLES.products).update({ status: "analyzing" }).eq("id", productId);
    const startedAt = Date.now();

    const photos: BinaryImage[] = await Promise.all(images.map(async (image) => {
      const path = storagePathFromPublicUrl(image.url, AAVA_BUCKETS.originals);
      const { data, error } = await supabase.storage.from(AAVA_BUCKETS.originals).download(path);
      if (error) throw error;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: mimeTypeFromPath(path) };
    }));
    const truth = asTruthRecord(product.truth_record);
    const { analysis, model } = await analyseProduct({
      photos,
      voiceNote: truth.transcript || product.merchant_note || undefined,
      transcriptionLanguage: truth.source_language ?? "en",
      merchantContext: truth.seller_context || product.merchant_note || undefined,
      context: { safetyIdentifier: `aava-${businessId}` },
    });
    const completedAt = new Date().toISOString();
    const { error: updateError } = await supabase.from(AAVA_TABLES.products).update({
      name: analysis.title,
      category: analysis.category,
      selling_price: analysis.price_suggestion.recommended,
      status: "clarifying",
      truth_record: { ...truth, analysis_status: "completed", analysis, analysis_model: model, analysis_completed_at: completedAt, error: null },
      suggested_keywords: analysis.hashtags.map((tag) => tag.replace(/^#/, "")),
    }).eq("id", productId);
    if (updateError) throw updateError;
    await supabase.from(AAVA_TABLES.tasks).update({ status: "done", duration_ms: Date.now() - startedAt, result: { business_id: businessId, analysis, model, completed_at: completedAt } }).eq("id", task.id);
    return NextResponse.json({ productId, analysisId: productId, version: 1, status: "completed", model, understanding: analysis });
  } catch (error) {
    console.error("Aava deep product analysis failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to analyse this product.", 401);
    if (taskId) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: safeTaskError(error) }).eq("id", taskId);
    if (error instanceof z.ZodError) return apiError("Invalid product ID.", 400);
    return apiError("Aava could not analyse this product.", 502);
  }
}
