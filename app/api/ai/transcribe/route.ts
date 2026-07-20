import { NextResponse } from "next/server";
import { AAVA_AUDIO_MIME_TYPES, normalizeAudioMimeType } from "@/lib/audio";
import { isMerchantLanguage } from "@/lib/language";
import { transcribeMerchantAudio } from "@/lib/openai/aava";
import { isAuthenticationError, requireBusinessId } from "@/lib/supabase/aava";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    await requireBusinessId(request);
    const formData = await request.formData();
    const audio = formData.get("audio");
    const language = String(formData.get("language") ?? "en");

    if (!isMerchantLanguage(language)) {
      return NextResponse.json({ error: "Choose English or Telugu for this recording." }, { status: 400 });
    }

    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json({ error: "A voice recording is required." }, { status: 400 });
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "Voice recordings must be smaller than 25 MB." }, { status: 400 });
    }
    const audioMimeType = normalizeAudioMimeType(audio.type);
    if (!AAVA_AUDIO_MIME_TYPES.has(audioMimeType)) {
      return NextResponse.json({ error: "Use an M4A, MP3, WAV or WebM voice recording." }, { status: 400 });
    }

    const normalizedAudio = audioMimeType === audio.type
      ? audio
      : new File([audio], audio.name, { type: audioMimeType, lastModified: audio.lastModified });
    const transcript = await transcribeMerchantAudio({ audio: normalizedAudio, language });

    return NextResponse.json(transcript);
  } catch (error) {
    console.error("Aava transcription failed", error);
    if (isAuthenticationError(error)) return NextResponse.json({ error: "Sign in to transcribe a voice note." }, { status: 401 });
    const details = error && typeof error === "object" ? error as { status?: number; code?: string; type?: string } : null;
    const message = details?.status === 429 || details?.code === "insufficient_quota" || details?.type === "insufficient_quota"
      ? "OpenAI quota is exhausted. Add billing or credits, then try the recording again."
      : error instanceof Error && error.message.includes("OPENAI_API_KEY")
        ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
        : "Aava could not transcribe this recording.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
