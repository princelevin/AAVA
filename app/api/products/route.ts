import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { productAnalysisSchema } from "@/lib/ai/product";

const createProductSchema = z.object({
  analysis: productAnalysisSchema,
  originalImagePath: z.string().optional(),
  generatedImagePath: z.string().optional(),
  status: z.enum(["draft", "pending_approval"]).default("draft"),
});

export async function POST(request: Request) {
  try {
    const body = createProductSchema.parse(await request.json());
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return NextResponse.json({ error: "Sign in before saving products." }, { status: 401 });

    const { data, error } = await supabase.from("products").insert({
      seller_id: sellerId,
      title: body.analysis.title,
      category: body.analysis.category,
      fabric: body.analysis.fabric,
      color: body.analysis.color,
      work: body.analysis.work,
      occasions: body.analysis.occasions,
      description: body.analysis.description,
      short_caption: body.analysis.short_caption,
      hashtags: body.analysis.hashtags,
      price_min: body.analysis.price_suggestion.min,
      price_max: body.analysis.price_suggestion.max,
      price: body.analysis.price_suggestion.recommended,
      pricing_rationale: body.analysis.price_suggestion.rationale,
      ai_confidence: body.analysis.price_suggestion.confidence,
      original_image_path: body.originalImagePath,
      generated_image_path: body.generatedImagePath,
      ai_analysis: body.analysis,
      status: body.status,
      submitted_for_review_at: body.status === "pending_approval" ? new Date().toISOString() : null,
    }).select().single();

    if (error) throw error;
    return NextResponse.json({ product: data }, { status: 201 });
  } catch (error) {
    console.error("Aava product save failed", error);
    return NextResponse.json({ error: "Aava could not save this product." }, { status: 500 });
  }
}
