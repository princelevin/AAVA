import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkGeneratedImageFidelity,
  generateProductImageVariant,
  writeCompleteListingContent,
  type BinaryImage,
  type ProductImageVariant,
} from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 300;

const paramsSchema = z.object({ productId: z.string().uuid() });
const requestSchema = z.object({
  language: z.string().trim().min(2).max(40).default("en-IN"),
  tone: z.string().trim().min(3).max(160).default("premium, warm and specific"),
  quality: z.enum(["standard", "hd"]).default("hd"),
  fidelityThreshold: z.number().min(0.5).max(1).default(0.82),
});

const imageVariants: ProductImageVariant[] = ["catalog", "lifestyle", "campaign"];
const mediaKinds: Record<ProductImageVariant, "catalog_image" | "lifestyle_image" | "campaign_image"> = {
  catalog: "catalog_image",
  lifestyle: "lifestyle_image",
  campaign: "campaign_image",
};
const supportedImageTypes = new Set<BinaryImage["mimeType"]>(["image/jpeg", "image/png", "image/webp"]);

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isSupportedImageType(value: string | null): value is BinaryImage["mimeType"] {
  return value !== null && supportedImageTypes.has(value as BinaryImage["mimeType"]);
}

function decodeBase64(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  const uploadedPaths: string[] = [];
  let insertedMediaIds: string[] = [];
  let listingVersionId: string | undefined;
  let previousCurrentListingId: string | undefined;

  try {
    const [{ productId }, body] = await Promise.all([
      context.params.then((params) => paramsSchema.parse(params)),
      request.json().catch(() => ({})).then((value) => requestSchema.parse(value)),
    ]);

    const supabase = await createClient();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const sellerId = claimsData?.claims?.sub;
    if (claimsError || !sellerId) return apiError("Sign in before generating product assets.", 401);

    const admin = createAdminClient();
    if (!admin || !process.env.OPENAI_API_KEY) return apiError("AI asset generation is not configured.", 503);

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, seller_id, title, price, status")
      .eq("id", productId)
      .eq("seller_id", sellerId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return apiError("Product not found.", 404);

    const [{ data: analysis, error: analysisError }, { data: mediaRows, error: mediaError }] = await Promise.all([
      admin.from("product_ai_analyses")
        .select("id, version, status, review_status, raw_response")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
      supabase.from("product_media")
        .select("storage_bucket, storage_path, mime_type, sort_order")
        .eq("product_id", productId)
        .eq("origin", "merchant_upload")
        .eq("kind", "product_photo")
        .order("sort_order", { ascending: true })
        .limit(6),
    ]);
    if (analysisError) throw analysisError;
    if (mediaError) throw mediaError;
    if (!analysis || analysis.status !== "completed" || analysis.review_status === "rejected") {
      return apiError("Complete product analysis before generating images and content.", 409);
    }

    const usableMedia = (mediaRows ?? []).filter((media) => isSupportedImageType(media.mime_type));
    if (usableMedia.length === 0) return apiError("This product has no supported original photos.", 409);

    const originalPhotos: BinaryImage[] = await Promise.all(usableMedia.map(async (media) => {
      const { data, error } = await admin.storage.from(media.storage_bucket).download(media.storage_path);
      if (error) throw error;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: media.mime_type };
    }));

    const productUnderstanding = analysis.raw_response && Object.keys(analysis.raw_response).length > 0
      ? analysis.raw_response
      : { title: product.title };
    const safetyIdentifier = `aava-${sellerId}`;

    const [{ content, model: textModel }, generatedImages] = await Promise.all([
      writeCompleteListingContent({
        product: productUnderstanding,
        price: product.price,
        language: body.language,
        tone: body.tone,
        context: { safetyIdentifier },
      }),
      Promise.all(imageVariants.map((variant) => generateProductImageVariant({
        product: productUnderstanding,
        variant,
        quality: body.quality,
        context: { safetyIdentifier },
      }))),
    ]);

    const generatedWithBytes = generatedImages.map((image) => ({
      ...image,
      bytes: decodeBase64(image.base64),
    }));

    const fidelityChecks: Awaited<ReturnType<typeof checkGeneratedImageFidelity>>[] = [];
    for (const image of generatedWithBytes) {
      fidelityChecks.push(await checkGeneratedImageFidelity({
        originalPhotos,
        generatedImage: { bytes: image.bytes, mimeType: "image/png" },
        product: productUnderstanding,
        minimumScore: body.fidelityThreshold,
        context: { safetyIdentifier },
      }));
    }

    const storedImages = await Promise.all(generatedWithBytes.map(async (image, index) => {
      const path = `${sellerId}/${productId}/generated/${image.variant}/${crypto.randomUUID()}.png`;
      const { error } = await admin.storage.from("product-media").upload(path, image.bytes, {
        contentType: "image/png",
        cacheControl: "31536000",
        upsert: false,
      });
      if (error) throw error;
      uploadedPaths.push(path);

      return {
        image,
        path,
        fidelity: fidelityChecks[index].result,
        fidelityModel: fidelityChecks[index].model,
      };
    }));

    const [latestListingResult, currentListingResult] = await Promise.all([
      admin.from("product_listing_versions")
        .select("version")
        .eq("product_id", productId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin.from("product_listing_versions")
        .select("id")
        .eq("product_id", productId)
        .eq("is_current", true)
        .maybeSingle(),
    ]);
    if (latestListingResult.error) throw latestListingResult.error;
    if (currentListingResult.error) throw currentListingResult.error;
    const latestListing = latestListingResult.data;
    previousCurrentListingId = currentListingResult.data?.id;
    const nextListingVersion = (latestListing?.version ?? 0) + 1;

    const primaryCaption = content.instagram_captions.find((caption) => caption.angle === "sales")
      ?? content.instagram_captions[0];
    const hashtags = [...new Set(content.instagram_captions.flatMap((caption) => caption.hashtags))].slice(0, 20);

    const { data: listingVersion, error: listingError } = await admin.from("product_listing_versions").insert({
      product_id: productId,
      analysis_id: analysis.id,
      version: nextListingVersion,
      language: body.language,
      title: content.title,
      short_description: content.short_description,
      description: content.long_description,
      short_caption: primaryCaption.caption,
      instagram_captions: content.instagram_captions,
      alt_text: content.image_alt_texts.catalog,
      hashtags,
      image_prompt: generatedImages.map((image) => `${image.variant}: ${image.prompt}`).join("\n\n"),
      model: textModel,
      prompt_version: "complete-listing-content-v1",
      generation_metadata: {
        tone: body.tone,
        highlights: content.highlights,
        source_analysis_version: analysis.version,
      },
      review_status: "pending",
      is_current: true,
    }).select("id").single();
    if (listingError) {
      if (listingError.code === "23505") throw new Error("A newer listing version was created. Please retry.");
      throw listingError;
    }
    listingVersionId = listingVersion.id;

    const mediaPayload = storedImages.map(({ image, path, fidelity, fidelityModel }, index) => ({
      product_id: productId,
      origin: "ai_generated",
      kind: mediaKinds[image.variant],
      storage_bucket: "product-media",
      storage_path: path,
      mime_type: "image/png",
      byte_size: image.bytes.byteLength,
      width: 1024,
      height: 1792,
      sort_order: index,
      is_primary: false,
      alt_text: content.image_alt_texts[image.variant],
      ai_model: image.model,
      ai_prompt: image.prompt,
      fidelity_status: fidelity.passed ? "passed" : "flagged",
      fidelity_score: fidelity.similarity_score,
      fidelity_report: fidelity,
      generation_metadata: {
        variant: image.variant,
        revised_prompt: image.revisedPrompt,
        quality: body.quality,
        fidelity_model: fidelityModel,
        fidelity_threshold: body.fidelityThreshold,
        source_analysis_id: analysis.id,
        source_analysis_version: analysis.version,
        listing_version_id: listingVersion.id,
      },
      review_status: "pending",
    }));

    const { data: media, error: mediaInsertError } = await admin.from("product_media")
      .insert(mediaPayload)
      .select("id, kind, storage_bucket, storage_path, fidelity_status, fidelity_score, fidelity_report, review_status");
    if (mediaInsertError) throw mediaInsertError;
    insertedMediaIds = media.map((item) => item.id);

    const images = await Promise.all(media.map(async (item) => {
      const { data, error } = await admin.storage.from(item.storage_bucket).createSignedUrl(item.storage_path, 60 * 60);
      if (error) throw error;
      return {
        id: item.id,
        type: item.kind.replace("_image", ""),
        imageUrl: data.signedUrl,
        reviewStatus: item.review_status,
        fidelity: {
          status: item.fidelity_status,
          flagged: item.fidelity_status === "flagged",
          score: item.fidelity_score,
          report: item.fidelity_report,
        },
      };
    }));

    return NextResponse.json({
      productId,
      analysisId: analysis.id,
      analysisVersion: analysis.version,
      listingVersionId: listingVersion.id,
      listingVersion: nextListingVersion,
      status: "pending",
      models: {
        image: generatedImages[0].model,
        fidelity: fidelityChecks[0].model,
        text: textModel,
      },
      content,
      images,
      flaggedImageCount: images.filter((image) => image.fidelity.flagged).length,
    }, { status: 201 });
  } catch (error) {
    console.error("Aava product asset generation failed", error);
    const admin = createAdminClient();
    if (admin) {
      if (insertedMediaIds.length > 0) {
        await admin.from("product_media").delete().in("id", insertedMediaIds);
      }
      if (listingVersionId) {
        await admin.from("product_listing_versions").delete().eq("id", listingVersionId);
      }
      if (previousCurrentListingId) {
        await admin.from("product_listing_versions").update({ is_current: true }).eq("id", previousCurrentListingId);
      }
      if (uploadedPaths.length > 0) {
        await admin.storage.from("product-media").remove(uploadedPaths);
      }
    }

    if (error instanceof z.ZodError) {
      return apiError("Use a valid product ID and generation options.", 400);
    }
    if (error instanceof Error && error.message.includes("newer listing version")) {
      return apiError("A newer listing version was created. Please retry.", 409);
    }
    return apiError("Aava could not generate the complete asset set.", 502);
  }
}
