import { NextResponse } from "next/server";
import { z } from "zod";
import { getOpenAI, openAIModels } from "@/lib/openai";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const requestSchema = z.object({
  prompt: z.string().min(30).max(8000),
  productId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const { prompt, productId } = requestSchema.parse(await request.json());
    const result = await getOpenAI().images.generate({
      model: openAIModels.image,
      prompt: [
        "Create premium, photorealistic Indian fashion catalog photography.",
        prompt,
        "Preserve every product-defining detail. Use an elegant deep navy studio with restrained warm gold accents, soft directional light, and a clean ecommerce composition.",
        "No person, face, hands, text, logo, watermark, extra garments, or altered embroidery.",
      ].join("\n"),
      size: "1024x1536",
      quality: "high",
      output_format: "png",
      n: 1,
      user: request.headers.get("x-aava-safety-id") ?? "aava-anonymous",
    });

    const base64 = result.data?.[0]?.b64_json;
    if (!base64) throw new Error("The image model returned no image data");

    const supabase = createAdminClient();
    if (!supabase) {
      return NextResponse.json({ imageUrl: `data:image/png;base64,${base64}`, stored: false, model: openAIModels.image });
    }

    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const path = `generated/${productId ?? "unassigned"}/${crypto.randomUUID()}.png`;
    const { error } = await supabase.storage.from("product-media").upload(path, bytes, {
      contentType: "image/png",
      cacheControl: "31536000",
      upsert: false,
    });

    if (error) throw error;
    const { data } = supabase.storage.from("product-media").getPublicUrl(path);

    return NextResponse.json({ imageUrl: data.publicUrl, storagePath: path, stored: true, model: openAIModels.image });
  } catch (error) {
    console.error("Aava catalog image generation failed", error);
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not create the catalog image.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

