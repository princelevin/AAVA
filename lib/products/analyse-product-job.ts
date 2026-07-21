import { analyseProduct, type BinaryImage } from "@/lib/openai/aava";
import type { MerchantLanguage } from "@/lib/language";
import { AAVA_BUCKETS, AAVA_TABLES, asRecord, asTruthRecord, requireAavaAdmin, safeTaskError } from "@/lib/supabase/aava";

export type ProductAnalysisJob = {
  jobId: string;
  productId: string;
  businessId: string;
  photoFiles: Array<{ path: string; mimeType: BinaryImage["mimeType"] }>;
  voiceFile?: { path: string; mimeType: string };
  language: MerchantLanguage;
  sellerContext?: string;
  idempotencyKey: string;
};

export async function runProductAnalysisJob(job: ProductAnalysisJob) {
  const supabase = requireAavaAdmin();
  const sellerContext = job.sellerContext?.trim() || undefined;
  const { data: currentTask } = await supabase.from(AAVA_TABLES.tasks)
    .select("status, result")
    .eq("id", job.jobId)
    .single();
  if (currentTask?.status === "done") return;

  const startedAt = Date.now();
  const inputResult = {
    ...asRecord(currentTask?.result),
    idempotency_key: job.idempotencyKey,
    business_id: job.businessId,
    photo_paths: job.photoFiles,
    audio_path: job.voiceFile?.path ?? null,
    audio_mime_type: job.voiceFile?.mimeType ?? null,
    language: job.language,
    seller_context: sellerContext ?? null,
    transcription_source: sellerContext ? "merchant_edited" : job.voiceFile ? "audio_fallback" : "none",
  };
  await supabase.from(AAVA_TABLES.tasks).update({ status: "running", error: null, result: inputResult }).eq("id", job.jobId);

  try {
    const photos: BinaryImage[] = await Promise.all(job.photoFiles.map(async (photo) => {
      const { data, error } = await supabase.storage.from(AAVA_BUCKETS.originals).download(photo.path);
      if (error) throw error;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: photo.mimeType };
    }));

    let voiceNote: File | undefined;
    if (job.voiceFile && !sellerContext) {
      const { data, error } = await supabase.storage.from(AAVA_BUCKETS.audio).download(job.voiceFile.path);
      if (error) throw error;
      voiceNote = new File([await data.arrayBuffer()], `merchant-note.${job.voiceFile.path.split(".").pop() ?? "webm"}`, { type: job.voiceFile.mimeType });
    }

    const { analysis, transcript, model } = await analyseProduct({
      photos,
      voiceNote,
      transcriptionLanguage: job.language,
      merchantContext: sellerContext,
      context: { safetyIdentifier: `aava-${job.businessId}` },
    });
    const effectiveTranscript = sellerContext ?? transcript;
    const completedAt = new Date().toISOString();

    const { data: product, error: productReadError } = await supabase.from(AAVA_TABLES.products)
      .select("truth_record")
      .eq("id", job.productId)
      .single();
    if (productReadError) throw productReadError;
    const truthRecord = asTruthRecord(product.truth_record);
    const textAssets = {
      language: "en-IN",
      title: analysis.title,
      short_description: analysis.short_caption,
      long_description: analysis.description,
      highlights: analysis.selling_points,
      instagram_captions: [],
      image_alt_texts: {
        catalog: `${analysis.title} in ${analysis.color}`,
        lifestyle: `${analysis.title} styled for ${analysis.occasions[0] ?? "an occasion"}`,
        campaign: `Editorial view of ${analysis.title}`,
      },
      short_caption: analysis.short_caption,
      hashtags: analysis.hashtags,
      model,
      created_at: completedAt,
    };

    const { error: productUpdateError } = await supabase.from(AAVA_TABLES.products).update({
      name: analysis.title,
      category: analysis.category,
      selling_price: analysis.price_suggestion.recommended,
      status: "clarifying",
      merchant_note: effectiveTranscript || null,
      truth_record: {
        ...truthRecord,
        analysis_status: "completed",
        analysis,
        transcript: effectiveTranscript,
        source_language: job.language,
        seller_context: sellerContext ?? "",
        analysis_model: model,
        analysis_completed_at: completedAt,
        error: null,
      },
      text_assets: textAssets,
      suggested_keywords: analysis.hashtags.map((tag) => tag.replace(/^#/, "")),
    }).eq("id", job.productId);
    if (productUpdateError) throw productUpdateError;

    const { error: taskUpdateError } = await supabase.from(AAVA_TABLES.tasks).update({
      status: "done",
      duration_ms: Date.now() - startedAt,
      error: null,
      result: { ...inputResult, analysis, transcript: effectiveTranscript, model, completed_at: completedAt },
    }).eq("id", job.jobId);
    if (taskUpdateError) throw taskUpdateError;
  } catch (error) {
    const message = safeTaskError(error);
    const { data: product } = await supabase.from(AAVA_TABLES.products).select("truth_record").eq("id", job.productId).maybeSingle();
    await Promise.all([
      supabase.from(AAVA_TABLES.products).update({
        status: "draft",
        truth_record: { ...asTruthRecord(product?.truth_record), analysis_status: "failed", error: message },
      }).eq("id", job.productId),
      supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: message, duration_ms: Date.now() - startedAt, result: inputResult }).eq("id", job.jobId),
    ]);
    console.error("Aava product analysis task failed", { jobId: job.jobId, productId: job.productId, error });
  }
}
