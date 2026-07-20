import { NextResponse } from "next/server";
import { transcribeMerchantAudio } from "@/lib/openai/aava";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audio = formData.get("audio");

    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json({ error: "A voice recording is required." }, { status: 400 });
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "Voice recordings must be smaller than 25 MB." }, { status: 400 });
    }

    const transcript = await transcribeMerchantAudio({ audio });

    return NextResponse.json(transcript);
  } catch (error) {
    console.error("Aava transcription failed", error);
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not transcribe this recording.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
