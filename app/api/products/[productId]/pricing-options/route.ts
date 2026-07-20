import { NextResponse } from "next/server";
import { z } from "zod";
import { generatePricingOptions } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().uuid() });
const requestSchema = z.object({
  positioning: z.enum(["budget", "mid", "premium"]),
  costPrice: z.number().nonnegative().optional(),
  targetMarginPercent: z.number().min(0).max(100).optional(),
  merchantContext: z.string().trim().max(2_000).optional(),
});

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  try {
    const [{ productId }, body] = await Promise.all([
      context.params.then((params) => paramsSchema.parse(params)),
      request.json().then((value) => requestSchema.parse(value)),
    ]);

    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in before generating pricing.", 401);

    const admin = createAdminClient();
    if (!admin || !process.env.OPENAI_API_KEY) return apiError("AI pricing is not configured.", 503);

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, seller_id, title, status")
      .eq("id", productId)
      .eq("seller_id", sellerId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return apiError("Product not found.", 404);

    const { data: analysis, error: analysisError } = await admin
      .from("product_ai_analyses")
      .select("id, version, status, raw_response, category, fabric, primary_color, colors, occasions, styles, target_customer, selling_points, confidence_scores")
      .eq("product_id", productId)
      .eq("is_current", true)
      .maybeSingle();
    if (analysisError) throw analysisError;
    if (!analysis || analysis.status !== "completed") {
      return apiError("Complete product analysis before generating pricing options.", 409);
    }

    const productUnderstanding = analysis.raw_response && Object.keys(analysis.raw_response).length > 0
      ? analysis.raw_response
      : {
          title: product.title,
          category: analysis.category,
          fabric: analysis.fabric,
          color: analysis.primary_color,
          colors: analysis.colors,
          occasions: analysis.occasions,
          styles: analysis.styles,
          target_customer: analysis.target_customer,
          selling_points: analysis.selling_points,
          confidence_scores: analysis.confidence_scores,
        };

    const { pricing, model } = await generatePricingOptions({
      product: productUnderstanding,
      positioning: body.positioning,
      costPrice: body.costPrice,
      targetMarginPercent: body.targetMarginPercent,
      merchantContext: body.merchantContext,
      context: { safetyIdentifier: `aava-${sellerId}` },
    });

    const { data: latestPrice } = await admin.from("product_price_versions")
      .select("version")
      .eq("product_id", productId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextVersion = (latestPrice?.version ?? 0) + 1;

    const recommended = pricing.options.find((option) => option.strategy === pricing.recommended_strategy);
    if (!recommended) throw new Error("Recommended pricing option is missing");
    const prices = pricing.options.map((option) => option.price);

    const { data: priceVersion, error: priceInsertError } = await admin.from("product_price_versions").insert({
      product_id: productId,
      analysis_id: analysis.id,
      version: nextVersion,
      source: "ai_suggestion",
      currency: "INR",
      cost_price: body.costPrice ?? null,
      suggested_min: Math.min(...prices),
      suggested_max: Math.max(...prices),
      recommended_price: recommended.price,
      rationale: pricing.positioning_rationale,
      confidence: pricing.confidence,
      market_inputs: {
        positioning: body.positioning,
        options: pricing.options,
        recommended_strategy: pricing.recommended_strategy,
        assumptions: pricing.assumptions,
        missing_inputs: pricing.missing_inputs,
        analysis_version: analysis.version,
        target_margin_percent: body.targetMarginPercent ?? null,
        merchant_context: body.merchantContext ?? null,
      },
      review_status: "pending",
      is_current: true,
    }).select("id").single();

    if (priceInsertError) {
      if (priceInsertError.code === "23505") return apiError("A newer pricing version was created. Please retry.", 409);
      throw priceInsertError;
    }

    return NextResponse.json({
      productId,
      analysisId: analysis.id,
      analysisVersion: analysis.version,
      pricingVersionId: priceVersion.id,
      pricingVersion: nextVersion,
      status: "pending",
      model,
      ...pricing,
    }, { status: 201 });
  } catch (error) {
    console.error("Aava pricing options failed", error);
    if (error instanceof z.ZodError) return apiError("Use a valid product ID and positioning: budget, mid or premium.", 400);
    return apiError("Aava could not generate pricing options.", 502);
  }
}
