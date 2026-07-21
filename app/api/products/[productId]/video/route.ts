import { NextResponse } from "next/server";
import { z } from "zod";
import { createProductVideoReferenceFrame, startProductVideo, type BinaryImage } from "@/lib/openai/aava";
import { getOpenAI, openAIModels } from "@/lib/openai";
import {
  AAVA_BUCKETS,
  AAVA_TABLES,
  asRecord,
  asTextAssets,
  asTruthRecord,
  isAuthenticationError,
  requireBusinessId,
  mimeTypeFromPath,
  publicObjectUrl,
  requireAavaAdmin,
  safeTaskError,
  storagePathFromPublicUrl,
} from "@/lib/supabase/aava";

export const runtime = "nodejs";
export const maxDuration = 300;

const paramsSchema = z.object({ productId: z.string().uuid() });
const requestSchema = z.object({ regenerate: z.boolean().default(false) });
type ReelStatus = "queued" | "in_progress" | "ready" | "failed";
type ReelRecord = {
  status: ReelStatus;
  openai_video_id?: string;
  task_id?: string;
  progress?: number;
  video_url?: string;
  poster_url?: string;
  caption?: string;
  hashtags?: string[];
  duration_seconds?: number;
  size?: string;
  model?: string;
  image_model?: string;
  prompt?: string;
  created_at?: string;
  completed_at?: string;
  error?: string | null;
};

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function reelFrom(value: unknown) {
  const record = asRecord(value);
  return Object.keys(record).length ? record as ReelRecord : null;
}

function publicReel(reel: ReelRecord | null) {
  if (!reel) return { status: "none" as const };
  return {
    status: reel.status,
    progress: reel.progress ?? (reel.status === "ready" ? 100 : 0),
    videoUrl: reel.video_url ?? null,
    posterUrl: reel.poster_url ?? null,
    caption: reel.caption ?? "",
    hashtags: reel.hashtags ?? [],
    durationSeconds: reel.duration_seconds ?? 8,
    size: reel.size ?? "720x1280",
    model: reel.model ?? openAIModels.video,
    error: reel.error ?? null,
  };
}

