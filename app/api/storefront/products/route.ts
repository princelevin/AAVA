import { NextResponse } from "next/server";
import { z } from "zod";
import { searchProductsByNaturalLanguage, type SearchableProduct } from "@/lib/openai/aava";
import { MAANVI_DEMO } from "@/lib/demo";
import { AAVA_TABLES, asRecord, asTextAssets, asTruthRecord, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";
const querySchema = z.object({ q: z.string().trim().min(2).max(500).optional(), storefront: z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/).optional(), limit: z.coerce.number().int().min(1).max(30).default(12) });
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }
type StoreProfile = { id: string; owner_name: string; boutique_name: string; storefront_slug: string };

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = querySchema.parse({ q: url.searchParams.get("q") || undefined, storefront: url.searchParams.get("storefront") || undefined, limit: url.searchParams.get("limit") || undefined });
    const supabase = requireAavaAdmin();
    const requestedStore = query.storefront ?? "maanvi";
    const isUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedStore);
    const profileResult = await (isUserId
      ? supabase.from(AAVA_TABLES.profiles).select("id, owner_name, boutique_name, storefront_slug").eq("id", requestedStore).maybeSingle()
      : supabase.from(AAVA_TABLES.profiles).select("id, owner_name, boutique_name, storefront_slug").eq("storefront_slug", requestedStore).maybeSingle());
    const profile = (!profileResult.error ? profileResult.data : null) as StoreProfile | null;
    const businessId = profile?.id ?? (requestedStore === MAANVI_DEMO.storefrontSlug ? MAANVI_DEMO.userId : requestedStore);
    const storefront = profile
      ? { businessName: profile.boutique_name, displayName: profile.owner_name, storefrontSlug: profile.storefront_slug }
      : { businessName: requestedStore === MAANVI_DEMO.storefrontSlug ? MAANVI_DEMO.boutiqueName : "Independent Boutique", displayName: requestedStore === MAANVI_DEMO.storefrontSlug ? MAANVI_DEMO.ownerName : null, storefrontSlug: requestedStore };
    const { data: rows, error } = await supabase.from(AAVA_TABLES.products)
      .select("id, business_id, name, category, sku, selling_price, status, truth_record, text_assets, suggested_keywords, stock_quantity, created_at, updated_at")
      .eq("business_id", businessId).eq("status", "published").order("updated_at", { ascending: false }).limit(100);
    if (error) throw error;
    if (!rows?.length) return NextResponse.json({ storefront, products: [], count: 0, totalMatched: 0, search: null });
    const ids = rows.map((row) => row.id);
    const { data: images, error: imageError } = await supabase.from(AAVA_TABLES.images).select("id, product_id, url, image_type, display_order, rejection_reason").in("product_id", ids).is("rejection_reason", null).order("display_order", { ascending: true });
    if (imageError) throw imageError;
    const grouped = new Map<string, typeof images>();
    for (const image of images ?? []) { const group = grouped.get(image.product_id) ?? []; group.push(image); grouped.set(image.product_id, group); }
    const catalog = rows.flatMap((product) => {
      if (product.selling_price === null) return [];
      const truth = asTruthRecord(product.truth_record);
      const analysis = truth.analysis;
      const text = asTextAssets(product.text_assets);
      const availableImages = (grouped.get(product.id) ?? []).map((image) => ({ id: image.id, type: image.image_type, altText: asRecord(text.image_alt_texts)[image.image_type] ?? product.name, url: image.url }));
      const generatedImages = availableImages.filter((image) => image.type !== "original");
      const originalImage = availableImages.find((image) => image.type === "original");
      const productImages = generatedImages.length ? generatedImages : originalImage ? [originalImage] : [];
      return [{
        id: product.id, sku: product.sku, title: text.title ?? product.name, shortDescription: text.short_description ?? null, description: text.long_description ?? analysis?.description ?? "",
        category: product.category, fabric: analysis?.fabric ?? null, color: analysis?.color ?? null, work: analysis?.work ?? null, occasions: analysis?.occasions ?? [], styles: analysis?.styles ?? [],
        price: Number(product.selling_price), currency: "INR", priceRange: truth.pricing ? { min: truth.pricing.suggested_min, max: truth.pricing.suggested_max } : null,
        hashtags: text.hashtags ?? product.suggested_keywords ?? [], instagramCaptions: text.instagram_captions ?? [], images: productImages,
        seller: { businessName: storefront.businessName, displayName: storefront.displayName, city: null, instagramHandle: null, storefrontSlug: storefront.storefrontSlug }, publishedAt: product.updated_at,
      }];
    });
    let search = null as null | Awaited<ReturnType<typeof searchProductsByNaturalLanguage>>["search"];
    let ordered = catalog;
    let searchModel: string | null = null;
    if (query.q) {
      if (!process.env.OPENAI_API_KEY) return apiError("Natural-language storefront search is not configured.", 503);
      const candidates: SearchableProduct[] = catalog.map((product) => ({ id: product.id, title: product.title, category: product.category, fabric: product.fabric, colors: product.color ? [product.color] : [], occasions: product.occasions, styles: product.styles, description: product.description, price: product.price, status: "published" }));
      const result = await searchProductsByNaturalLanguage({ query: query.q, candidates, limit: query.limit, context: { safetyIdentifier: `aava-storefront-${businessId}` } });
      search = result.search; searchModel = result.model;
      const byId = new Map(catalog.map((product) => [product.id, product]));
      ordered = search.ranked_results.flatMap((match) => {
        const product = byId.get(match.product_id); if (!product) return [];
        if (search!.filters.price_min !== null && product.price < search!.filters.price_min) return [];
        if (search!.filters.price_max !== null && product.price > search!.filters.price_max) return [];
        return [{ ...product, searchScore: match.score, searchReason: match.reason }];
      });
    }
    const visible = ordered.slice(0, query.limit);
    const response = NextResponse.json({ storefront, products: visible, count: visible.length, totalMatched: ordered.length, search: search ? { query: query.q, interpretation: search.interpretation, filters: search.filters, unmatchedConstraints: search.unmatched_constraints, model: searchModel } : null });
    response.headers.set("Cache-Control", query.q ? "no-store" : "public, max-age=60, stale-while-revalidate=300");
    return response;
  } catch (error) {
    console.error("Aava storefront products failed", error);
    if (error instanceof z.ZodError) return apiError("Use valid storefront search parameters.", 400);
    return apiError("Aava could not load storefront products.", 502);
  }
}
