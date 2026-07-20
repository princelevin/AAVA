import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_TABLES, asTextAssets, asTruthRecord, isAuthenticationError, requireBusinessId, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";
const paramsSchema = z.object({ productId: z.string().uuid() });
const decisionSchema = z.object({ targetType: z.enum(["analysis", "listing", "pricing", "image"]), targetId: z.string().uuid(), decision: z.enum(["approved", "rejected"]), feedback: z.string().trim().max(2_000).optional(), fieldFeedback: z.record(z.string(), z.string().max(500)).default({}) }).superRefine((value, context) => {
  if (value.decision === "rejected" && !value.feedback && Object.keys(value.fieldFeedback).length === 0) context.addIssue({ code: "custom", message: "Rejected assets require feedback." });
});
const requestSchema = z.object({ decisions: z.array(decisionSchema).min(1).max(30), publishWhenReady: z.boolean().default(true), sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{2,39}$/).optional() });
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }
function generatedSku(category: string, productId: string) { return `AAV-${category.replace(/[^a-z0-9]/gi, "").slice(0, 3).toUpperCase().padEnd(3, "X")}-${productId.replaceAll("-", "").slice(0, 8).toUpperCase()}`; }

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  const supabase = requireAavaAdmin();
  try {
    const [{ productId }, body] = await Promise.all([context.params.then((params) => paramsSchema.parse(params)), request.json().then((value) => requestSchema.parse(value))]);
    const businessId = await requireBusinessId(request);
    const { data: product, error } = await supabase.from(AAVA_TABLES.products).select("id, business_id, sku, name, category, selling_price, status, truth_record, text_assets").eq("id", productId).eq("business_id", businessId).maybeSingle();
    if (error) throw error;
    if (!product) return apiError("Product not found.", 404);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    const { data: existing } = await supabase.from(AAVA_TABLES.approvals).select("id, merchant_decision").eq("product_id", productId).contains("checklist", { request_id: idempotencyKey }).maybeSingle();
    if (existing) return NextResponse.json({ productId, published: product.status === "published", sku: product.sku, status: product.status, decisionsProcessed: body.decisions.length, deduplicated: true });
    if (product.status === "published") return apiError("Published products cannot be reviewed through this draft workflow.", 409);
    const truth = asTruthRecord(product.truth_record);
    const textAssets = asTextAssets(product.text_assets);
    const { data: images, error: imagesError } = await supabase.from(AAVA_TABLES.images).select("id, image_type").eq("product_id", productId).neq("image_type", "original");
    if (imagesError) throw imagesError;
    const allowed = new Set([`analysis:${productId}`, `listing:${productId}`, `pricing:${productId}`, ...(images ?? []).map((image) => `image:${image.id}`)]);
    if (body.decisions.some((item) => !allowed.has(`${item.targetType}:${item.targetId}`))) return apiError("Review only this product's current AI content and generated images.", 409);

    const requiredTargets = new Set([`analysis:${productId}`, `listing:${productId}`, `pricing:${productId}`, ...(images ?? []).map((image) => `image:${image.id}`)]);
    const submittedTargets = new Set(body.decisions.map((item) => `${item.targetType}:${item.targetId}`));
    const allRequiredReviewed = requiredTargets.size > 3 && [...requiredTargets].every((target) => submittedTargets.has(target));
    const anyRejected = body.decisions.some((item) => item.decision === "rejected");
    const allApproved = allRequiredReviewed && !anyRejected;
    const merchantDecision = anyRejected ? "rejected" : allApproved ? "approved" : "pending";
    const decidedAt = new Date().toISOString();
    const { error: approvalError } = await supabase.from(AAVA_TABLES.approvals).insert({
      product_id: productId,
      merchant_decision: merchantDecision,
      decided_at: decidedAt,
      checklist: { request_id: idempotencyKey, decisions: body.decisions },
      notes: body.decisions.filter((item) => item.decision === "rejected").map((item) => `${item.targetType}: ${item.feedback ?? "Changes requested"}`).join("\n") || null,
    });
    if (approvalError) throw approvalError;

    await Promise.all(body.decisions.filter((item) => item.targetType === "image").map((item) => supabase.from(AAVA_TABLES.images).update({ rejection_reason: item.decision === "rejected" ? item.feedback ?? "Merchant requested changes" : null }).eq("id", item.targetId).eq("product_id", productId)));
    const canPublish = body.publishWhenReady && allApproved && Boolean(truth.analysis && truth.pricing && textAssets.title && product.selling_price && images?.length);
    const finalSku = body.sku ?? product.sku ?? generatedSku(product.category, productId);
    const nextStatus = canPublish ? "published" : merchantDecision === "rejected" ? "rejected" : "pending_approval";
    const { data: updated, error: updateError } = await supabase.from(AAVA_TABLES.products).update({ sku: canPublish ? finalSku : product.sku, status: nextStatus }).eq("id", productId).select("id, sku, status, updated_at").single();
    if (updateError) {
      if (updateError.code === "23505") return apiError("That SKU is already in use. Choose another SKU.", 409);
      throw updateError;
    }
    return NextResponse.json({ productId, sku: updated.sku, status: updated.status, published: updated.status === "published", publishedAt: updated.status === "published" ? updated.updated_at : null, decisionsProcessed: body.decisions.length, publishedImageCount: updated.status === "published" ? images?.length ?? 0 : 0 });
  } catch (error) {
    console.error("Aava product review failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to review this product.", 401);
    if (error instanceof z.ZodError) return apiError("Use valid asset decisions and include feedback for rejections.", 400);
    return apiError("Aava could not record the review or publish this product.", 502);
  }
}
