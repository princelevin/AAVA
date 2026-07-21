import { NextResponse } from "next/server";
import { z } from "zod";
import { checkGeneratedImageFidelity, generateProductImageVariant, resolveProductVisualDirection, visualStyles, writeCompleteListingContent, type BinaryImage, type ProductImageVariant } from "@/lib/openai/aava";
import { AAVA_BUCKETS, AAVA_TABLES, asTruthRecord, isAuthenticationError, requireBusinessId, mimeTypeFromPath, publicObjectUrl, requireAavaAdmin, safeTaskError, storagePathFromPublicUrl } from "@/lib/supabase/aava";

export const runtime = "nodejs";
export const maxDuration = 300;
const paramsSchema = z.object({ productId: z.string().uuid() });
const requestSchema = z.object({
  language: z.string().trim().min(2).max(40).default("en-IN"),
  tone: z.string().trim().min(3).max(160).default("premium, warm and specific"),
  quality: z.enum(["standard", "hd"]).default("hd"),
  fidelityThreshold: z.number().min(0.5).max(1).default(0.92),
  visualStyle: z.enum(["auto", ...visualStyles]).default("auto"),
});
const variants: ProductImageVariant[] = ["catalog", "lifestyle", "campaign"];
const houseStudioReferencePath = "demo/maanvi-catalog-triptych.png";
function apiError(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }
function decodeBase64(value: string) { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)); }

