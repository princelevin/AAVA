import { NextResponse } from "next/server";
import { z } from "zod";
import { analyseMerchantGrowth } from "@/lib/openai/aava";
import { merchantProfileForUser, requireAuthenticatedUser } from "@/lib/auth";
import { AAVA_TABLES, asRecord, isAuthenticationError, requireAavaAdmin, safeTaskError } from "@/lib/supabase/aava";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const targetSchema = z.object({ revenueTarget: z.number().min(1_000).max(100_000_000) });
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }

function currentMonthStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

async function loadGrowthData(businessId: string) {
  const supabase = requireAavaAdmin();
  const monthStart = currentMonthStart();
  const [productsResult, taskResult] = await Promise.all([
    supabase.from(AAVA_TABLES.products).select("id, name, category, selling_price, status, updated_at").eq("business_id", businessId).order("created_at", { ascending: false }),
    supabase.from(AAVA_TABLES.tasks).select("result, created_at").eq("task_type", "growth_plan").eq("status", "done").contains("result", { business_id: businessId }).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (productsResult.error) throw productsResult.error;
  if (taskResult.error) throw taskResult.error;

  const products = productsResult.data ?? [];
  const published = products.filter((product) => product.status === "published");
  const ids = published.map((product) => product.id);
  let images: Array<{ product_id: string; image_type: string }> = [];
  if (ids.length) {
    const result = await supabase.from(AAVA_TABLES.images).select("product_id, image_type").in("product_id", ids).neq("image_type", "original");
    if (result.error) throw result.error;
    images = result.data ?? [];
  }

  const [visitsResult, enquiriesResult, ordersResult] = await Promise.all([
    supabase.from(AAVA_TABLES.visits).select("id, created_at, metadata").eq("business_id", businessId).gte("created_at", monthStart),
    supabase.from(AAVA_TABLES.enquiries).select("id, created_at, status").eq("business_id", businessId).gte("created_at", monthStart),
    supabase.from(AAVA_TABLES.orders).select("id, sold_at, quantity, total_amount, status").eq("business_id", businessId).gte("sold_at", monthStart).in("status", ["paid", "completed"]).order("sold_at", { ascending: true }),
  ]);

  const analyticsErrors = [visitsResult.error, enquiriesResult.error, ordersResult.error].filter(Boolean);
  if (analyticsErrors.length) console.warn("Aava analytics tables are not ready", analyticsErrors);
  const analyticsAvailable = analyticsErrors.length === 0;
  const visits = analyticsAvailable ? visitsResult.data ?? [] : [];
  const enquiries = analyticsAvailable ? enquiriesResult.data ?? [] : [];
  const orders = analyticsAvailable ? ordersResult.data ?? [] : [];
  const revenue = orders.reduce((sum, order) => sum + Number(order.total_amount ?? 0), 0);

  const revenueByDay = new Map<string, { revenue: number; orders: number }>();
  for (const order of orders) {
    const day = String(order.sold_at).slice(0, 10);
    const current = revenueByDay.get(day) ?? { revenue: 0, orders: 0 };
    current.revenue += Number(order.total_amount ?? 0);
    current.orders += 1;
    revenueByDay.set(day, current);
  }
  const history = [...revenueByDay.entries()].map(([date, values]) => ({ date, ...values })).sort((a, b) => a.date.localeCompare(b.date));

  const imageKinds = new Map<string, Set<string>>();
  for (const image of images) {
    const kinds = imageKinds.get(image.product_id) ?? new Set<string>();
    kinds.add(image.image_type);
    imageKinds.set(image.product_id, kinds);
  }

  let catalogViews = 0;
  let lifestyleViews = 0;
  for (const visit of visits) {
    const metadata = asRecord(visit.metadata);
    if (metadata.image_type === "catalog") catalogViews += 1;
    if (metadata.image_type === "lifestyle") lifestyleViews += 1;
  }

  const task = asRecord(taskResult.data?.result);
  const target = Number(task.revenue_target ?? 75_000);
  const priceBuckets = {
    under_800: published.filter((product) => Number(product.selling_price) < 800).length,
    from_800_to_1200: published.filter((product) => Number(product.selling_price) >= 800 && Number(product.selling_price) <= 1_200).length,
    from_1200_to_2000: published.filter((product) => Number(product.selling_price) > 1_200 && Number(product.selling_price) <= 2_000).length,
    over_2000: published.filter((product) => Number(product.selling_price) > 2_000).length,
  };
  const categories = Object.entries(published.reduce<Record<string, number>>((counts, product) => {
    counts[product.category || "other"] = (counts[product.category || "other"] ?? 0) + 1;
    return counts;
  }, {})).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);

  return {
    metrics: {
      productsListed: published.length,
      drafts: products.length - published.length,
      revenue,
      orders: orders.length,
      averageOrderValue: orders.length ? revenue / orders.length : 0,
      storefrontViews: visits.length,
      enquiries: enquiries.length,
      enquiryRate: visits.length ? enquiries.length / visits.length : 0,
      analyticsAvailable,
    },
    analyticsNote: analyticsAvailable ? null : "Apply the commerce analytics migration to start recording visits, enquiries, and orders.",
    target,
    gap: Math.max(0, target - revenue),
    plan: task.plan ?? null,
    analysedAt: task.analysed_at ?? null,
    history,
    signals: {
      priceBuckets,
      categories,
      lifestyleCoverage: published.length ? [...imageKinds.values()].filter((kinds) => kinds.has("lifestyle")).length / published.length : 0,
      campaignCoverage: published.length ? [...imageKinds.values()].filter((kinds) => kinds.has("campaign")).length / published.length : 0,
      engagement: catalogViews > 0 && lifestyleViews > 0 ? { catalog: catalogViews, lifestyle: lifestyleViews } : null,
    },
    catalog: published.map((product) => ({ id: product.id, title: product.name, category: product.category, price: Number(product.selling_price), publishedAt: product.updated_at, imageKinds: [...(imageKinds.get(product.id) ?? [])] })),
  };
}

export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    return NextResponse.json({ ...(await loadGrowthData(user.id)), profile: await merchantProfileForUser(user) });
  }
  catch (error) { console.error("Aava growth dashboard failed", error); return apiError(isAuthenticationError(error) ? "Sign in to view your growth dashboard." : "Aava could not load your growth metrics.", isAuthenticationError(error) ? 401 : 500); }
}

