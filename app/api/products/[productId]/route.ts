import { NextResponse } from "next/server";
import { z } from "zod";
import { AAVA_BUCKETS, AAVA_TABLES, asRecord, isAuthenticationError, requireAavaAdmin, requireBusinessId, storagePathFromPublicUrl } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const paramsSchema = z.object({ productId: z.string().uuid() });

function publicStoragePath(value: string, bucket: string) {
  try {
    return storagePathFromPublicUrl(value, bucket);
  } catch {
    return null;
  }
}

function collectStrings(value: unknown, strings: Set<string>) {
  if (typeof value === "string") {
    strings.add(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectStrings(item, strings));
    return;
  }
  if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((item) => collectStrings(item, strings));
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ productId: string }> }) {
  try {
    const { productId } = paramsSchema.parse(await context.params);
    const businessId = await requireBusinessId(request);
    const supabase = requireAavaAdmin();

    const { data: product, error: productError } = await supabase
      .from(AAVA_TABLES.products)
      .select("id, truth_record")
      .eq("id", productId)
      .eq("business_id", businessId)
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return NextResponse.json({ error: "Product not found." }, { status: 404 });

    const [{ data: imageRows, error: imageError }, { data: taskRows, error: taskError }] = await Promise.all([
      supabase.from(AAVA_TABLES.images).select("url").eq("product_id", productId),
      supabase.from(AAVA_TABLES.tasks).select("result").eq("product_id", productId),
    ]);
    if (imageError) throw imageError;
    if (taskError) throw taskError;

    const storedValues = new Set<string>();
    const audioPaths = new Set<string>();
    collectStrings(product.truth_record, storedValues);
    imageRows?.forEach((row) => storedValues.add(row.url));
    taskRows?.forEach((row) => {
      const result = asRecord(row.result);
      collectStrings(result, storedValues);
      if (typeof result.audio_path === "string") audioPaths.add(result.audio_path);
    });

    const originalPaths = new Set<string>();
    const generatedPaths = new Set<string>();
    const ownedPrefix = `${businessId}/${productId}/`;

    for (const value of storedValues) {
      const originalPath = publicStoragePath(value, AAVA_BUCKETS.originals);
      if (originalPath?.startsWith(ownedPrefix)) originalPaths.add(originalPath);
      const generatedPath = publicStoragePath(value, AAVA_BUCKETS.generated);
      if (generatedPath?.startsWith(ownedPrefix)) generatedPaths.add(generatedPath);
    }
    for (const path of [...audioPaths]) if (!path.startsWith(ownedPrefix)) audioPaths.delete(path);

    const { error: deleteError } = await supabase
      .from(AAVA_TABLES.products)
      .delete()
      .eq("id", productId)
      .eq("business_id", businessId);
    if (deleteError) throw deleteError;

    const cleanupResults = await Promise.all([
      originalPaths.size ? supabase.storage.from(AAVA_BUCKETS.originals).remove([...originalPaths]) : null,
      generatedPaths.size ? supabase.storage.from(AAVA_BUCKETS.generated).remove([...generatedPaths]) : null,
      audioPaths.size ? supabase.storage.from(AAVA_BUCKETS.audio).remove([...audioPaths]) : null,
    ]);
    cleanupResults.forEach((result) => {
      if (result?.error) console.warn("A deleted Aava product left an unreferenced storage object.", result.error);
    });

    return NextResponse.json({ deleted: true, productId });
  } catch (error) {
    console.error("Aava product deletion failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to delete products." }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Use a valid product ID." }, { status: 400 });
    return NextResponse.json({ error: "Aava could not delete this product." }, { status: 502 });
  }
}
