import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_TABLES, isAuthenticationError, requireBusinessId, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
const orderSchema = z.object({
  quantity: z.number().int().min(1).max(100).default(1),
  unitPrice: z.number().min(0).max(10_000_000).optional(),
  status: z.enum(["pending", "paid", "completed"]).default("completed"),
  source: z.string().trim().min(1).max(80).default("manual"),
  customerName: z.string().trim().max(160).optional(),
  soldAt: z.string().datetime().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  try {
    const [{ productId }, body] = await Promise.all([context.params.then((params) => paramsSchema.parse(params)), request.json().then((value) => orderSchema.parse(value))]);
    const supabase = requireAavaAdmin();
    const businessId = await requireBusinessId(request);
    const { data: product, error: productError } = await supabase.from(AAVA_TABLES.products).select("id, selling_price").eq("id", productId).eq("business_id", businessId).maybeSingle();
    if (productError) throw productError;
    if (!product) return NextResponse.json({ error: "Product not found." }, { status: 404 });
    const unitPrice = body.unitPrice ?? Number(product.selling_price ?? 0);
    const orderNumber = `AAVA-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const { data: order, error } = await supabase.from(AAVA_TABLES.orders).insert({
      business_id: businessId,
      product_id: productId,
      order_number: orderNumber,
      quantity: body.quantity,
      unit_price: unitPrice,
      total_amount: unitPrice * body.quantity,
      status: body.status,
      source: body.source,
      customer_name: body.customerName ?? null,
      sold_at: body.soldAt ?? new Date().toISOString(),
    }).select("id, order_number, quantity, unit_price, total_amount, status, sold_at").single();
    if (error) throw error;
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    console.error("Aava order recording failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to record a sale." }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Use valid order details." }, { status: 400 });
    return NextResponse.json({ error: "Aava could not record this sale." }, { status: 503 });
  }
}
