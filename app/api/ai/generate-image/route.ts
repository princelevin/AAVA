import { NextResponse } from "next/server";
import { z } from "zod";
import { generateListingImage } from "@/lib/openai/aava";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const requestSchema = z.object({
  prompt: z.string().min(30).max(8000),
  productId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const { prompt, productId } = requestSchema.parse(await request.json());
    const result = await generateListingImage({
      product: { merchant_prompt: prompt },
      listingPrompt: prompt,
      context: { safetyIdentifier: request.headers.get("x-aava-safety-id") ?? "aava-anonymous" },
    });

    const base64 = result.base64;

    const supabase = createAdminClient();
    if (!supabase) {
      return NextResponse.json({ imageUrl: result.dataUrl, stored: false, model: result.model, revisedPrompt: result.revisedPrompt });
    }

    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const path = `generated/${productId ?? "unassigned"}/${crypto.randomUUID()}.png`;
    const { error } = await supabase.storage.from("product-media").upload(path, bytes, {
      contentType: "image/png",
      cacheControl: "31536000",
      upsert: false,
    });

    if (error) throw error;
    const { data, error: signedUrlError } = await supabase.storage.from("product-media").createSignedUrl(path, 60 * 60);
    if (signedUrlError) throw signedUrlError;

    return NextResponse.json({ imageUrl: data.signedUrl, storagePath: path, stored: true, model: result.model, revisedPrompt: result.revisedPrompt });
  } catch (error) {
    console.error("Aava catalog image generation failed", error);
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not create the catalog image.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
