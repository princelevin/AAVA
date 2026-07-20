import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProductAnalysis } from "@/lib/ai/product";
import type { MerchantLanguage } from "@/lib/language";
import type { CompleteListingContent, PricingOptions } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";

export const AAVA_TABLES = {
  products: "products",
  images: "product_images",
  approvals: "approvals",
  tasks: "agent_tasks",
  visits: "product_visits",
  enquiries: "enquiries",
  orders: "orders",
} as const;

export const AAVA_BUCKETS = {
  originals: "product-images",
  generated: "generated-assets",
  audio: "audio",
} as const;

export type AavaPricingRecord = PricingOptions & {
  id: string;
  suggested_min: number;
  suggested_max: number;
  recommended_price: number;
  model: string;
  created_at: string;
  merchant_context?: string | null;
  target_margin_percent?: number | null;
};

export type AavaTruthRecord = {
  analysis_status?: "processing" | "completed" | "failed";
  analysis?: ProductAnalysis;
  analysis_model?: string;
  analysis_completed_at?: string;
  transcript?: string;
  seller_context?: string;
  source_language?: MerchantLanguage;
  pricing?: AavaPricingRecord;
  generation?: Record<string, unknown>;
  error?: string | null;
  idempotency_key?: string;
};

export type AavaTextAssets = CompleteListingContent & {
  model?: string;
  tone?: string;
  created_at?: string;
  short_caption?: string | null;
  hashtags?: string[];
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function asTruthRecord(value: unknown): AavaTruthRecord {
  return asRecord(value) as AavaTruthRecord;
}

export function asTextAssets(value: unknown): Partial<AavaTextAssets> {
  return asRecord(value) as Partial<AavaTextAssets>;
}

export function businessIdFromRequest(request?: Request) {
  const supplied = request?.headers.get("x-aava-business-id")?.trim();
  return supplied && /^[a-zA-Z0-9_-]{1,80}$/.test(supplied) ? supplied : "demo";
}

export function requireAavaAdmin() {
  const client = createAdminClient();
  if (!client) throw new Error("A Supabase service-role or secret key is not configured");
  return client;
}

export function publicObjectUrl(client: SupabaseClient, bucket: string, path: string) {
  return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export function storagePathFromPublicUrl(url: string, bucket: string) {
  const configuredUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const parsed = new URL(url);
  if (configuredUrl && parsed.host !== new URL(configuredUrl).host) throw new Error("Stored image URL is outside the configured Supabase project");
  const marker = `/storage/v1/object/public/${bucket}/`;
  const markerIndex = parsed.pathname.indexOf(marker);
  if (markerIndex === -1) throw new Error(`Stored image URL does not belong to the ${bucket} bucket`);
  return decodeURIComponent(parsed.pathname.slice(markerIndex + marker.length));
}

export function mimeTypeFromPath(path: string): "image/jpeg" | "image/png" | "image/webp" {
  const normalized = path.toLowerCase();
  if (normalized.endsWith(".jpg") || normalized.endsWith(".jpeg")) return "image/jpeg";
  if (normalized.endsWith(".webp")) return "image/webp";
  return "image/png";
}

export function safeTaskError(error: unknown) {
  if (error && typeof error === "object") {
    const details = error as { status?: number; code?: string; type?: string };
    if (details.status === 429 || details.code === "insufficient_quota" || details.type === "insufficient_quota") {
      return "OpenAI quota is exhausted. Add billing or credits to the configured OpenAI project, then retry.";
    }
  }
  return error instanceof Error ? error.message.slice(0, 1_000) : "Unknown Aava task error";
}
