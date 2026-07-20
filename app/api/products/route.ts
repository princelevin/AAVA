import { NextResponse } from "next/server";
import { z } from "zod";
import { productAnalysisSchema } from "@/lib/ai/product";
import { AAVA_TABLES, isAuthenticationError, requireBusinessId, requireAavaAdmin } from "@/lib/supabase/aava";

const createProductSchema = z.object({ analysis: productAnalysisSchema, originalImagePath: z.string().url().optional(), generatedImagePath: z.string().url().optional(), status: z.enum(["draft", "pending_approval"]).default("draft") });

export async function POST(request: Request) {
  try {
    const body = createProductSchema.parse(await request.json());
    const supabase = requireAavaAdmin();
    const businessId = await requireBusinessId(request);
    const { data, error } = await supabase.from(AAVA_TABLES.products).insert({
      business_id: businessId, name: body.analysis.title, category: body.analysis.category, cost_price: 0,
      selling_price: body.analysis.price_suggestion.recommended, status: body.status, truth_record: { analysis_status: "completed", analysis: body.analysis },
      text_assets: { language: "en-IN", title: body.analysis.title, short_description: body.analysis.short_caption, long_description: body.analysis.description, highlights: body.analysis.selling_points, instagram_captions: [], image_alt_texts: { catalog: body.analysis.title, lifestyle: body.analysis.title, campaign: body.analysis.title }, short_caption: body.analysis.short_caption, hashtags: body.analysis.hashtags },
      suggested_keywords: body.analysis.hashtags.map((tag) => tag.replace(/^#/, "")),
    }).select().single();
    if (error) throw error;
    const images: Array<{ product_id: string; url: string; image_type: string; display_order: number }> = [];
    if (body.originalImagePath) images.push({ product_id: data.id, url: body.originalImagePath, image_type: "original", display_order: 0 });
    if (body.generatedImagePath) images.push({ product_id: data.id, url: body.generatedImagePath, image_type: "catalog", display_order: 0 });
    if (images.length) await supabase.from(AAVA_TABLES.images).insert(images);
    return NextResponse.json({ product: data }, { status: 201 });
  } catch (error) {
    console.error("Aava product save failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to save products." }, { status: 401 });
    return NextResponse.json({ error: error instanceof z.ZodError ? "Use valid product data." : "Aava could not save this product." }, { status: error instanceof z.ZodError ? 400 : 500 });
  }
}
