import { NextResponse } from "next/server";
import { z } from "zod";
import { searchProductsByNaturalLanguage, type SearchableProduct } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const querySchema = z.object({
  q: z.string().trim().min(2).max(500).optional(),
  storefront: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(12),
});

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function publicSeller(seller: {
  business_name: string;
  display_name: string | null;
  city: string | null;
  instagram_handle: string | null;
  storefront_slug: string | null;
} | null | undefined) {
  if (!seller) return null;
  return {
    businessName: seller.business_name,
    displayName: seller.display_name,
    city: seller.city,
    instagramHandle: seller.instagram_handle,
    storefrontSlug: seller.storefront_slug,
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = querySchema.parse({
      q: url.searchParams.get("q") || undefined,
      storefront: url.searchParams.get("storefront") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });

    const admin = createAdminClient();
    if (!admin) return apiError("The storefront is not configured.", 503);

    let selectedStorefront: {
      id: string;
      business_name: string;
      display_name: string | null;
      city: string | null;
      instagram_handle: string | null;
      storefront_slug: string | null;
    } | null = null;

    if (query.storefront) {
      const { data, error } = await admin.from("seller_profiles")
        .select("id, business_name, display_name, city, instagram_handle, storefront_slug")
        .eq("storefront_slug", query.storefront)
        .maybeSingle();
      if (error) throw error;
      if (!data) return apiError("Storefront not found.", 404);
      selectedStorefront = data;
    }

    let productsQuery = admin.from("products")
      .select("id, seller_id, sku, currency, category, fabric, color, work, occasions, ai_analysis, published_at")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(100);
    if (selectedStorefront) productsQuery = productsQuery.eq("seller_id", selectedStorefront.id);

    const { data: productRows, error: productError } = await productsQuery;
    if (productError) throw productError;
    if (!productRows || productRows.length === 0) {
      return NextResponse.json({ storefront: publicSeller(selectedStorefront), products: [], count: 0, search: null });
    }

    const productIds = productRows.map((product) => product.id);
    const sellerIds = [...new Set(productRows.map((product) => product.seller_id))];
    const [listingsResult, pricingResult, mediaResult, sellersResult] = await Promise.all([
      admin.from("product_listing_versions")
        .select("product_id, title, short_description, description, short_caption, instagram_captions, hashtags, alt_text")
        .in("product_id", productIds)
        .eq("is_current", true)
        .eq("review_status", "approved"),
      admin.from("product_price_versions")
        .select("product_id, currency, suggested_min, suggested_max, recommended_price, merchant_price")
        .in("product_id", productIds)
        .eq("is_current", true)
        .eq("review_status", "approved"),
      admin.from("product_media")
        .select("id, product_id, kind, published_storage_path, alt_text, sort_order")
        .in("product_id", productIds)
        .eq("origin", "ai_generated")
        .eq("review_status", "approved")
        .not("published_storage_path", "is", null)
        .order("sort_order", { ascending: true }),
      admin.from("seller_profiles")
        .select("id, business_name, display_name, city, instagram_handle, storefront_slug")
        .in("id", sellerIds),
    ]);
    if (listingsResult.error) throw listingsResult.error;
    if (pricingResult.error) throw pricingResult.error;
    if (mediaResult.error) throw mediaResult.error;
    if (sellersResult.error) throw sellersResult.error;

    const listings = new Map((listingsResult.data ?? []).map((listing) => [listing.product_id, listing]));
    const prices = new Map((pricingResult.data ?? []).map((price) => [price.product_id, price]));
    const sellers = new Map((sellersResult.data ?? []).map((seller) => [seller.id, seller]));
    const mediaByProduct = new Map<string, typeof mediaResult.data>();
    for (const media of mediaResult.data ?? []) {
      const group = mediaByProduct.get(media.product_id) ?? [];
      group.push(media);
      mediaByProduct.set(media.product_id, group);
    }

    const catalog = productRows.flatMap((product) => {
      const listing = listings.get(product.id);
      const priceVersion = prices.get(product.id);
      if (!listing || !priceVersion) return [];
      const price = priceVersion.merchant_price ?? priceVersion.recommended_price;
      if (price === null) return [];
      const analysis = product.ai_analysis && typeof product.ai_analysis === "object"
        ? product.ai_analysis as Record<string, unknown>
        : {};
      const images = (mediaByProduct.get(product.id) ?? []).map((media) => ({
        id: media.id,
        type: media.kind.replace("_image", ""),
        altText: media.alt_text,
        url: admin.storage.from("storefront-media").getPublicUrl(media.published_storage_path!).data.publicUrl,
      }));

      return [{
        id: product.id,
        sku: product.sku,
        title: listing.title,
        shortDescription: listing.short_description,
        description: listing.description,
        category: product.category,
        fabric: product.fabric,
        color: product.color,
        work: product.work,
        occasions: product.occasions,
        styles: asStringArray(analysis.styles),
        price,
        currency: priceVersion.currency,
        priceRange: { min: priceVersion.suggested_min, max: priceVersion.suggested_max },
        hashtags: listing.hashtags,
        instagramCaptions: listing.instagram_captions,
        images,
        seller: publicSeller(sellers.get(product.seller_id)),
        publishedAt: product.published_at,
      }];
    });

    let search: null | Awaited<ReturnType<typeof searchProductsByNaturalLanguage>>["search"] = null;
    let orderedProducts = catalog;
    let searchModel: string | null = null;

    if (query.q) {
      if (!process.env.OPENAI_API_KEY) return apiError("Natural-language storefront search is not configured.", 503);
      const candidates: SearchableProduct[] = catalog.map((product) => ({
        id: product.id,
        title: product.title,
        category: product.category,
        fabric: product.fabric,
        colors: product.color ? [product.color] : [],
        occasions: product.occasions,
        styles: product.styles,
        description: product.description,
        price: Number(product.price),
        status: "published",
      }));
      const result = await searchProductsByNaturalLanguage({
        query: query.q,
        candidates,
        limit: query.limit,
        context: { safetyIdentifier: "aava-public-storefront" },
      });
      search = result.search;
      searchModel = result.model;
      const catalogById = new Map(catalog.map((product) => [product.id, product]));
      orderedProducts = search.ranked_results.flatMap((match) => {
        const product = catalogById.get(match.product_id);
        if (!product) return [];
        const numericPrice = Number(product.price);
        if (search!.filters.price_min !== null && numericPrice < search!.filters.price_min) return [];
        if (search!.filters.price_max !== null && numericPrice > search!.filters.price_max) return [];
        return [{ ...product, searchScore: match.score, searchReason: match.reason }];
      });
    }

    const visibleProducts = orderedProducts.slice(0, query.limit);
    const response = NextResponse.json({
      storefront: publicSeller(selectedStorefront),
      products: visibleProducts,
      count: visibleProducts.length,
      totalMatched: orderedProducts.length,
      search: search ? {
        query: query.q,
        interpretation: search.interpretation,
        filters: search.filters,
        unmatchedConstraints: search.unmatched_constraints,
        model: searchModel,
      } : null,
    });
    response.headers.set("Cache-Control", query.q ? "no-store" : "public, max-age=60, stale-while-revalidate=300");
    return response;
  } catch (error) {
    console.error("Aava storefront products failed", error);
    if (error instanceof z.ZodError) return apiError("Use valid storefront search parameters.", 400);
    return apiError("Aava could not load storefront products.", 502);
  }
}