export async function POST(request: Request, context: { params: Promise<{ productId: string }> }) {
  let productId = "";
  let body: z.infer<typeof requestSchema>;
  try {
    [{ productId }, body] = await Promise.all([
      context.params.then((params) => paramsSchema.parse(params)),
      request.json().catch(() => ({})).then((value) => requestSchema.parse(value)),
    ]);
  } catch (error) {
    if (error instanceof z.ZodError) return apiError("Use a valid product ID and generation options.", 400);
    throw error;
  }

  const supabase = requireAavaAdmin();
  const uploadedPaths: string[] = [];
  let insertedImageIds: string[] = [];
  let taskId: string | undefined;
  let productOwned = false;
  let retryTruth: ReturnType<typeof asTruthRecord> | undefined;
  try {
    const businessId = await requireBusinessId(request);
    if (!process.env.OPENAI_API_KEY) return apiError("AI asset generation is not configured.", 503);
    const [{ data: product, error: productError }, { data: originalRows, error: imageError }] = await Promise.all([
      supabase.from(AAVA_TABLES.products).select("id, business_id, name, selling_price, truth_record").eq("id", productId).eq("business_id", businessId).maybeSingle(),
      supabase.from(AAVA_TABLES.images).select("url, display_order").eq("product_id", productId).eq("image_type", "original").order("display_order", { ascending: true }).limit(6),
    ]);
    if (productError) throw productError;
    if (imageError) throw imageError;
    if (!product) return apiError("Product not found.", 404);
    productOwned = true;
    const truth = asTruthRecord(product.truth_record);
    retryTruth = truth;
    if (!truth.analysis || truth.analysis_status !== "completed") return apiError("Complete product analysis before generating images and content.", 409);
    if (!truth.pricing) return apiError("Choose pricing before generating the complete asset set.", 409);
    if (!originalRows?.length) return apiError("This product has no original photos.", 409);

    const { data: task, error: taskError } = await supabase.from(AAVA_TABLES.tasks).insert({
      product_id: productId,
      task_type: "asset_generation",
      status: "running",
      result: { business_id: businessId, variants, requested_visual_style: body.visualStyle },
    }).select("id").single();
    if (taskError) throw taskError;
    taskId = task.id;
    const startedAt = Date.now();
    retryTruth = {
      ...truth,
      generation: {
        ...(truth.generation ?? {}),
        status: "running",
        requested_visual_style: body.visualStyle,
        started_at: new Date().toISOString(),
        error: null,
      },
    };
    await supabase.from(AAVA_TABLES.products).update({
      status: "generating",
      truth_record: retryTruth,
    }).eq("id", productId);
    const originalPhotos: BinaryImage[] = await Promise.all(originalRows.map(async (row) => {
      const path = storagePathFromPublicUrl(row.url, AAVA_BUCKETS.originals);
      const { data, error } = await supabase.storage.from(AAVA_BUCKETS.originals).download(path);
      if (error) throw error;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: mimeTypeFromPath(path) };
    }));
    const { data: houseStudioBlob, error: houseStudioError } = await supabase.storage.from(AAVA_BUCKETS.generated).download(houseStudioReferencePath);
    if (houseStudioError) console.warn("Aava house-studio reference could not be downloaded; the fixed studio prompt will be used.", houseStudioError);
    const houseStudioReference: BinaryImage | undefined = houseStudioBlob
      ? { bytes: new Uint8Array(await houseStudioBlob.arrayBuffer()), mimeType: "image/png" }
      : undefined;
    const safetyIdentifier = `aava-${businessId}`;
    const [{ content, model: textModel }, { direction, requestedStyle, model: directionModel }] = await Promise.all([
      writeCompleteListingContent({ product: truth.analysis, price: Number(product.selling_price), language: body.language, tone: body.tone, context: { safetyIdentifier } }),
      resolveProductVisualDirection({ product: truth.analysis, requestedStyle: body.visualStyle, context: { safetyIdentifier } }),
    ]);
    const generated = await Promise.all(variants.map(async (variant) => {
      let image = await generateProductImageVariant({
        product: truth.analysis!,
        variant,
        originalPhotos,
        styleReference: houseStudioReference,
        visualDirection: direction,
        quality: body.quality,
        context: { safetyIdentifier },
      });
      let bytes = decodeBase64(image.base64);
      let fidelity = await checkGeneratedImageFidelity({
        originalPhotos,
        generatedImage: { bytes, mimeType: "image/png" },
        product: truth.analysis,
        minimumScore: body.fidelityThreshold,
        context: { safetyIdentifier },
      });
      let generationAttempts = 1;

      if (!fidelity.result.passed) {
        const correctionNotes = [...fidelity.result.blocking_issues, ...fidelity.result.differences].slice(0, 8);
        image = await generateProductImageVariant({
          product: truth.analysis!,
          variant,
          originalPhotos,
          styleReference: houseStudioReference,
          visualDirection: direction,
          correctionNotes: correctionNotes.length ? correctionNotes : ["Match the exact product identity and fine garment details more closely."],
          quality: body.quality,
          context: { safetyIdentifier },
        });
        bytes = decodeBase64(image.base64);
        fidelity = await checkGeneratedImageFidelity({
          originalPhotos,
          generatedImage: { bytes, mimeType: "image/png" },
          product: truth.analysis,
          minimumScore: body.fidelityThreshold,
          context: { safetyIdentifier },
        });
        generationAttempts = 2;
      }

      return { ...image, bytes, fidelity, generationAttempts };
    }));

    const imageRows = [] as Array<Record<string, unknown>>;
    for (const [index, image] of generated.entries()) {
      const path = `${businessId}/${productId}/${image.variant}/${crypto.randomUUID()}.png`;
      const { error } = await supabase.storage.from(AAVA_BUCKETS.generated).upload(path, image.bytes, { contentType: "image/png", cacheControl: "31536000", upsert: false });
      if (error) throw error;
      uploadedPaths.push(path);
      imageRows.push({
        product_id: productId,
        url: publicObjectUrl(supabase, AAVA_BUCKETS.generated, path),
        image_type: image.variant,
        fidelity_score: image.fidelity.result.similarity_score,
        fidelity_result: {
          ...image.fidelity.result,
          model: image.fidelity.model,
          image_model: image.model,
          prompt: image.prompt,
          revised_prompt: image.revisedPrompt,
          source_photo_count: image.sourcePhotoCount,
          house_studio_reference: houseStudioReference ? houseStudioReferencePath : "prompt_fallback",
          generation_attempts: image.generationAttempts,
          visual_style: direction.style,
          visual_direction: direction,
        },
        fidelity_passed: image.fidelity.result.passed,
        rejection_reason: null,
        display_order: index,
      });
    }

    const { data: previousGenerated } = await supabase.from(AAVA_TABLES.images).select("id, url").eq("product_id", productId).neq("image_type", "original");
    const { data: storedImages, error: insertError } = await supabase.from(AAVA_TABLES.images).insert(imageRows).select("id, url, image_type, fidelity_score, fidelity_result, fidelity_passed, rejection_reason, display_order");
    if (insertError) throw insertError;
    insertedImageIds = storedImages.map((image) => image.id);

    const primaryCaption = content.instagram_captions.find((caption) => caption.angle === "sales") ?? content.instagram_captions[0];
    const hashtags = [...new Set(content.instagram_captions.flatMap((caption) => caption.hashtags))].slice(0, 20);
    const createdAt = new Date().toISOString();
    const textAssets = { ...content, short_caption: primaryCaption?.caption ?? null, hashtags, model: textModel, tone: body.tone, created_at: createdAt };
    const { error: productUpdateError } = await supabase.from(AAVA_TABLES.products).update({
      name: content.title,
      text_assets: textAssets,
      suggested_keywords: hashtags.map((tag) => tag.replace(/^#/, "")),
      status: "pending_approval",
      truth_record: {
        ...truth,
        generation: {
          status: "completed",
          created_at: createdAt,
          text_model: textModel,
          image_model: generated[0]?.model,
          direction_model: directionModel,
          fidelity_model: generated[0]?.fidelity.model,
          fidelity_threshold: body.fidelityThreshold,
          requested_visual_style: requestedStyle,
          resolved_visual_style: direction.style,
          visual_style_reason: direction.reason,
          visual_direction: direction,
          source_photo_count: originalPhotos.length,
          generation_attempts: Object.fromEntries(generated.map((image) => [image.variant, image.generationAttempts])),
        },
      },
    }).eq("id", productId);
    if (productUpdateError) throw productUpdateError;
    if (previousGenerated?.length) {
      const oldPaths = previousGenerated.flatMap((row) => { try { return [storagePathFromPublicUrl(row.url, AAVA_BUCKETS.generated)]; } catch { return []; } });
      await supabase.from(AAVA_TABLES.images).delete().in("id", previousGenerated.map((row) => row.id));
      if (oldPaths.length) await supabase.storage.from(AAVA_BUCKETS.generated).remove(oldPaths);
    }
    await supabase.from(AAVA_TABLES.tasks).update({ status: "done", duration_ms: Date.now() - startedAt, result: { business_id: businessId, image_ids: storedImages.map((image) => image.id), text_assets: textAssets, requested_visual_style: requestedStyle, resolved_visual_style: direction.style, completed_at: createdAt } }).eq("id", task.id);
    return NextResponse.json({
      productId, analysisId: productId, analysisVersion: 1, listingVersionId: productId, listingVersion: 1, status: "pending",
      models: { image: generated[0]?.model, fidelity: generated[0]?.fidelity.model, text: textModel, direction: directionModel },
      visualDirection: { requestedStyle, ...direction },
      images: storedImages.map((image) => ({ id: image.id, type: image.image_type, imageUrl: image.url, reviewStatus: "pending", fidelity: { status: image.fidelity_passed ? "passed" : "flagged", flagged: !image.fidelity_passed, score: image.fidelity_score, report: image.fidelity_result } })),
      flaggedImageCount: storedImages.filter((image) => !image.fidelity_passed).length,
    }, { status: 201 });
  } catch (error) {
    console.error("Aava product asset generation failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to generate product assets.", 401);
    if (uploadedPaths.length) await supabase.storage.from(AAVA_BUCKETS.generated).remove(uploadedPaths);
    if (insertedImageIds.length) await supabase.from(AAVA_TABLES.images).delete().in("id", insertedImageIds);
    const taskError = safeTaskError(error);
    if (taskId) await supabase.from(AAVA_TABLES.tasks).update({ status: "failed", error: taskError }).eq("id", taskId);
    if (productOwned) {
      await supabase.from(AAVA_TABLES.products).update({
        status: "pricing",
        ...(retryTruth ? {
          truth_record: {
            ...retryTruth,
            generation: {
              ...(retryTruth.generation ?? {}),
              status: "failed",
              error: taskError,
              failed_at: new Date().toISOString(),
            },
          },
        } : {}),
      }).eq("id", productId);
    }
    if (error instanceof z.ZodError) return apiError("Aava's photography direction was too detailed to use safely. Your photos and selected style are saved—tap Continue to retry.", 502);
    return apiError("Aava could not generate the complete asset set.", 502);
  }
}
