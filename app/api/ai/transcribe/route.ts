import { NextResponse } from "next/server";
import { getOpenAI, openAIModels } from "@/lib/openai";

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

    const transcript = await getOpenAI().audio.transcriptions.create({
      file: audio,
      model: openAIModels.transcription,
      response_format: "json",
      prompt: "The speaker is describing Indian fashion products such as sarees, kurtas, lehengas, dupattas, fabrics, embroidery, sizes, costs, margins and prices in rupees.",
    });

    return NextResponse.json({ text: transcript.text, model: openAIModels.transcription });
  } catch (error) {
    console.error("Aava transcription failed", error);
    const message = error instanceof Error && error.message.includes("OPENAI_API_KEY")
      ? "OpenAI is not configured yet. Add OPENAI_API_KEY to .env.local."
      : "Aava could not transcribe this recording.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

