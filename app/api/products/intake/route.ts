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
const SAFE_IDEMPOTENCY_KEY = /^[a-zA-Z0-9_-]{8,128}$/;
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
  const stagedPhotoPaths: string[] = [];

  try {
    businessId = await requireBusinessId(request);
    supabase = requireAavaAdmin();
    if (!process.env.OPENAI_API_KEY) return apiError("OpenAI background analysis is not configured.", 503);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    if (!SAFE_IDEMPOTENCY_KEY.test(idempotencyKey)) return apiError("A valid upload session is required.", 400);

    const isJsonIntake = request.headers.get("content-type")?.toLowerCase().includes("application/json") ?? false;
    let photos: File[] = [];
    let stagedPhotos: Array<{ path: string; mimeType: string; displayOrder: number }> = [];
    let voiceNote: FormDataEntryValue | null = null;
    let sellerContext = "";
    let language = "en";

    if (isJsonIntake) {
      const body = asRecord(await request.json());
      sellerContext = String(body.sellerContext ?? "").trim().slice(0, 4_000);
      language = String(body.language ?? "en");
      const rawPhotos = Array.isArray(body.uploadedPhotos) ? body.uploadedPhotos : [];
      const expectedPrefix = `${businessId}/intake/${idempotencyKey}/`;
      stagedPhotos = rawPhotos.map((value) => {
        const photo = asRecord(value);
        return {
          path: String(photo.path ?? ""),
          mimeType: String(photo.mimeType ?? ""),
          displayOrder: Number(photo.displayOrder),
        };
      }).sort((left, right) => left.displayOrder - right.displayOrder);
      if (stagedPhotos.length === 0 || stagedPhotos.length > MAX_PHOTOS) return apiError(`Upload between 1 and ${MAX_PHOTOS} product photos.`, 400);
      for (const [index, photo] of stagedPhotos.entries()) {
        const filename = photo.path.slice(expectedPrefix.length);
        if (
          !photo.path.startsWith(expectedPrefix)
          || !filename
          || filename.includes("/")
          || !/^[a-zA-Z0-9._-]+$/.test(filename)
          || !PHOTO_TYPES.has(photo.mimeType)
          || photo.displayOrder !== index
        ) {
          return apiError("One or more secure photo references are invalid. Please upload the photos again.", 400);
        }
        stagedPhotoPaths.push(photo.path);
      }
    } else {
      // Retain the legacy multipart path for local/self-hosted clients. The Sites
      // capture UI uses direct-to-Supabase uploads and sends only JSON here.
      const formData = await request.formData();
      photos = formData.getAll("photos").filter((value): value is File => value instanceof File);
      voiceNote = formData.get("voiceNote");
      sellerContext = String(formData.get("sellerContext") ?? "").trim().slice(0, 4_000);
      language = String(formData.get("language") ?? "en");
    }

    if (!isMerchantLanguage(language)) return apiError("Choose English or Telugu for this product note.", 400);
    if (!sellerContext && !(voiceNote instanceof File && voiceNote.size > 0)) return apiError("Add a voice note or editable transcript.", 400);

    const { data: existingTask } = await supabase.from(AAVA_TABLES.tasks)
      .select("id, product_id, status, result")
      .eq("task_type", "product_analysis")
      .contains("result", { idempotency_key: idempotencyKey, business_id: businessId })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingTask?.product_id) {
      if (stagedPhotoPaths.length) {
        await supabase.storage.from(AAVA_BUCKETS.originals).remove(stagedPhotoPaths);
      }
      const { data: existingProduct } = await supabase.from(AAVA_TABLES.products).select("status").eq("id", existingTask.product_id).maybeSingle();
      return NextResponse.json({
        productId: existingTask.product_id,
        productStatus: existingProduct?.status ?? "draft",
        analysisJobId: existingTask.id,
        analysisStatus: apiTaskStatus(existingTask.status),
        deduplicated: true,
      }, { status: 202 });
    }

    if (!isJsonIntake && (photos.length === 0 || photos.length > MAX_PHOTOS)) return apiError(`Upload between 1 and ${MAX_PHOTOS} product photos.`, 400);
    const voiceFileInput = voiceNote instanceof File && voiceNote.size > 0 ? voiceNote : null;
    const hasVoiceNote = Boolean(voiceFileInput);
    const voiceMimeType = voiceFileInput ? normalizeAudioMimeType(voiceFileInput.type) : undefined;
    if (!hasVoiceNote && !sellerContext) return apiError("Add a voice note or editable transcript.", 400);
    for (const photo of photos) {
      if (!PHOTO_TYPES.has(photo.type) || photo.size === 0 || photo.size > MAX_PHOTO_BYTES) return apiError(`Unsupported product photo: ${photo.name}. Use JPG, PNG or WebP under 15 MB.`, 400);
    }
    if (voiceFileInput && (!voiceMimeType || !AAVA_AUDIO_MIME_TYPES.has(voiceMimeType) || voiceFileInput.size > MAX_AUDIO_BYTES)) return apiError("Use an M4A, MP3, WAV or WebM voice note under 25 MB.", 400);
    if (!isJsonIntake) {
      const totalBytes = photos.reduce((sum, photo) => sum + photo.size, voiceFileInput?.size ?? 0);
      if (totalBytes > MAX_TOTAL_BYTES) return apiError("This legacy combined upload is too large. Use Aava's secure direct photo uploader.", 413);
    } else {
      for (const photo of stagedPhotos) {
        const { error } = await supabase.storage.from(AAVA_BUCKETS.originals).info(photo.path);
        if (error) return apiError("A photo did not finish uploading. Check your connection and try again.", 400);
      }
    }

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
    const photoCount = isJsonIntake ? stagedPhotos.length : photos.length;
    for (let index = 0; index < photoCount; index += 1) {
      const stagedPhoto = stagedPhotos[index];
      const multipartPhoto = photos[index];
      const mimeType = stagedPhoto?.mimeType ?? multipartPhoto?.type;
      if (!mimeType || !EXTENSIONS[mimeType]) throw new Error("A product photo has an unsupported type.");
      const path = `${businessId}/${product.id}/original/${String(index + 1).padStart(2, "0")}-${crypto.randomUUID()}.${EXTENSIONS[mimeType]}`;
      if (stagedPhoto) {
        const { error } = await supabase.storage.from(AAVA_BUCKETS.originals).move(stagedPhoto.path, path);
        if (error) throw error;
      } else if (multipartPhoto) {
        const { error } = await supabase.storage.from(AAVA_BUCKETS.originals).upload(path, new Uint8Array(await multipartPhoto.arrayBuffer()), { contentType: mimeType, cacheControl: "31536000", upsert: false });
        if (error) throw error;
      }
      uploaded.push({ bucket: AAVA_BUCKETS.originals, path });
      photoFiles.push({ path, mimeType: mimeType as ProductAnalysisJob["photoFiles"][number]["mimeType"] });
      imageRows.push({ product_id: product.id, url: publicObjectUrl(supabase, AAVA_BUCKETS.originals, path), image_type: "original", display_order: index });
    }
    const { error: imageError } = await supabase.from(AAVA_TABLES.images).insert(imageRows);
    if (imageError) throw imageError;

    let voiceFile: ProductAnalysisJob["voiceFile"];
    if (voiceFileInput && voiceMimeType) {
      const path = `${businessId}/${product.id}/${crypto.randomUUID()}.${EXTENSIONS[voiceMimeType]}`;
      const { error } = await supabase.storage.from(AAVA_BUCKETS.audio).upload(path, new Uint8Array(await voiceFileInput.arrayBuffer()), { contentType: voiceMimeType, cacheControl: "3600", upsert: false });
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
      if (stagedPhotoPaths.length) await cleanupClient.storage.from(AAVA_BUCKETS.originals).remove(stagedPhotoPaths);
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
