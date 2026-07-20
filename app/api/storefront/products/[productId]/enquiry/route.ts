import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_TABLES, businessIdFromRequest, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
const bodySchema = z.object({
  sessionId: z.string().trim().min(1).max(160).optional(),
  channel: z.enum(["whatsapp", "instagram", "phone", "storefront", "other"]).default("whatsapp"),
  message: z.string().trim().max(1_000).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  try {
    const [{ productId }, body] = await Promise.all([context.params.then((params) => paramsSchema.parse(params)), request.json().then((value) => bodySchema.parse(value))]);
    const supabase = requireAavaAdmin();
    const businessId = businessIdFromRequest(request);
    const { data: product, error: productError } = await supabase.from(AAVA_TABLES.products).select("id").eq("id", productId).eq("business_id", businessId).eq("status", "published").maybeSingle();
    if (productError) throw productError;
    if (!product) return NextResponse.json({ error: "Published product not found." }, { status: 404 });

    const { error } = await supabase.from(AAVA_TABLES.enquiries).insert({
      business_id: businessId,
      product_id: productId,
      session_id: body.sessionId ?? null,
      channel: body.channel,
      status: "new",
      message: body.message ?? null,
    });
    if (error) throw error;
    return NextResponse.json({ recorded: true }, { status: 201 });
  } catch (error) {
    console.error("Aava storefront enquiry failed", error);
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Use valid enquiry data." }, { status: 400 });
    return NextResponse.json({ error: "This enquiry could not be recorded." }, { status: 503 });
  }
}
