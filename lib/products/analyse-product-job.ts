import { analyseProduct, type BinaryImage } from "@/lib/openai/aava";
import { openAIModels } from "@/lib/openai";
import { createAdminClient } from "@/lib/supabase/admin";

export type ProductAnalysisJob = {
  jobId: string;
  productId: string;
  sellerId: string;
  analysisId: string;
  voiceNoteId?: string;
  photoFiles: Array<{ path: string; mimeType: BinaryImage["mimeType"] }>;
  voiceFile?: { path: string; mimeType: string };
  sellerContext?: string;
};

function safeErrorMessage(error: unknown) {
  return error instanceof Error
    ? error.message.slice(0, 1_000)
    : "Unknown background analysis error";
}

export async function runProductAnalysisJob(job: ProductAnalysisJob) {
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Supabase service role is not configured");

  const { data: currentJob } = await supabase
    .from("product_ingestion_jobs")
    .select("status, attempts")
    .eq("id", job.jobId)
    .single();

  if (currentJob?.status === "completed") return;

  await supabase.from("product_ingestion_jobs").update({
    status: "running",
    attempts: (currentJob?.attempts ?? 0) + 1,
    started_at: new Date().toISOString(),
    completed_at: null,
    error_message: null,
  }).eq("id", job.jobId);

  try {
    const photos: BinaryImage[] = await Promise.all(job.photoFiles.map(async (photo) => {
      const { data, error } = await supabase.storage.from("product-media").download(photo.path);
      if (error) throw error;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: photo.mimeType };
    }));

    let voiceNote: File | undefined;
    if (job.voiceFile) {
      const { data: voiceBlob, error: voiceDownloadError } = await supabase.storage
        .from("product-audio")
        .download(job.voiceFile.path);
      if (voiceDownloadError) throw voiceDownloadError;

      voiceNote = new File(
        [await voiceBlob.arrayBuffer()],
        `merchant-voice-note.${job.voiceFile.path.split(".").pop() ?? "webm"}`,
        { type: job.voiceFile.mimeType },
      );
    }

    const { analysis, transcript, model } = await analyseProduct({
      photos,
      voiceNote,
      merchantContext: job.sellerContext,
      context: { safetyIdentifier: `aava-${job.sellerId}` },
    });

    const completedAt = new Date().toISOString();

    if (job.voiceNoteId) {
      const { error: voiceUpdateError } = await supabase.from("product_voice_notes").update({
        transcript,
        transcription_model: openAIModels.transcription,
        transcription_status: "completed",
        error_message: null,
      }).eq("id", job.voiceNoteId);
      if (voiceUpdateError) throw voiceUpdateError;
    }

    const { error: analysisUpdateError } = await supabase.from("product_ai_analyses").update({
      status: "completed",
      category: analysis.category,
      subcategory: analysis.subcategory,
      fabric: analysis.fabric,
      fabric_confidence: analysis.confidence_scores.fabric,
      primary_color: analysis.color,
      colors: analysis.colors,
      color_confidence: analysis.confidence_scores.color,
      occasions: analysis.occasions,
      occasion_reasoning: analysis.occasion_reasoning,
      styles: analysis.styles,
      pattern: analysis.pattern,
      weave: analysis.weave,
      embellishments: analysis.embellishments,
      work_technique: analysis.work,
      silhouette: analysis.silhouette,
      care_instructions: analysis.care_instructions,
      selling_points: analysis.selling_points,
      target_customer: analysis.target_customer,
      product_attributes: { image_prompt: analysis.image_prompt },
      confidence_scores: analysis.confidence_scores,
      raw_response: analysis,
      source_voice_transcript: transcript || null,
      seller_context: job.sellerContext ?? null,
      completed_at: completedAt,
      error_message: null,
    }).eq("id", job.analysisId);
    if (analysisUpdateError) throw analysisUpdateError;

    const { error: listingError } = await supabase.from("product_listing_versions").upsert({
      product_id: job.productId,
      analysis_id: job.analysisId,
      version: 1,
      language: "en-IN",
      title: analysis.title,
      description: analysis.description,
      short_caption: analysis.short_caption,
      alt_text: `${analysis.title} in ${analysis.color}`,
      hashtags: analysis.hashtags,
      image_prompt: analysis.image_prompt,
      model,
      prompt_version: "product-analysis-v1",
    }, { onConflict: "product_id,version" });
    if (listingError) throw listingError;

    const { error: pricingError } = await supabase.from("product_price_versions").upsert({
      product_id: job.productId,
      analysis_id: job.analysisId,
      version: 1,
      source: "ai_suggestion",
      currency: "INR",
      suggested_min: analysis.price_suggestion.min,
      suggested_max: analysis.price_suggestion.max,
      recommended_price: analysis.price_suggestion.recommended,
      rationale: analysis.price_suggestion.rationale,
      confidence: analysis.price_suggestion.confidence,
    }, { onConflict: "product_id,version" });
    if (pricingError) throw pricingError;

    const { error: productUpdateError } = await supabase.from("products").update({
      title: analysis.title,
      category: analysis.category,
      fabric: analysis.fabric,
      color: analysis.color,
      work: analysis.work,
      occasions: analysis.occasions,
      description: analysis.description,
      short_caption: analysis.short_caption,
      hashtags: analysis.hashtags,
      price_min: analysis.price_suggestion.min,
      price_max: analysis.price_suggestion.max,
      price: analysis.price_suggestion.recommended,
      pricing_rationale: analysis.price_suggestion.rationale,
      ai_confidence: analysis.confidence_scores.overall,
      ai_analysis: analysis,
    }).eq("id", job.productId);
    if (productUpdateError) throw productUpdateError;

    const { error: completionError } = await supabase.from("product_ingestion_jobs").update({
      status: "completed",
      completed_at: completedAt,
      error_message: null,
    }).eq("id", job.jobId);
    if (completionError) throw completionError;
  } catch (error) {
    const errorMessage = safeErrorMessage(error);
    const completedAt = new Date().toISOString();

    const failureUpdates = [
      supabase.from("product_ai_analyses").update({
        status: "failed",
        error_message: errorMessage,
      }).eq("id", job.analysisId),
      supabase.from("product_ingestion_jobs").update({
        status: "failed",
        completed_at: completedAt,
        error_message: errorMessage,
      }).eq("id", job.jobId),
    ];
    if (job.voiceNoteId) {
      failureUpdates.push(supabase.from("product_voice_notes").update({
        transcription_status: "failed",
        error_message: errorMessage,
      }).eq("id", job.voiceNoteId));
    }
    await Promise.all(failureUpdates);

    console.error("Aava product analysis job failed", { jobId: job.jobId, productId: job.productId, error });
  }
}
