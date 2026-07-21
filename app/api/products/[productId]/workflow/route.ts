import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_TABLES, asRecord, asTextAssets, asTruthRecord, isAuthenticationError, requireBusinessId, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";
const paramsSchema = z.object({ productId: z.string().uuid() });
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }
type ReviewDecision = { targetType?: string; targetId?: string; decision?: string };

function taskStatus(status?: string) {
  if (status === "done") return "completed";
  if (status === "pending") return "queued";
  return status ?? "queued";
}

export async function GET(request: Request, context: { params: Promise<{ productId: string }> }) {
  try {
    const { productId } = paramsSchema.parse(await context.params);
    const businessId = await requireBusinessId(request);
    const supabase = requireAavaAdmin();
    const requestedTaskId = new URL(request.url).searchParams.get("jobId");
    let taskQuery = supabase.from(AAVA_TABLES.tasks).select("id, status, result, error, duration_ms, created_at").eq("product_id", productId).eq("task_type", "product_analysis");
    if (requestedTaskId) taskQuery = taskQuery.eq("id", requestedTaskId);
    const [productResult, imageResult, taskResult, approvalResult] = await Promise.all([
      supabase.from(AAVA_TABLES.products).select("id, business_id, name, category, sku, cost_price, selling_price, status, merchant_note, truth_record, text_assets, suggested_keywords, stock_quantity, positioning, created_at, updated_at").eq("id", productId).eq("business_id", businessId).maybeSingle(),
      supabase.from(AAVA_TABLES.images).select("id, url, image_type, fidelity_score, fidelity_result, fidelity_passed, rejection_reason, display_order").eq("product_id", productId).order("display_order", { ascending: true }),
      taskQuery.order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from(AAVA_TABLES.approvals).select("merchant_decision, checklist, decided_at").eq("product_id", productId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (productResult.error) throw productResult.error;
    if (imageResult.error) throw imageResult.error;
    if (taskResult.error) throw taskResult.error;
    if (approvalResult.error) throw approvalResult.error;
    const product = productResult.data;
    if (!product) return apiError("Product not found.", 404);
    const truth = asTruthRecord(product.truth_record);
    const analysis = truth.analysis;
    const textAssets = asTextAssets(product.text_assets);
    const generated = (imageResult.data ?? []).filter((image) => image.image_type !== "original");
    const checklist = asRecord(approvalResult.data?.checklist);
    const decisions = Array.isArray(checklist.decisions) ? checklist.decisions as ReviewDecision[] : [];
    const reviewStatus = (targetType: string, targetId: string) => decisions.find((item) => item.targetType === targetType && item.targetId === targetId)?.decision ?? "pending";
    const targetCustomer = analysis?.target_customer && typeof analysis.target_customer === "object" ? analysis.target_customer.summary : null;
    const pricing = truth.pricing;
    const generation = asRecord(truth.generation);
    const video = asRecord(generation.video);
    const task = taskResult.data;
    const taskPayload = asRecord(task?.result);

    return NextResponse.json({
      product: {
        id: product.id, title: product.name, category: product.category, fabric: analysis?.fabric ?? null, color: analysis?.color ?? null,
        work: analysis?.work ?? null, occasions: analysis?.occasions ?? [], status: product.status, sku: product.sku,
        ai_confidence: analysis?.confidence_scores.overall ?? null, costPrice: Number(product.cost_price), sellingPrice: product.selling_price === null ? null : Number(product.selling_price), positioning: product.positioning,
      },
      analysis: analysis ? {
        id: product.id, status: truth.analysis_status === "failed" ? "failed" : "completed", review_status: reviewStatus("analysis", product.id), raw_response: analysis,
        category: analysis.category, fabric: analysis.fabric, primary_color: analysis.color, colors: analysis.colors, occasions: analysis.occasions, styles: analysis.styles,
        target_customer: targetCustomer, selling_points: analysis.selling_points, confidence_scores: analysis.confidence_scores, source_voice_transcript: truth.transcript ?? null, seller_context: truth.seller_context ?? product.merchant_note,
      } : null,
      pricing: pricing ? {
        id: product.id, currency: pricing.currency, cost_price: Number(product.cost_price), suggested_min: pricing.suggested_min, suggested_max: pricing.suggested_max,
        recommended_price: pricing.recommended_price, rationale: pricing.positioning_rationale, confidence: pricing.confidence,
        market_inputs: { options: pricing.options, recommended_strategy: pricing.recommended_strategy, assumptions: pricing.assumptions, missing_inputs: pricing.missing_inputs }, review_status: reviewStatus("pricing", product.id),
      } : null,
      generation: {
        status: generation.status ?? null,
        requestedVisualStyle: generation.requested_visual_style ?? null,
        resolvedVisualStyle: generation.resolved_visual_style ?? null,
        error: generation.error ?? null,
      },
      listing: generated.length > 0 && textAssets.title ? {
        id: product.id, language: textAssets.language ?? "en-IN", title: textAssets.title, short_description: textAssets.short_description ?? null,
        description: textAssets.long_description ?? "", short_caption: textAssets.short_caption ?? null, instagram_captions: textAssets.instagram_captions ?? [],
        hashtags: textAssets.hashtags ?? product.suggested_keywords ?? [], generation_metadata: {
          highlights: textAssets.highlights ?? [], tone: textAssets.tone, model: textAssets.model,
          requested_visual_style: generation.requested_visual_style,
          resolved_visual_style: generation.resolved_visual_style,
          visual_style_reason: generation.visual_style_reason,
        }, review_status: reviewStatus("listing", product.id),
      } : null,
      originals: (imageResult.data ?? []).filter((image) => image.image_type === "original").map((image) => ({ id: image.id, origin: "merchant_upload", type: "original", imageUrl: image.url, altText: product.name, reviewStatus: null, fidelity: null })),
      generatedImages: generated.map((image) => ({
        id: image.id, origin: "ai_generated", type: image.image_type, imageUrl: image.url,
        altText: asRecord(textAssets.image_alt_texts)[image.image_type] ?? product.name, reviewStatus: reviewStatus("image", image.id),
        fidelity: { status: image.fidelity_passed ? "passed" : "flagged", flagged: !image.fidelity_passed, score: image.fidelity_score === null ? null : Number(image.fidelity_score), report: image.fidelity_result },
      })),
      reel: Object.keys(video).length ? {
        status: video.status,
        progress: video.progress ?? 0,
        videoUrl: video.video_url ?? null,
        posterUrl: video.poster_url ?? null,
        caption: video.caption ?? "",
        hashtags: video.hashtags ?? [],
        durationSeconds: video.duration_seconds ?? 8,
        size: video.size ?? "720x1280",
        model: video.model ?? null,
        error: video.error ?? null,
      } : { status: "none" },
      ingestionJob: task ? { id: task.id, status: taskStatus(task.status), attempts: 1, error_message: task.error, created_at: task.created_at, started_at: null, completed_at: task.status === "done" || task.status === "failed" ? taskPayload.completed_at ?? task.created_at : null } : null,
    });
  } catch (error) {
    console.error("Aava product workflow lookup failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to view this product.", 401);
    if (error instanceof z.ZodError) return apiError("Invalid product ID.", 400);
    return apiError("Aava could not load this product workflow.", 500);
  }
}
