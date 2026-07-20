import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_TABLES, businessIdFromRequest, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
const bodySchema = z.object({
  sessionId: z.string().trim().min(1).max(160).optional(),
  source: z.enum(["storefront", "search", "instagram", "whatsapp", "direct"]).default("storefront"),
  imageType: z.enum(["original", "catalog", "lifestyle", "campaign"]).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  try {
    const [{ productId }, body] = await Promise.all([context.params.then((params) => paramsSchema.parse(params)), request.json().then((value) => bodySchema.parse(value))]);
    const supabase = requireAavaAdmin();
    const businessId = businessIdFromRequest(request);
    const { data: product, error: productError } = await supabase.from(AAVA_TABLES.products).select("id").eq("id", productId).eq("business_id", businessId).eq("status", "published").maybeSingle();
    if (productError) throw productError;
    if (!product) return NextResponse.json({ error: "Published product not found." }, { status: 404 });

    const { error } = await supabase.from(AAVA_TABLES.visits).insert({
      business_id: businessId,
      product_id: productId,
      session_id: body.sessionId ?? null,
      source: body.source,
      metadata: { image_type: body.imageType ?? null },
    });
    if (error) throw error;
    return NextResponse.json({ recorded: true }, { status: 201 });
  } catch (error) {
    console.error("Aava storefront visit failed", error);
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Use valid product visit data." }, { status: 400 });
    return NextResponse.json({ error: "This visit could not be recorded." }, { status: 503 });
  }
}
