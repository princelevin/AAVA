import { NextResponse } from "next/server";
import { merchantProfileForUser, requireAuthenticatedUser } from "@/lib/auth";
import { AAVA_TABLES, asTextAssets, asTruthRecord, isAuthenticationError, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inProgressStatuses = new Set(["draft", "analyzing", "clarifying", "pricing", "generating", "pending_approval"]);

export async function GET() {
  try {
    const supabase = requireAavaAdmin();
    const user = await requireAuthenticatedUser();
    const businessId = user.id;
    const { data: rows, error } = await supabase
      .from(AAVA_TABLES.products)
      .select("id, name, category, sku, selling_price, status, truth_record, text_assets, stock_quantity, created_at, updated_at")
      .eq("business_id", businessId)
      .order("updated_at", { ascending: false });

    if (error) throw error;
    const products = rows ?? [];
    const ids = products.map((product) => product.id);
    let images: Array<{ product_id: string; url: string; image_type: string; display_order: number }> = [];

    if (ids.length) {
      const imageResult = await supabase
        .from(AAVA_TABLES.images)
        .select("product_id, url, image_type, display_order")
        .in("product_id", ids)
        .is("rejection_reason", null)
        .order("display_order", { ascending: true });
      if (imageResult.error) throw imageResult.error;
      images = imageResult.data ?? [];
    }

    const imagePriority = ["catalog", "lifestyle", "campaign", "original"];
    const productRows = products.map((product) => {
      const truth = asTruthRecord(product.truth_record);
      const text = asTextAssets(product.text_assets);
      const candidates = images.filter((image) => image.product_id === product.id);
      const image = imagePriority.flatMap((type) => candidates.filter((candidate) => candidate.image_type === type))[0] ?? null;
      return {
        id: product.id,
        title: text.title ?? product.name,
        category: product.category,
        fabric: truth.analysis?.fabric ?? null,
        color: truth.analysis?.color ?? null,
        sku: product.sku,
        price: product.selling_price === null ? null : Number(product.selling_price),
        status: product.status,
        stockQuantity: product.stock_quantity,
        imageUrl: image?.url ?? null,
        imageType: image?.image_type ?? null,
        updatedAt: product.updated_at,
      };
    });

    return NextResponse.json({
      profile: await merchantProfileForUser(user),
      metrics: {
        published: products.filter((product) => product.status === "published").length,
        inProgress: products.filter((product) => inProgressStatuses.has(product.status)).length,
        total: products.length,
      },
      products: productRows,
    });
  } catch (error) {
    console.error("Aava dashboard failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to view your dashboard." }, { status: 401 });
    return NextResponse.json({ error: "Aava could not load your products right now." }, { status: 502 });
  }
}
