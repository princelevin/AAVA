import { NextResponse } from "next/server";
import { z } from "zod";
import { openAIModels } from "@/lib/openai";
import { analyseProduct, type BinaryImage } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().uuid() });
const SUPPORTED_IMAGE_TYPES = new Set<BinaryImage["mimeType"]>(["image/jpeg", "image/png", "image/webp"]);

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isSupportedImageType(value: string | null): value is BinaryImage["mimeType"] {
  return value !== null && SUPPORTED_IMAGE_TYPES.has(value as BinaryImage["mimeType"]);
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  let analysisId: string | undefined;
  let previousCurrentAnalysisId: string | undefined;

  try {
    const { productId } = paramsSchema.parse(await context.params);
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in before analysing products.", 401);

    const admin = createAdminClient();
    if (!admin || !process.env.OPENAI_API_KEY) return apiError("AI analysis is not configured.", 503);

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, seller_id, status")
      .eq("id", productId)
      .eq("seller_id", sellerId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return apiError("Product not found.", 404);

    const { data: mediaRows, error: mediaError } = await supabase
      .from("product_media")
      .select("storage_bucket, storage_path, mime_type, sort_order")
      .eq("product_id", productId)
      .eq("origin", "merchant_upload")
      .eq("kind", "product_photo")
      .order("sort_order", { ascending: true })
      .limit(6);
    if (mediaError) throw mediaError;

    const usableMedia = (mediaRows ?? []).filter((media) => isSupportedImageType(media.mime_type));
    if (usableMedia.length === 0) return apiError("This product has no supported stored photos to analyse.", 409);

    const [{ data: voiceNote }, { data: latestAnalysis }] = await Promise.all([
      supabase.from("product_voice_notes")
        .select("transcript")
        .eq("product_id", productId)
        .eq("transcription_status", "completed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin.from("product_ai_analyses")
        .select("id, version, seller_context")
        .eq("product_id", productId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const { data: currentAnalysis } = await admin.from("product_ai_analyses")
      .select("id")
      .eq("product_id", productId)
      .eq("is_current", true)
      .maybeSingle();
    previousCurrentAnalysisId = currentAnalysis?.id;

    const nextVersion = (latestAnalysis?.version ?? 0) + 1;
    const { data: newAnalysis, error: analysisInsertError } = await admin
      .from("product_ai_analyses")
      .insert({
        product_id: productId,
        version: nextVersion,
        status: "processing",
        model: openAIModels.vision,
        prompt_version: "deep-product-analysis-v1",
        seller_context: latestAnalysis?.seller_context ?? null,
        review_status: "pending",
        is_current: true,
      })
      .select("id")
      .single();
    if (analysisInsertError) {
      if (analysisInsertError.code === "23505") return apiError("A newer analysis was created. Please retry.", 409);
      throw analysisInsertError;
    }
    analysisId = newAnalysis.id;

    const photos: BinaryImage[] = await Promise.all(usableMedia.map(async (media) => {
      const { data, error } = await admin.storage.from(media.storage_bucket).download(media.storage_path);
      if (error) throw error;
      return {
        bytes: new Uint8Array(await data.arrayBuffer()),
        mimeType: media.mime_type,
      };
    }));

    const { analysis, model } = await analyseProduct({
      photos,
      voiceNote: voiceNote?.transcript ?? undefined,
      merchantContext: latestAnalysis?.seller_context ?? undefined,
      context: { safetyIdentifier: `aava-${sellerId}` },
    });

    const completedAt = new Date().toISOString();
    const { error: saveError } = await admin.from("product_ai_analyses").update({
      status: "completed",
      category: analysis.category,
      subcategory: analysis.subcategory,
      fabric: analysis.fabric,
      fabric_confidence: analysis.confidence_scores.fabric,
      primary_color: analysis.color,
      colors: analysis.colors,
      color_confidence: analysis.confidence_scores.color,
      occasions: analysis.occasions,
      occasion_reasoning: analysis.occasion_reasoning,
      styles: analysis.styles,
      pattern: analysis.pattern,
      weave: analysis.weave,
      embellishments: analysis.embellishments,
      work_technique: analysis.work,
      silhouette: analysis.silhouette,
      care_instructions: analysis.care_instructions,
      selling_points: analysis.selling_points,
      target_customer: analysis.target_customer,
      product_attributes: { image_prompt: analysis.image_prompt },
      confidence_scores: analysis.confidence_scores,
      raw_response: analysis,
      source_voice_transcript: voiceNote?.transcript ?? null,
      completed_at: completedAt,
      error_message: null,
    }).eq("id", newAnalysis.id);
    if (saveError) throw saveError;

    const { error: productUpdateError } = await admin.from("products").update({
      category: analysis.category,
      fabric: analysis.fabric,
      color: analysis.color,
      work: analysis.work,
      occasions: analysis.occasions,
      ai_confidence: analysis.confidence_scores.overall,
      ai_analysis: analysis,
    }).eq("id", productId);
    if (productUpdateError) throw productUpdateError;

    return NextResponse.json({
      productId,
      analysisId: newAnalysis.id,
      version: nextVersion,
      status: "completed",
      model,
      understanding: analysis,
    });
  } catch (error) {
    console.error("Aava deep product analysis failed", { analysisId, error });

    const admin = createAdminClient();
    if (admin && analysisId) {
      await admin.from("product_ai_analyses").update({
        status: "failed",
        is_current: false,
        error_message: error instanceof Error ? error.message.slice(0, 1_000) : "Deep product analysis failed",
      }).eq("id", analysisId);
      if (previousCurrentAnalysisId) {
        await admin.from("product_ai_analyses").update({ is_current: true }).eq("id", previousCurrentAnalysisId);
      }
    }

    if (error instanceof z.ZodError) return apiError("Invalid product ID.", 400);
    return apiError("Aava could not analyse this product.", 502);
  }
}
