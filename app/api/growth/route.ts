import { NextResponse } from "next/server";
import { z } from "zod";
import { analyseMerchantGrowth } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const targetSchema = z.object({ revenueTarget: z.number().min(1_000).max(100_000_000) });

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isMissingTable(error: { code?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

function monthStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

async function loadGrowthData(sellerId: string) {
  const admin = createAdminClient();
  if (!admin) throw new Error("Supabase service role is not configured");

  const [productsResult, settingsResult, snapshotsResult] = await Promise.all([
    admin.from("products")
      .select("id, title, category, price, status, published_at")
      .eq("seller_id", sellerId)
      .order("created_at", { ascending: false }),
    admin.from("merchant_growth_settings")
      .select("monthly_revenue_target, target_month, ai_plan, ai_model, analysed_at")
      .eq("seller_id", sellerId)
      .maybeSingle(),
    admin.from("merchant_performance_snapshots")
      .select("metric_date, revenue, orders, storefront_views, enquiries, catalog_image_engagements, lifestyle_image_engagements")
      .eq("seller_id", sellerId)
      .gte("metric_date", monthStart())
      .order("metric_date", { ascending: true }),
  ]);
  if (productsResult.error) throw productsResult.error;
  if (settingsResult.error && !isMissingTable(settingsResult.error)) throw settingsResult.error;
  if (snapshotsResult.error && !isMissingTable(snapshotsResult.error)) throw snapshotsResult.error;

  const products = productsResult.data ?? [];
  const published = products.filter((product) => product.status === "published");
  const productIds = published.map((product) => product.id);
  let media: Array<{ product_id: string; kind: string }> = [];
  if (productIds.length > 0) {
    const mediaResult = await admin.from("product_media")
      .select("product_id, kind")
      .in("product_id", productIds)
      .eq("origin", "ai_generated")
      .eq("review_status", "approved");
    if (mediaResult.error) throw mediaResult.error;
    media = mediaResult.data ?? [];
  }

  const snapshots = snapshotsResult.data ?? [];
  const revenue = snapshots.reduce((sum, row) => sum + Number(row.revenue), 0);
  const orders = snapshots.reduce((sum, row) => sum + Number(row.orders), 0);
  const views = snapshots.reduce((sum, row) => sum + Number(row.storefront_views), 0);
  const enquiries = snapshots.reduce((sum, row) => sum + Number(row.enquiries), 0);
  const catalogEngagements = snapshots.reduce((sum, row) => sum + Number(row.catalog_image_engagements), 0);
  const lifestyleEngagements = snapshots.reduce((sum, row) => sum + Number(row.lifestyle_image_engagements), 0);
  const target = Number(settingsResult.data?.monthly_revenue_target ?? Math.max(75_000, revenue * 1.5));

  const priceBuckets = {
    under_800: published.filter((product) => Number(product.price) < 800).length,
    from_800_to_1200: published.filter((product) => Number(product.price) >= 800 && Number(product.price) <= 1_200).length,
    from_1200_to_2000: published.filter((product) => Number(product.price) > 1_200 && Number(product.price) <= 2_000).length,
    over_2000: published.filter((product) => Number(product.price) > 2_000).length,
  };
  const categories = Object.entries(published.reduce<Record<string, number>>((counts, product) => {
    const key = product.category || "other";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {})).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
  const productMedia = new Map<string, Set<string>>();
  for (const item of media) {
    const kinds = productMedia.get(item.product_id) ?? new Set<string>();
    kinds.add(item.kind);
    productMedia.set(item.product_id, kinds);
  }

  return {
    metrics: {
      productsListed: published.length,
      drafts: products.filter((product) => product.status === "draft" || product.status === "pending_approval").length,
      revenue,
      orders,
      averageOrderValue: orders > 0 ? revenue / orders : 0,
      storefrontViews: views,
      enquiries,
      enquiryRate: views > 0 ? enquiries / views : 0,
      analyticsAvailable: snapshots.length > 0,
    },
    target,
    gap: Math.max(0, target - revenue),
    plan: settingsResult.data?.ai_plan ?? null,
    analysedAt: settingsResult.data?.analysed_at ?? null,
    history: snapshots.map((row) => ({ date: row.metric_date, revenue: Number(row.revenue), orders: Number(row.orders) })),
    signals: {
      priceBuckets,
      categories,
      lifestyleCoverage: published.length > 0 ? [...productMedia.values()].filter((kinds) => kinds.has("lifestyle_image")).length / published.length : 0,
      campaignCoverage: published.length > 0 ? [...productMedia.values()].filter((kinds) => kinds.has("campaign_image")).length / published.length : 0,
      engagement: catalogEngagements + lifestyleEngagements > 0 ? { catalog: catalogEngagements, lifestyle: lifestyleEngagements } : null,
    },
    catalog: published.map((product) => ({ id: product.id, title: product.title, category: product.category, price: Number(product.price), publishedAt: product.published_at, imageKinds: [...(productMedia.get(product.id) ?? [])] })),
  };
}

async function sellerIdFromRequest() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  return error ? null : data?.claims?.sub ?? null;
}

export async function GET() {
  try {
    const sellerId = await sellerIdFromRequest();
    if (!sellerId) return apiError("Sign in to view your growth dashboard.", 401);
    return NextResponse.json(await loadGrowthData(sellerId));
  } catch (error) {
    console.error("Aava growth dashboard failed", error);
    return apiError("Aava could not load your growth metrics.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const sellerId = await sellerIdFromRequest();
    if (!sellerId) return apiError("Sign in to set a target and ask Aava for a growth plan.", 401);
    if (!process.env.OPENAI_API_KEY) return apiError("AI growth analysis is not configured.", 503);
    const body = targetSchema.parse(await request.json());
    const admin = createAdminClient();
    if (!admin) return apiError("Growth settings are not configured.", 503);

    const data = await loadGrowthData(sellerId);
    const { error: settingsError } = await admin.from("merchant_growth_settings").upsert({
      seller_id: sellerId,
      monthly_revenue_target: body.revenueTarget,
      target_month: monthStart(),
    }, { onConflict: "seller_id" });
    if (settingsError && !isMissingTable(settingsError)) throw settingsError;

    const { plan, model } = await analyseMerchantGrowth({
      currentRevenue: data.metrics.revenue,
      revenueTarget: body.revenueTarget,
      metrics: { ...data.metrics, ...data.signals },
      catalog: data.catalog,
      context: { safetyIdentifier: `aava-${sellerId}` },
    });

    if (!settingsError) {
      const { error: planSaveError } = await admin.from("merchant_growth_settings").update({
        ai_plan: plan,
        ai_model: model,
        analysed_at: new Date().toISOString(),
      }).eq("seller_id", sellerId);
      if (planSaveError) throw planSaveError;
    }

    return NextResponse.json({ ...data, target: body.revenueTarget, gap: Math.max(0, body.revenueTarget - data.metrics.revenue), plan, model, analysedAt: new Date().toISOString(), targetPersisted: !settingsError });
  } catch (error) {
    console.error("Aava growth analysis failed", error);
    if (error instanceof z.ZodError) return apiError("Set a revenue target of at least ₹1,000.", 400);
    return apiError("Aava could not prepare your growth plan.", 502);
  }
}
