import { NextResponse } from "next/server";
import { isMerchantLanguage } from "@/lib/language";
import { analyseProduct } from "@/lib/openai/aava";
import { isAuthenticationError, requireBusinessId } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

export async function POST(request: Request) {
  try {
    const businessId = await requireBusinessId(request);
    const formData = await request.formData();
    const images = formData.getAll("images").filter((value): value is File => value instanceof File);
    const voiceNote = String(formData.get("voiceNote") ?? "").slice(0, 4000);
    const sellerContext = String(formData.get("sellerContext") ?? "").slice(0, 2000);
    const language = String(formData.get("language") ?? "en");

    if (!isMerchantLanguage(language)) {
      return NextResponse.json({ error: "Choose English or Telugu for this product note." }, { status: 400 });
    }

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

    const result = await analyseProduct({
      photos: images,
      voiceNote,
      transcriptionLanguage: language,
      merchantContext: sellerContext,
      context: { safetyIdentifier: `aava-${businessId}` },
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Aava product analysis failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to analyse products." }, { status: 401 });
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not analyse this product. Please try again.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
