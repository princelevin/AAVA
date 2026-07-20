import { NextResponse } from "next/server";
import { getOpenAI, openAIModels } from "@/lib/openai";
import { productAnalysisJsonSchema, productAnalysisSchema } from "@/lib/ai/product";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const images = formData.getAll("images").filter((value): value is File => value instanceof File);
    const voiceNote = String(formData.get("voiceNote") ?? "").slice(0, 4000);
    const sellerContext = String(formData.get("sellerContext") ?? "").slice(0, 2000);

    if (images.length === 0) {
      return NextResponse.json({ error: "Add at least one product photo." }, { status: 400 });
    }

    if (images.length > 6) {
      return NextResponse.json({ error: "A maximum of six photos is supported." }, { status: 400 });
    }

    for (const image of images) {
      if (!ACCEPTED_IMAGE_TYPES.has(image.type) || image.size > MAX_IMAGE_BYTES) {
        return NextResponse.json({ error: `Unsupported image: ${image.name}` }, { status: 400 });
      }
    }

    const imageInputs = await Promise.all(
      images.map(async (image) => ({
        type: "input_image" as const,
        detail: "high" as const,
        image_url: `data:${image.type};base64,${arrayBufferToBase64(await image.arrayBuffer())}`,
      })),
    );

    const prompt = [
      "You are Aava, an expert commerce operator for small Indian fashion sellers.",
      "Inspect the supplied product photos carefully. Identify only details visible in the photos or explicitly provided by the seller.",
      "Return a detailed structured understanding covering all visible colors, fabric, occasion, style, pattern, weave, embellishments, silhouette and safe care guidance. Use null for details that cannot be verified and lower the relevant confidence score instead of guessing.",
      "Write warm, premium, accurate ecommerce copy in Indian English. Never invent a weave, artisan, region, fabric composition, or certification.",
      "Suggest a price range in INR. Treat it as a recommendation, not a verified market valuation, and explain the visible cues and seller context used.",
      "Create a catalog-image prompt that preserves the exact garment, color, embroidery, print, border, and silhouette while improving the background and lighting.",
      voiceNote ? `Seller voice note transcript: ${voiceNote}` : "No voice note was supplied.",
      sellerContext ? `Additional seller context: ${sellerContext}` : "No additional seller context was supplied.",
    ].join("\n\n");

    const response = await getOpenAI().responses.create({
      model: openAIModels.vision,
      reasoning: { effort: "low" },
      safety_identifier: request.headers.get("x-aava-safety-id") ?? "aava-anonymous",
      input: [{ role: "user", content: [{ type: "input_text", text: prompt }, ...imageInputs] }],
      text: {
        format: {
          type: "json_schema",
          name: "aava_product_analysis",
          description: "Structured fashion product analysis and listing draft",
          strict: true,
          schema: productAnalysisJsonSchema,
        },
      },
    });

    const analysis = productAnalysisSchema.parse(JSON.parse(response.output_text));
    return NextResponse.json({ analysis, model: openAIModels.vision });
  } catch (error) {
    console.error("Aava product analysis failed", error);
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not analyse this product. Please try again.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