export async function POST(request: Request) {
  const supabase = requireAavaAdmin();
  let taskId: string | undefined;
  try {
    if (!process.env.OPENAI_API_KEY) return apiError("AI growth analysis is not configured.", 503);
    const user = await requireAuthenticatedUser();
    const businessId = user.id;
    const body = targetSchema.parse(await request.json());
    const data = await loadGrowthData(businessId);
    const { data: task, error } = await supabase.from(AAVA_TABLES.tasks).insert({ task_type: "growth_plan", status: "running", result: { business_id: businessId, revenue_target: body.revenueTarget } }).select("id").single();
    if (error) throw error;
    taskId = task.id;
    const startedAt = Date.now();
    const { plan, model } = await analyseMerchantGrowth({ currentRevenue: data.metrics.revenue, revenueTarget: body.revenueTarget, metrics: { ...data.metrics, ...data.signals }, catalog: data.catalog, context: { safetyIdentifier: `aava-${businessId}` } });
    const analysedAt = new Date().toISOString();
    const result = { business_id: businessId, revenue_target: body.revenueTarget, plan, model, analysed_at: analysedAt };
    await supabase.from(AAVA_TABLES.tasks).update({ status: "done", result, duration_ms: Date.now() - startedAt }).eq("id", task.id);
    return NextResponse.json({ ...data, profile: await merchantProfileForUser(user), target: body.revenueTarget, gap: Math.max(0, body.revenueTarget - data.metrics.revenue), plan, model, analysedAt, targetPersisted: true });
  } catch (error) {
    console.error("Aava growth analysis failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to analyse your growth.", 401);
    if (taskId) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: safeTaskError(error) }).eq("id", taskId);
    if (error instanceof z.ZodError) return apiError("Set a revenue target of at least ₹1,000.", 400);
    return apiError("Aava could not prepare your growth plan.", 502);
  }
}
