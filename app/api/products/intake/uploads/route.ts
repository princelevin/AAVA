import { NextResponse } from "next/server";
import {
  AAVA_BUCKETS,
  isAuthenticationError,
  requireAavaAdmin,
  requireBusinessId,
} from "@/lib/supabase/aava";

export const runtime = "nodejs";

const MAX_PHOTOS = 6;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const SAFE_IDEMPOTENCY_KEY = /^[a-zA-Z0-9_-]{8,128}$/;

type UploadRequest = {
  idempotencyKey?: unknown;
  photos?: Array<{ mimeType?: unknown }>;
};

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  try {
    const businessId = await requireBusinessId(request);
    const supabase = requireAavaAdmin();
    const body = await request.json() as UploadRequest;
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    const photos = Array.isArray(body.photos) ? body.photos : [];

    if (!SAFE_IDEMPOTENCY_KEY.test(idempotencyKey)) {
      return apiError("A valid upload session is required.", 400);
    }
    if (photos.length === 0 || photos.length > MAX_PHOTOS) {
      return apiError(`Prepare between 1 and ${MAX_PHOTOS} product photos.`, 400);
    }

    const uploads = await Promise.all(photos.map(async (photo, index) => {
      const mimeType = typeof photo.mimeType === "string" ? photo.mimeType : "";
      if (!PHOTO_TYPES.has(mimeType)) {
        throw new TypeError("Use JPG, PNG, or WebP product photos.");
      }

      // Deterministic staging paths make a retry overwrite the same temporary
      // object instead of leaving duplicate uploads behind.
      const path = `${businessId}/intake/${idempotencyKey}/${String(index + 1).padStart(2, "0")}.${EXTENSIONS[mimeType]}`;
      const { data, error } = await supabase.storage
        .from(AAVA_BUCKETS.originals)
        .createSignedUploadUrl(path, { upsert: true });
      if (error || !data?.token) throw error ?? new Error("Supabase did not create an upload token.");

      return {
        path,
        token: data.token,
        mimeType,
        displayOrder: index,
      };
    }));

    return NextResponse.json({ bucket: AAVA_BUCKETS.originals, uploads });
  } catch (error) {
    console.error("Aava photo upload preparation failed", error);
    if (isAuthenticationError(error)) return apiError("Sign in to add a product.", 401);
    if (error instanceof SyntaxError) return apiError("The upload request was not valid JSON.", 400);
    if (error instanceof TypeError) return apiError(error.message, 400);
    return apiError("Aava could not prepare secure photo uploads. Please try again.", 500);
  }
}
