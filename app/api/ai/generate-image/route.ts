import { NextResponse } from "next/server";
import { z } from "zod";
import { generateListingImage } from "@/lib/openai/aava";
import { AAVA_BUCKETS, AAVA_TABLES, isAuthenticationError, publicObjectUrl, requireAavaAdmin, requireBusinessId } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const requestSchema = z.object({
  prompt: z.string().min(30).max(8000),
  productId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const businessId = await requireBusinessId(request);
    const { prompt, productId } = requestSchema.parse(await request.json());
    const supabase = requireAavaAdmin();
    if (productId) {
      const { data: ownedProduct, error: ownershipError } = await supabase.from(AAVA_TABLES.products).select("id").eq("id", productId).eq("business_id", businessId).maybeSingle();
      if (ownershipError) throw ownershipError;
      if (!ownedProduct) return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }
    const result = await generateListingImage({
      product: { merchant_prompt: prompt },
      listingPrompt: prompt,
      context: { safetyIdentifier: `aava-${businessId}` },
    });

    const base64 = result.base64;

    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const path = `${businessId}/${productId ?? "unassigned"}/generated/${crypto.randomUUID()}.png`;
    const { error } = await supabase.storage.from(AAVA_BUCKETS.generated).upload(path, bytes, {
      contentType: "image/png",
      cacheControl: "31536000",
      upsert: false,
    });

    if (error) throw error;
    const imageUrl = publicObjectUrl(supabase, AAVA_BUCKETS.generated, path);
    if (productId) {
      const { error: imageError } = await supabase.from(AAVA_TABLES.images).insert({ product_id: productId, url: imageUrl, image_type: "catalog", display_order: 0 });
      if (imageError) throw imageError;
    }

    return NextResponse.json({ imageUrl, storagePath: path, stored: true, model: result.model, revisedPrompt: result.revisedPrompt });
  } catch (error) {
    console.error("Aava catalog image generation failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to generate product images." }, { status: 401 });
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not create the catalog image.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
