import { NextResponse } from "next/server";
import { z } from "zod";
import { generatePricingOptions } from "@/lib/openai/aava";
import { AAVA_TABLES, asTruthRecord, isAuthenticationError, requireBusinessId, requireAavaAdmin, safeTaskError } from "@/lib/supabase/aava";

export const runtime = "nodejs";
const paramsSchema = z.object({ productId: z.string().uuid() });
const requestSchema = z.object({ positioning: z.enum(["budget", "mid", "premium"]), costPrice: z.number().nonnegative().optional(), targetMarginPercent: z.number().min(0).max(100).optional(), merchantContext: z.string().trim().max(2_000).optional() });
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  const supabase = requireAavaAdmin();
  let taskId: string | undefined;
  try {
    const [{ productId }, body] = await Promise.all([context.params.then((params) => paramsSchema.parse(params)), request.json().then((value) => requestSchema.parse(value))]);
    const businessId = await requireBusinessId(request);
    if (!process.env.OPENAI_API_KEY) return apiError("AI pricing is not configured.", 503);
    const { data: product, error } = await supabase.from(AAVA_TABLES.products).select("id, business_id, name, cost_price, truth_record").eq("id", productId).eq("business_id", businessId).maybeSingle();
    if (error) throw error;
    if (!product) return apiError("Product not found.", 404);
    const truth = asTruthRecord(product.truth_record);
    if (!truth.analysis || truth.analysis_status !== "completed") return apiError("Complete product analysis before generating pricing options.", 409);

    const { data: task, error: taskError } = await supabase.from(AAVA_TABLES.tasks).insert({ product_id: productId, task_type: "pricing", status: "running", result: { business_id: businessId, positioning: body.positioning } }).select("id").single();
    if (taskError) throw taskError;
    taskId = task.id;
    const startedAt = Date.now();
    await supabase.from(AAVA_TABLES.products).update({ status: "pricing", positioning: body.positioning, ...(body.costPrice !== undefined ? { cost_price: body.costPrice } : {}) }).eq("id", productId);
    const storedCost = Number(product.cost_price);
    const effectiveCost = body.costPrice ?? (storedCost > 0 ? storedCost : undefined);
    const { pricing, model } = await generatePricingOptions({ product: truth.analysis, positioning: body.positioning, costPrice: effectiveCost, targetMarginPercent: body.targetMarginPercent, merchantContext: body.merchantContext, context: { safetyIdentifier: `aava-${businessId}` } });
    const recommended = pricing.options.find((option) => option.strategy === pricing.recommended_strategy);
    if (!recommended) throw new Error("Recommended pricing option is missing");
    const prices = pricing.options.map((option) => option.price);
    const createdAt = new Date().toISOString();
    const pricingRecord = { ...pricing, id: productId, suggested_min: Math.min(...prices), suggested_max: Math.max(...prices), recommended_price: recommended.price, model, created_at: createdAt, merchant_context: body.merchantContext ?? null, target_margin_percent: body.targetMarginPercent ?? null };
    const { error: updateError } = await supabase.from(AAVA_TABLES.products).update({
      cost_price: effectiveCost ?? 0, selling_price: recommended.price, positioning: body.positioning, status: "generating", truth_record: { ...truth, pricing: pricingRecord },
    }).eq("id", productId);
    if (updateError) throw updateError;
    await supabase.from(AAVA_TABLES.tasks).update({ status: "done", duration_ms: Date.now() - startedAt, result: { business_id: businessId, pricing: pricingRecord } }).eq("id", task.id);
    return NextResponse.json({ productId, analysisId: productId, analysisVersion: 1, pricingVersionId: productId, pricingVersion: 1, status: "pending", model, ...pricing }, { status: 201 });
  } catch (error) {
    console.error("Aava pricing options failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to price this product.", 401);
    if (taskId) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: safeTaskError(error) }).eq("id", taskId);
    if (error instanceof z.ZodError) return apiError("Use a valid product ID and positioning: budget, mid or premium.", 400);
    return apiError("Aava could not generate pricing options.", 502);
  }
}