function shareCopy(productName: string, price: number | null, textAssets: ReturnType<typeof asTextAssets>, suggestedKeywords: string[] | null) {
  const salesCaption = textAssets.instagram_captions?.find((item) => item.angle === "sales")?.caption
    ?? textAssets.short_caption
    ?? textAssets.short_description
    ?? `${productName}${price === null ? "" : ` — ₹${Math.round(price).toLocaleString("en-IN")}`}. Message the boutique to know more.`;
  const sourceTags = textAssets.hashtags?.length
    ? textAssets.hashtags
    : textAssets.instagram_captions?.flatMap((item) => item.hashtags) ?? suggestedKeywords ?? [];
  const hashtags = [...new Set(sourceTags.map((tag) => `#${tag.replace(/^#/, "").replace(/\s+/g, "")}`).filter((tag) => tag.length > 1))].slice(0, 15);
  return { caption: salesCaption.trim(), hashtags };
}

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  const supabase = requireAavaAdmin();
  let taskId: string | undefined;
  let posterPath: string | undefined;
  try {
    const [{ productId }, body] = await Promise.all([
      context.params.then((params) => paramsSchema.parse(params)),
      request.json().catch(() => ({})).then((value) => requestSchema.parse(value)),
    ]);
    const businessId = await requireBusinessId(request);
    if (!process.env.OPENAI_API_KEY) return apiError("AI video generation is not configured.", 503);
    const [{ data: product, error: productError }, { data: approval, error: approvalError }, { data: images, error: imageError }] = await Promise.all([
      supabase.from(AAVA_TABLES.products).select("id, business_id, name, selling_price, status, truth_record, text_assets, suggested_keywords").eq("id", productId).eq("business_id", businessId).maybeSingle(),
      supabase.from(AAVA_TABLES.approvals).select("merchant_decision").eq("product_id", productId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from(AAVA_TABLES.images).select("id, url, image_type, display_order").eq("product_id", productId).order("display_order", { ascending: true }),
    ]);
    if (productError) throw productError;
    if (approvalError) throw approvalError;
    if (imageError) throw imageError;
    if (!product) return apiError("Product not found.", 404);
    if (product.status !== "published" || approval?.merchant_decision !== "approved") {
      return apiError("Approve and publish all product assets before creating a Reel.", 409);
    }

    const truth = asTruthRecord(product.truth_record);
    const generation = asRecord(truth.generation);
    const existing = reelFrom(generation.video);
    if (existing && (["queued", "in_progress"].includes(existing.status) || (existing.status === "ready" && !body.regenerate))) {
      return NextResponse.json({ productId, reel: publicReel(existing), reused: true });
    }
    if (!truth.analysis) return apiError("The product profile is missing.", 409);
    const approvedImage = images?.find((image) => image.image_type === "catalog") ?? images?.find((image) => image.image_type !== "original");
    if (!approvedImage) return apiError("An approved generated image is required before creating a Reel.", 409);
    const merchantOriginal = images?.find((image) => image.image_type === "original");
    const useMerchantOriginal = truth.analysis.category === "saree" && Boolean(merchantOriginal);
    const videoSource = useMerchantOriginal && merchantOriginal ? merchantOriginal : approvedImage;

    const { data: task, error: taskError } = await supabase.from(AAVA_TABLES.tasks).insert({
      product_id: productId,
      task_type: "video_generation",
      status: "running",
      result: { business_id: businessId, size: "720x1280", duration_seconds: 8 },
    }).select("id").single();
    if (taskError) throw taskError;
    taskId = task.id;

    const sourceBucket = videoSource.image_type === "original" ? AAVA_BUCKETS.originals : AAVA_BUCKETS.generated;
    const approvedPath = storagePathFromPublicUrl(videoSource.url, sourceBucket);
    const { data: approvedBlob, error: downloadError } = await supabase.storage.from(sourceBucket).download(approvedPath);
    if (downloadError) throw downloadError;
    const approvedBinary: BinaryImage = { bytes: new Uint8Array(await approvedBlob.arrayBuffer()), mimeType: mimeTypeFromPath(approvedPath) };
    const visualStyle = typeof generation.resolved_visual_style === "string" ? generation.resolved_visual_style : null;
    const price = product.selling_price === null ? null : Number(product.selling_price);
    const frame = await createProductVideoReferenceFrame({
      approvedImage: approvedBinary,
      product: truth.analysis,
      productName: product.name,
      price,
      visualStyle,
      sourceKind: useMerchantOriginal ? "merchant_original" : "approved_catalog",
      context: { safetyIdentifier: `aava-${businessId}` },
    });

    const posterExtension = frame.mimeType === "image/jpeg" ? "jpg" : frame.mimeType === "image/webp" ? "webp" : "png";
    posterPath = `${businessId}/${productId}/video/${crypto.randomUUID()}-poster.${posterExtension}`;
    const { error: posterError } = await supabase.storage.from(AAVA_BUCKETS.generated).upload(posterPath, frame.bytes, { contentType: frame.mimeType, cacheControl: "31536000", upsert: false });
    if (posterError) throw posterError;
    const posterUrl = publicObjectUrl(supabase, AAVA_BUCKETS.generated, posterPath);
    const started = await startProductVideo({
      referenceFrame: { bytes: frame.bytes, mimeType: frame.mimeType },
      product: truth.analysis,
      visualStyle,
    });
    const copy = shareCopy(product.name, price, asTextAssets(product.text_assets), product.suggested_keywords);
    const now = new Date().toISOString();
    const reel: ReelRecord = {
      status: started.video.status === "failed" ? "failed" : started.video.status === "completed" ? "in_progress" : started.video.status,
      openai_video_id: started.video.id,
      task_id: task.id,
      progress: started.video.progress ?? 0,
      poster_url: posterUrl,
      caption: copy.caption,
      hashtags: copy.hashtags,
      duration_seconds: started.seconds,
      size: started.size,
      model: started.model,
      image_model: frame.model,
      prompt: started.prompt,
      created_at: now,
      error: started.video.error?.message ?? null,
    };
    const { error: updateError } = await supabase.from(AAVA_TABLES.products).update({ truth_record: { ...truth, generation: { ...generation, video: reel } } }).eq("id", productId);
    if (updateError) throw updateError;
    if (reel.status === "failed") await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: reel.error }).eq("id", task.id);
    return NextResponse.json({ productId, reel: publicReel(reel) }, { status: 202 });
  } catch (error) {
    console.error("Aava video generation failed to start", error);
    if (isAuthenticationError(error)) return apiError("Sign in to generate a product video.", 401);
    if (posterPath) await supabase.storage.from(AAVA_BUCKETS.generated).remove([posterPath]);
    if (taskId) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: safeTaskError(error) }).eq("id", taskId);
    if (error instanceof z.ZodError) return apiError("Use a valid product ID.", 400);
    return apiError(safeTaskError(error), 502);
  }
}

