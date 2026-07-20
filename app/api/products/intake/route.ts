import { after, NextResponse } from "next/server";
import { openAIModels } from "@/lib/openai";
import { runProductAnalysisJob, type ProductAnalysisJob } from "@/lib/products/analyse-product-job";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const AUDIO_TYPES = new Set([
  "audio/m4a",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-m4a",
  "audio/x-wav",
  "audio/webm",
  "video/webm",
]);

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/m4a": "m4a",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-m4a": "m4a",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "video/webm": "webm",
};

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  let productId: string | undefined;
  const uploadedObjects: Array<{ bucket: "product-media" | "product-audio"; path: string }> = [];

  try {
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in before creating a product.", 401);

    if (!createAdminClient()) {
      return apiError("Supabase background processing is not configured.", 503);
    }
    if (!process.env.OPENAI_API_KEY) {
      return apiError("OpenAI background analysis is not configured.", 503);
    }

    const { data: sellerProfile } = await supabase
      .from("seller_profiles")
      .select("id")
      .eq("id", sellerId)
      .maybeSingle();
    if (!sellerProfile) return apiError("Complete merchant onboarding before adding products.", 409);

    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    if (idempotencyKey.length > 128) return apiError("Idempotency-Key must be 128 characters or fewer.", 400);

    const { data: existingProduct } = await supabase
      .from("products")
      .select("id, status")
      .eq("seller_id", sellerId)
      .eq("intake_request_id", idempotencyKey)
      .maybeSingle();

    if (existingProduct) {
      const { data: existingJob } = await supabase
        .from("product_ingestion_jobs")
        .select("id, status")
        .eq("product_id", existingProduct.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      return NextResponse.json({
        productId: existingProduct.id,
        productStatus: existingProduct.status,
        analysisJobId: existingJob?.id ?? null,
        analysisStatus: existingJob?.status ?? "preparing",
        deduplicated: true,
      }, { status: 202 });
    }

    const formData = await request.formData();
    const photos = formData.getAll("photos").filter((value): value is File => value instanceof File);
    const voiceNote = formData.get("voiceNote");
    const sellerContext = String(formData.get("sellerContext") ?? "").trim().slice(0, 4_000);

    if (photos.length === 0 || photos.length > MAX_PHOTOS) {
      return apiError(`Upload between 1 and ${MAX_PHOTOS} product photos.`, 400);
    }
    const hasVoiceNote = voiceNote instanceof File && voiceNote.size > 0;
    if (!hasVoiceNote && !sellerContext) return apiError("Add a voice note or type a product description.", 400);

    for (const photo of photos) {
      if (!PHOTO_TYPES.has(photo.type) || photo.size === 0 || photo.size > MAX_PHOTO_BYTES) {
        return apiError(`Unsupported product photo: ${photo.name}. Use JPG, PNG or WebP under 15 MB.`, 400);
      }
    }
    if (hasVoiceNote && (!AUDIO_TYPES.has(voiceNote.type) || voiceNote.size > MAX_AUDIO_BYTES)) {
      return apiError("Use an M4A, MP3, WAV or WebM voice note under 25 MB.", 400);
    }
    const totalBytes = photos.reduce((sum, photo) => sum + photo.size, hasVoiceNote ? voiceNote.size : 0);
    if (totalBytes > MAX_TOTAL_BYTES) return apiError("The combined upload must be smaller than 80 MB.", 413);

    const { data: product, error: productError } = await supabase.from("products").insert({
      seller_id: sellerId,
      title: "Untitled product",
      category: "other",
      price: null,
      status: "draft",
      intake_request_id: idempotencyKey,
      ai_analysis: { ingestion_status: "uploading" },
    }).select("id, status, created_at").single();

    if (productError) {
      if (productError.code === "23505") {
        const { data: duplicate } = await supabase
          .from("products")
          .select("id, status")
          .eq("seller_id", sellerId)
          .eq("intake_request_id", idempotencyKey)
          .single();
        return NextResponse.json({
          productId: duplicate?.id ?? null,
          productStatus: duplicate?.status ?? "draft",
          analysisStatus: "preparing",
          deduplicated: true,
        }, { status: 202 });
      }
      throw productError;
    }
    productId = product.id;

    const photoFiles: ProductAnalysisJob["photoFiles"] = [];
    for (const [index, photo] of photos.entries()) {
      const path = `${sellerId}/${product.id}/original/${String(index + 1).padStart(2, "0")}-${crypto.randomUUID()}.${EXTENSIONS[photo.type]}`;
      const { error } = await supabase.storage.from("product-media").upload(path, new Uint8Array(await photo.arrayBuffer()), {
        contentType: photo.type,
        cacheControl: "31536000",
        upsert: false,
      });
      if (error) throw error;
      uploadedObjects.push({ bucket: "product-media", path });
      photoFiles.push({ path, mimeType: photo.type as ProductAnalysisJob["photoFiles"][number]["mimeType"] });
    }

    let voicePath: string | undefined;
    if (hasVoiceNote) {
      voicePath = `${sellerId}/${product.id}/voice/${crypto.randomUUID()}.${EXTENSIONS[voiceNote.type]}`;
      const { error: voiceUploadError } = await supabase.storage.from("product-audio").upload(
        voicePath,
        new Uint8Array(await voiceNote.arrayBuffer()),
        { contentType: voiceNote.type, cacheControl: "3600", upsert: false },
      );
      if (voiceUploadError) throw voiceUploadError;
      uploadedObjects.push({ bucket: "product-audio", path: voicePath });
    }

    const { error: mediaError } = await supabase.from("product_media").insert(photoFiles.map((photo, index) => ({
      product_id: product.id,
      origin: "merchant_upload",
      kind: "product_photo",
      storage_bucket: "product-media",
      storage_path: photo.path,
      mime_type: photo.mimeType,
      byte_size: photos[index].size,
      sort_order: index,
      is_primary: index === 0,
      review_status: null,
    })));
    if (mediaError) throw mediaError;

    let voiceNoteId: string | undefined;
    if (hasVoiceNote && voicePath) {
      const { data: voiceRow, error: voiceRowError } = await supabase.from("product_voice_notes").insert({
        product_id: product.id,
        storage_bucket: "product-audio",
        storage_path: voicePath,
        mime_type: voiceNote.type,
        byte_size: voiceNote.size,
        transcription_model: openAIModels.transcription,
        transcription_status: "processing",
      }).select("id").single();
      if (voiceRowError) throw voiceRowError;
      voiceNoteId = voiceRow.id;
    }

    const { data: analysisRow, error: analysisRowError } = await supabase.from("product_ai_analyses").insert({
      product_id: product.id,
      version: 1,
      status: "processing",
      model: openAIModels.vision,
      prompt_version: "product-analysis-v1",
      seller_context: sellerContext || null,
      review_status: "pending",
      is_current: true,
    }).select("id").single();
    if (analysisRowError) throw analysisRowError;

    const { data: jobRow, error: jobError } = await supabase.from("product_ingestion_jobs").insert({
      product_id: product.id,
      seller_id: sellerId,
      analysis_id: analysisRow.id,
      voice_note_id: voiceNoteId ?? null,
      idempotency_key: idempotencyKey,
      status: "queued",
    }).select("id, status").single();
    if (jobError) throw jobError;

    const { error: productUpdateError } = await supabase.from("products").update({
      original_image_path: photoFiles[0].path,
      ai_analysis: { ingestion_status: "queued", job_id: jobRow.id },
    }).eq("id", product.id);
    if (productUpdateError) throw productUpdateError;

    after(() => runProductAnalysisJob({
      jobId: jobRow.id,
      productId: product.id,
      sellerId,
      analysisId: analysisRow.id,
      voiceNoteId,
      photoFiles,
      voiceFile: hasVoiceNote && voicePath ? { path: voicePath, mimeType: voiceNote.type } : undefined,
      sellerContext: sellerContext || undefined,
    }));

    return NextResponse.json({
      productId: product.id,
      productStatus: "draft",
      analysisJobId: jobRow.id,
      analysisStatus: jobRow.status,
      idempotencyKey,
    }, { status: 202 });
  } catch (error) {
    console.error("Aava product intake failed", { productId, error });

    try {
      const supabase = await createClient();
      await Promise.all(
        ["product-media", "product-audio"].map(async (bucket) => {
          const paths = uploadedObjects.filter((object) => object.bucket === bucket).map((object) => object.path);
          if (paths.length) await supabase.storage.from(bucket).remove(paths);
        }),
      );
      if (productId) await supabase.from("products").delete().eq("id", productId);
    } catch (cleanupError) {
      console.error("Aava product intake cleanup failed", { productId, cleanupError });
    }

    return apiError("Aava could not save this product. Please try again.", 500);
  }
}

export async function GET(request: Request) {
  try {
    const jobId = new URL(request.url).searchParams.get("jobId");
    if (!jobId) return apiError("jobId is required.", 400);

    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    if (claimsError || !claimsData?.claims?.sub) return apiError("Sign in to view analysis status.", 401);

    const { data, error } = await supabase.from("product_ingestion_jobs")
      .select("id, product_id, analysis_id, status, attempts, error_message, created_at, started_at, completed_at")
      .eq("id", jobId)
      .single();

    if (error || !data) return apiError("Analysis job not found.", 404);
    return NextResponse.json({ job: data });
  } catch (error) {
    console.error("Aava product job lookup failed", error);
    return apiError("Aava could not load this analysis job.", 500);
  }
}
