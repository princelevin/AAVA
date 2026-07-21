import { after, NextResponse } from "next/server";
import { AAVA_AUDIO_MIME_TYPES, normalizeAudioMimeType } from "@/lib/audio";
import { isMerchantLanguage } from "@/lib/language";
import { runProductAnalysisJob, type ProductAnalysisJob } from "@/lib/products/analyse-product-job";
import { AAVA_BUCKETS, AAVA_TABLES, asRecord, isAuthenticationError, requireBusinessId, publicObjectUrl, requireAavaAdmin } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
// The Sites worker rejects multipart requests at roughly 2 MiB before this route runs.
// Keep the application limit aligned with the browser optimizer and leave room for form boundaries.
const MAX_TOTAL_BYTES = 1_850_000;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "audio/m4a": "m4a", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav",
  "audio/x-m4a": "m4a", "audio/x-wav": "wav", "audio/webm": "webm", "video/webm": "webm",
};

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function apiTaskStatus(status: string | undefined) {
  if (status === "done") return "completed";
  if (status === "pending") return "queued";
  return status ?? "queued";
}

export async function POST(request: Request) {
  let businessId = "";
  let supabase: ReturnType<typeof requireAavaAdmin> | null = null;
  let productId: string | undefined;
  const uploaded: Array<{ bucket: string; path: string }> = [];

  try {
    businessId = await requireBusinessId(request);
    supabase = requireAavaAdmin();
    if (!process.env.OPENAI_API_KEY) return apiError("OpenAI background analysis is not configured.", 503);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    if (idempotencyKey.length > 128) return apiError("Idempotency-Key must be 128 characters or fewer.", 400);

    const { data: existingTask } = await supabase.from(AAVA_TABLES.tasks)
      .select("id, product_id, status, result")
      .eq("task_type", "product_analysis")
      .contains("result", { idempotency_key: idempotencyKey, business_id: businessId })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingTask?.product_id) {
      const { data: existingProduct } = await supabase.from(AAVA_TABLES.products).select("status").eq("id", existingTask.product_id).maybeSingle();
      return NextResponse.json({
        productId: existingTask.product_id,
        productStatus: existingProduct?.status ?? "draft",
        analysisJobId: existingTask.id,
        analysisStatus: apiTaskStatus(existingTask.status),
        deduplicated: true,
      }, { status: 202 });
    }

    const formData = await request.formData();
    const photos = formData.getAll("photos").filter((value): value is File => value instanceof File);
    const voiceNote = formData.get("voiceNote");
    const sellerContext = String(formData.get("sellerContext") ?? "").trim().slice(0, 4_000);
    const language = String(formData.get("language") ?? "en");
    if (!isMerchantLanguage(language)) return apiError("Choose English or Telugu for this product note.", 400);
    if (photos.length === 0 || photos.length > MAX_PHOTOS) return apiError(`Upload between 1 and ${MAX_PHOTOS} product photos.`, 400);
    const hasVoiceNote = voiceNote instanceof File && voiceNote.size > 0;
    const voiceMimeType = hasVoiceNote ? normalizeAudioMimeType(voiceNote.type) : undefined;
    if (!hasVoiceNote && !sellerContext) return apiError("Add a voice note or editable transcript.", 400);
    for (const photo of photos) {
      if (!PHOTO_TYPES.has(photo.type) || photo.size === 0 || photo.size > MAX_PHOTO_BYTES) return apiError(`Unsupported product photo: ${photo.name}. Use JPG, PNG or WebP under 15 MB.`, 400);
    }
    if (hasVoiceNote && (!voiceMimeType || !AAVA_AUDIO_MIME_TYPES.has(voiceMimeType) || voiceNote.size > MAX_AUDIO_BYTES)) return apiError("Use an M4A, MP3, WAV or WebM voice note under 25 MB.", 400);
    const totalBytes = photos.reduce((sum, photo) => sum + photo.size, hasVoiceNote ? voiceNote.size : 0);
    if (totalBytes > MAX_TOTAL_BYTES) return apiError("The combined upload must be smaller than 1.85 MB. Aava optimizes product photos automatically before upload.", 413);

    const { data: product, error: productError } = await supabase.from(AAVA_TABLES.products).insert({
      business_id: businessId,
      name: "Untitled product",
      category: "other",
      cost_price: 0,
      status: "draft",
      merchant_note: sellerContext || null,
      truth_record: { analysis_status: "processing", seller_context: sellerContext, source_language: language, idempotency_key: idempotencyKey },
      text_assets: {},
    }).select("id, status").single();
    if (productError) throw productError;
    productId = product.id;

    const photoFiles: ProductAnalysisJob["photoFiles"] = [];
    const imageRows: Array<Record<string, unknown>> = [];
    for (const [index, photo] of photos.entries()) {
      const path = `${businessId}/${product.id}/original/${String(index + 1).padStart(2, "0")}-${crypto.randomUUID()}.${EXTENSIONS[photo.type]}`;
      const { error } = await supabase.storage.from(AAVA_BUCKETS.originals).upload(path, new Uint8Array(await photo.arrayBuffer()), { contentType: photo.type, cacheControl: "31536000", upsert: false });
      if (error) throw error;
      uploaded.push({ bucket: AAVA_BUCKETS.originals, path });
      photoFiles.push({ path, mimeType: photo.type as ProductAnalysisJob["photoFiles"][number]["mimeType"] });
      imageRows.push({ product_id: product.id, url: publicObjectUrl(supabase, AAVA_BUCKETS.originals, path), image_type: "original", display_order: index });
    }
    const { error: imageError } = await supabase.from(AAVA_TABLES.images).insert(imageRows);
    if (imageError) throw imageError;

    let voiceFile: ProductAnalysisJob["voiceFile"];
    if (hasVoiceNote && voiceMimeType) {
      const path = `${businessId}/${product.id}/${crypto.randomUUID()}.${EXTENSIONS[voiceMimeType]}`;
      const { error } = await supabase.storage.from(AAVA_BUCKETS.audio).upload(path, new Uint8Array(await voiceNote.arrayBuffer()), { contentType: voiceMimeType, cacheControl: "3600", upsert: false });
      if (error) throw error;
      uploaded.push({ bucket: AAVA_BUCKETS.audio, path });
      voiceFile = { path, mimeType: voiceMimeType };
    }

    const taskResult = { idempotency_key: idempotencyKey, business_id: businessId, photo_paths: photoFiles, audio_path: voiceFile?.path ?? null, audio_mime_type: voiceFile?.mimeType ?? null, language, seller_context: sellerContext || null };
    const { data: task, error: taskError } = await supabase.from(AAVA_TABLES.tasks).insert({
      product_id: product.id,
      task_type: "product_analysis",
      status: "pending",
      result: taskResult,
    }).select("id, status").single();
    if (taskError) throw taskError;

    const { error: statusError } = await supabase.from(AAVA_TABLES.products).update({ status: "analyzing" }).eq("id", product.id);
    if (statusError) throw statusError;

    after(() => runProductAnalysisJob({ jobId: task.id, productId: product.id, businessId, photoFiles, voiceFile, language, sellerContext: sellerContext || undefined, idempotencyKey }));
    return NextResponse.json({ productId: product.id, productStatus: product.status, analysisJobId: task.id, analysisStatus: apiTaskStatus(task.status), idempotencyKey }, { status: 202 });
  } catch (error) {
    console.error("Aava product intake failed", { productId, error });
    if (isAuthenticationError(error)) return apiError("Sign in to add a product.", 401);
    if (supabase) {
      const cleanupClient = supabase;
      await Promise.all(uploaded.map((object) => cleanupClient.storage.from(object.bucket).remove([object.path])));
      if (productId) await cleanupClient.from(AAVA_TABLES.products).delete().eq("id", productId);
    }
    const message = error instanceof Error && error.message.includes("Supabase")
      ? "Product storage is not configured. Add the Supabase server credentials and try again."
      : "Aava could not save this product. Please try again.";
    return apiError(message, 500);
  }
}

export async function GET(request: Request) {
  try {
    const businessId = await requireBusinessId(request);
    const jobId = new URL(request.url).searchParams.get("jobId");
    if (!jobId) return apiError("jobId is required.", 400);
    const supabase = requireAavaAdmin();
    const { data, error } = await supabase.from(AAVA_TABLES.tasks).select("id, product_id, status, result, error, duration_ms, created_at").eq("id", jobId).single();
    if (error || !data) return apiError("Analysis task not found.", 404);
    const { data: ownedProduct } = await supabase.from(AAVA_TABLES.products).select("id").eq("id", data.product_id).eq("business_id", businessId).maybeSingle();
    if (!ownedProduct) return apiError("Analysis task not found.", 404);
    const result = asRecord(data.result);
    return NextResponse.json({ job: { id: data.id, product_id: data.product_id, analysis_id: data.product_id, status: apiTaskStatus(data.status), attempts: 1, error_message: data.error, created_at: data.created_at, started_at: null, completed_at: data.status === "done" || data.status === "failed" ? result.completed_at ?? data.created_at : null } });
  } catch (error) {
    console.error("Aava product task lookup failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to view this analysis task.", 401);
    return apiError("Aava could not load this analysis task.", 500);
  }
}