export async function GET(request: Request, context: { params: Promise<{ productId: string }> }) {
  const supabase = requireAavaAdmin();
  try {
    const { productId } = paramsSchema.parse(await context.params);
    const businessId = await requireBusinessId(request);
    const { data: product, error } = await supabase.from(AAVA_TABLES.products).select("id, business_id, truth_record").eq("id", productId).eq("business_id", businessId).maybeSingle();
    if (error) throw error;
    if (!product) return apiError("Product not found.", 404);
    const truth = asTruthRecord(product.truth_record);
    const generation = asRecord(truth.generation);
    const existing = reelFrom(generation.video);
    if (!existing || existing.status === "ready" || existing.status === "failed" || !existing.openai_video_id) {
      return NextResponse.json({ productId, reel: publicReel(existing) });
    }

    const video = await getOpenAI().videos.retrieve(existing.openai_video_id);
    let next: ReelRecord = {
      ...existing,
      status: video.status === "completed" ? "in_progress" : video.status,
      progress: video.progress ?? existing.progress ?? 0,
      error: video.error?.message ?? null,
    };
    if (video.status === "completed") {
      const content = await getOpenAI().videos.downloadContent(video.id, { variant: "video" });
      const bytes = new Uint8Array(await content.arrayBuffer());
      const path = `${businessId}/${productId}/video/${crypto.randomUUID()}.mp4`;
      const { error: uploadError } = await supabase.storage.from(AAVA_BUCKETS.generated).upload(path, bytes, { contentType: "video/mp4", cacheControl: "31536000", upsert: false });
      if (uploadError) throw uploadError;
      next = { ...next, status: "ready", progress: 100, video_url: publicObjectUrl(supabase, AAVA_BUCKETS.generated, path), completed_at: new Date().toISOString(), error: null };
      if (existing.task_id) await supabase.from(AAVA_TABLES.tasks).update({ status: "done", result: { video_url: next.video_url, poster_url: next.poster_url, completed_at: next.completed_at } }).eq("id", existing.task_id);
    } else if (video.status === "failed") {
      next = { ...next, status: "failed", error: video.error?.message ?? "Video generation failed." };
      if (existing.task_id) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: next.error }).eq("id", existing.task_id);
    }

    const { error: updateError } = await supabase.from(AAVA_TABLES.products).update({ truth_record: { ...truth, generation: { ...generation, video: next } } }).eq("id", productId);
    if (updateError) throw updateError;
    return NextResponse.json({ productId, reel: publicReel(next) });
  } catch (error) {
    console.error("Aava video status lookup failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to view this product video.", 401);
    if (error instanceof z.ZodError) return apiError("Use a valid product ID.", 400);
    return apiError(safeTaskError(error), 502);
  }
}
