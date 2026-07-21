"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChangeEvent, DragEvent, useEffect, useRef, useState } from "react";
import { normalizeAudioMimeType, preferredRecordingMimeType } from "@/lib/audio";
import { clearCaptureDraft, readCaptureDraft, saveCaptureDraft } from "@/lib/client/capture-draft";
import { optimizeProductPhotos } from "@/lib/client/product-photo-upload";
import { merchantLanguages, type MerchantLanguage } from "@/lib/language";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

const MAX_PHOTOS = 6;
const MAX_SOURCE_PHOTO_BYTES = 25 * 1024 * 1024;
const NETWORK_RETRY_DELAY_MS = 1_200;
const PRODUCT_IMAGES_BUCKET = "product-images";

type Preview = { file: File; url: string; id: string };
type IntakeResponse = { productId?: string; analysisJobId?: string | null; error?: string };
type UploadTicket = { path: string; token: string; mimeType: string; displayOrder: number };
type UploadTicketResponse = { bucket?: string; uploads?: UploadTicket[]; error?: string };
type TranscriptionResponse = { text?: string; error?: string };
type SpeechResult = { readonly isFinal: boolean; readonly 0: { readonly transcript: string } };
type SpeechEvent = { readonly results: ArrayLike<SpeechResult> };
type SpeechErrorEvent = { readonly error: string };
type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function formatTime(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function joinTranscript(existing: string, spoken: string) {
  return [existing.trim(), spoken.trim()].filter(Boolean).join(existing.trim() ? "\n\n" : "").slice(0, 4_000);
}

function recordingFilename(mimeType: string) {
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "aava-product-note.m4a";
  if (mimeType.includes("mpeg")) return "aava-product-note.mp3";
  if (mimeType.includes("wav")) return "aava-product-note.wav";
  return "aava-product-note.webm";
}

async function readApiResponse<T>(response: Response): Promise<T> {
  if (response.status === 413) {
    throw new Error("The upload service rejected this request as too large. Aava now sends photos directly to storage; refresh the page and try again.");
  }
  const body = await response.text();
  if (!body.trim()) {
    throw new Error(`Aava received an empty server response (HTTP ${response.status}). Please try again.`);
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`Aava received an invalid server response (HTTP ${response.status}). Please try again.`);
  }
}

async function submitProductIntake(payload: Record<string, unknown>, idempotencyKey: string) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetch("/api/products/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      if (attempt === 1) {
        throw new Error("Your connection changed while Aava was uploading. Your photos and transcript are safe—check Wi-Fi or mobile data, then tap Analyse again.", { cause: error });
      }
      await new Promise((resolve) => window.setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    }
  }
  throw new Error("Aava could not reach the upload service. Your capture is safe; please try again.");
}

async function uploadProductPhotos(files: File[], idempotencyKey: string) {
  const ticketResponse = await fetch("/api/products/intake/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idempotencyKey,
      photos: files.map((file) => ({ mimeType: file.type })),
    }),
  });
  const ticketResult = await readApiResponse<UploadTicketResponse>(ticketResponse);
  if (!ticketResponse.ok || !ticketResult.uploads?.length) {
    throw new Error(ticketResult.error ?? "Aava could not prepare the photo uploads.");
  }
  if (ticketResult.uploads.length !== files.length) {
    throw new Error("Aava did not prepare every photo. Please try again.");
  }

  const supabase = createBrowserSupabaseClient();
  for (const [index, upload] of ticketResult.uploads.entries()) {
    const file = files[index];
    if (!file || upload.mimeType !== file.type) throw new Error("Aava received an invalid photo upload ticket.");
    const { error } = await supabase.storage
      .from(ticketResult.bucket ?? PRODUCT_IMAGES_BUCKET)
      .uploadToSignedUrl(upload.path, upload.token, file, {
        contentType: file.type,
        cacheControl: "31536000",
      });
    if (error) throw new Error(`Photo ${index + 1} could not be uploaded. Check your connection and try again.`);
  }

  return ticketResult.uploads.map(({ path, mimeType, displayOrder }) => ({ path, mimeType, displayOrder }));
}

export default function CaptureProductPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uploadRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recordingActiveRef = useRef(false);
  const transcriptBeforeRecordingRef = useRef("");
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const idempotencyKey = useRef(crypto.randomUUID());
  const linkedProductId = useRef<string | undefined>(undefined);
  const linkedJobId = useRef<string | null | undefined>(undefined);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [description, setDescription] = useState("");
  const [voiceCaptured, setVoiceCaptured] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<MerchantLanguage>("en");
  const [liveCaptionStatus, setLiveCaptionStatus] = useState<"idle" | "live" | "unavailable">("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let active = true;
    async function restoreDraft() {
      try {
        if (searchParams.get("new") === "1") {
          await clearCaptureDraft();
          return;
        }
        const draft = await readCaptureDraft();
        if (!active || !draft || (!draft.photos.length && !draft.description)) return;
        const requestedProduct = searchParams.get("restore");
        if (requestedProduct && draft.productId && requestedProduct !== draft.productId) return;
        setPreviews(draft.photos.map((file) => ({ file, url: URL.createObjectURL(file), id: crypto.randomUUID() })));
        setDescription(draft.description);
        setVoiceCaptured(Boolean(draft.description.trim() && (draft.recordingSeconds > 0 || draft.voiceNote)));
        setVoiceLanguage(draft.voiceLanguage ?? "en");
        setRecordingSeconds(draft.recordingSeconds);
        idempotencyKey.current = draft.idempotencyKey;
        linkedProductId.current = draft.productId;
        linkedJobId.current = draft.analysisJobId;
        setRestored(true);
      } catch {
        // Capture restoration is best-effort; the live upload remains authoritative.
      } finally {
        if (active) setDraftReady(true);
      }
    }
    void restoreDraft();
    return () => { active = false; };
  }, [searchParams]);

  useEffect(() => {
    if (!draftReady || (!previews.length && !description.trim())) return;
    const timer = window.setTimeout(() => {
      void saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote: null,
        description,
        recordingSeconds,
        voiceLanguage,
        idempotencyKey: idempotencyKey.current,
        productId: linkedProductId.current,
        analysisJobId: linkedJobId.current,
      }).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [description, draftReady, previews, recordingSeconds, voiceLanguage]);

  useEffect(() => () => {
    recordingActiveRef.current = false;
    recognitionRef.current?.abort();
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [recording]);

  function addPhotos(files: File[]) {
    setError("");
    const invalid = files.find((file) => !file.type.startsWith("image/") || file.size === 0 || file.size > MAX_SOURCE_PHOTO_BYTES);
    if (invalid) {
      setError(`${invalid.name} is not supported. Choose a camera photo or image under 25 MB.`);
      return;
    }
    setPreviews((current) => {
      const remaining = MAX_PHOTOS - current.length;
      if (remaining <= 0) {
        setError("You can add up to 6 photos for one product.");
        return current;
      }
      const selected = files.slice(0, remaining).map((file) => ({ file, url: URL.createObjectURL(file), id: crypto.randomUUID() }));
      if (files.length > remaining) setError("Aava kept the first 6 photos. Remove one to add another.");
      return [...current, ...selected];
    });
  }

  function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    addPhotos(Array.from(event.target.files ?? []));
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    addPhotos(Array.from(event.dataTransfer.files));
  }

  function removePhoto(id: string) {
    setPreviews((current) => {
      const removed = current.find((preview) => preview.id === id);
      if (removed) URL.revokeObjectURL(removed.url);
      return current.filter((preview) => preview.id !== id);
    });
  }

  function startLiveCaptions() {
    const speechWindow = window as typeof window & {
      SpeechRecognition?: BrowserSpeechRecognitionConstructor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
    };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setLiveCaptionStatus("unavailable");
      return;
    }

    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = merchantLanguages[voiceLanguage].speechRecognitionCode;
    recognition.onresult = (event) => {
      const spoken = Array.from(event.results).map((result) => result[0]?.transcript ?? "").join(" ");
      setDescription(joinTranscript(transcriptBeforeRecordingRef.current, spoken));
      setLiveCaptionStatus("live");
    };
    recognition.onerror = (event) => {
      if (event.error !== "aborted") setLiveCaptionStatus("unavailable");
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      if (recordingActiveRef.current) setLiveCaptionStatus("unavailable");
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setLiveCaptionStatus("live");
    } catch {
      recognitionRef.current = null;
      setLiveCaptionStatus("unavailable");
    }
  }

  async function transcribeRecording(file: File) {
    setTranscribing(true);
    try {
      const formData = new FormData();
      formData.append("audio", file);
      formData.append("language", voiceLanguage);
      const response = await fetch("/api/ai/transcribe", { method: "POST", body: formData });
      const result = await readApiResponse<TranscriptionResponse>(response);
      if (!response.ok || !result.text?.trim()) throw new Error(result.error ?? "Aava could not transcribe this recording.");
      setDescription(joinTranscript(transcriptBeforeRecordingRef.current, result.text));
      setVoiceCaptured(true);
      setError("");
    } catch (transcriptionError) {
      setError(transcriptionError instanceof Error
        ? `${transcriptionError.message} You can edit the live transcript below or try recording again.`
        : "Aava could not finish the transcript. You can edit the live words below or try recording again.");
    } finally {
      setTranscribing(false);
      setLiveCaptionStatus("idle");
    }
  }

  async function toggleRecording() {
    if (transcribing) return;
    if (recording) {
      recordingActiveRef.current = false;
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }

    if (!window.isSecureContext && window.location.hostname !== "localhost") {
      setError("Voice recording needs a secure HTTPS connection. Open Aava over HTTPS and try again.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not available in this browser. Type the product details instead.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      streamRef.current = stream;
      const preferredMimeType = preferredRecordingMimeType();
      const recorder = preferredMimeType ? new MediaRecorder(stream, { mimeType: preferredMimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      transcriptBeforeRecordingRef.current = description.trim();
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const recorderMimeType = recorder.mimeType || chunksRef.current[0]?.type || preferredMimeType || "audio/webm";
        const mimeType = normalizeAudioMimeType(recorderMimeType);
        const blob = new Blob(chunksRef.current, { type: recorderMimeType });
        if (!blob.size) {
          stream.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          setError("The recording was empty. Keep the page open and try the voice note again.");
          return;
        }
        const file = new File([blob], recordingFilename(mimeType), { type: mimeType });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        // The temporary recording is used only for transcription. It is not retained or submitted.
        void transcribeRecording(file);
      };
      setError("");
      setRecordingSeconds(0);
      setVoiceCaptured(false);
      recordingActiveRef.current = true;
      // Emitting small chunks is more reliable on mobile Safari and Chrome.
      recorder.start(1_000);
      setRecording(true);
      startLiveCaptions();
    } catch {
      recordingActiveRef.current = false;
      setError("Microphone access was blocked. Allow it in your browser, or type the product details below.");
    }
  }

  async function startFresh() {
    previews.forEach((preview) => URL.revokeObjectURL(preview.url));
    await clearCaptureDraft().catch(() => undefined);
    setPreviews([]);
    setVoiceCaptured(false);
    setDescription("");
    setRecordingSeconds(0);
    setVoiceLanguage("en");
    setTranscribing(false);
    setLiveCaptionStatus("idle");
    setRestored(false);
    setError("");
    idempotencyKey.current = crypto.randomUUID();
    linkedProductId.current = undefined;
    linkedJobId.current = undefined;
  }

  async function submitProduct() {
    if (!previews.length) {
      setError("Add at least one clear product photo.");
      return;
    }
    if (!description.trim()) {
      setError("Record a voice note or type a short product description.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote: null,
        description,
        recordingSeconds,
        voiceLanguage,
        idempotencyKey: idempotencyKey.current,
        productId: linkedProductId.current,
        analysisJobId: linkedJobId.current,
      }).catch(() => undefined);
      const uploadPhotos = await optimizeProductPhotos(previews.map((preview) => preview.file));
      const uploadedPhotos = await uploadProductPhotos(uploadPhotos, idempotencyKey.current);
      const response = await submitProductIntake({
        uploadedPhotos,
        sellerContext: description.trim(),
        language: voiceLanguage,
      }, idempotencyKey.current);
      const result = await readApiResponse<IntakeResponse>(response);
      if (!response.ok || !result.productId) throw new Error(result.error ?? "Aava could not create this product.");
      linkedProductId.current = result.productId;
      linkedJobId.current = result.analysisJobId;
      await saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote: null,
        description,
        recordingSeconds,
        voiceLanguage,
        idempotencyKey: idempotencyKey.current,
        productId: result.productId,
        analysisJobId: result.analysisJobId,
      }).catch(() => undefined);
      const query = result.analysisJobId ? `?jobId=${encodeURIComponent(result.analysisJobId)}` : "";
      router.push(`/products/${result.productId}${query}`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Aava could not create this product.");
      setSubmitting(false);
    }
  }

  const canSubmit = previews.length > 0 && Boolean(description.trim()) && !recording && !transcribing && !submitting;

  const transcriptStatus = recording
    ? liveCaptionStatus === "live"
      ? "LIVE · Your words are appearing as you speak"
      : "RECORDING · The final transcript will appear when you stop"
    : transcribing
      ? "WHISPER IS POLISHING YOUR TRANSCRIPT…"
      : voiceCaptured
        ? "TRANSCRIPT READY · Edit anything Aava misheard"
        : "RECORD OR TYPE · Add the details Aava should know";

  return (
    <main className="capture-shell">
      <header className="capture-header">
        <Link href="/dashboard" className="capture-brand" aria-label="Back to Aava dashboard"><span>आ</span><strong>aava</strong></Link>
        <div className="capture-progress" aria-label="Product creation progress"><i className="active" /><i /><i /><small>Capture</small></div>
        <Link href="/dashboard" className="capture-close" aria-label="Close capture studio">×</Link>
      </header>

      <section className="capture-intro">
        <p className="capture-kicker"><span /> NEW PRODUCT STUDIO</p>
        <h1>Show Aava what<br />you&apos;re selling.</h1>
        <p>Use natural phone photos. Aava will study the garment, listen to your story, and build the listing.</p>
      </section>

      {restored && <div className="capture-restored" role="status"><span>↺</span><div><strong>Your capture was restored</strong><small>Photos and the editable transcript are still here.</small></div><button onClick={startFresh}>Start fresh</button></div>}

      <div className="capture-workspace">
        <section className="capture-photos" aria-labelledby="photo-heading">
          <div className="capture-section-head">
            <span className="capture-step">01</span>
            <div><h2 id="photo-heading">Photograph the piece</h2><p>Front, back and detail shots work best.</p></div>
            <span className="photo-count">{previews.length} / {MAX_PHOTOS}</span>
          </div>

          <input ref={uploadRef} type="file" accept="image/*" multiple hidden onChange={handleFiles} aria-label="Choose product photos from your camera roll" />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handleFiles} aria-label="Take a product photo with the rear camera" />

          {previews.length === 0 ? (
            <div
              className={dragging ? "studio-viewfinder dragging" : "studio-viewfinder"}
              onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
            >
              <i className="corner tl" /><i className="corner tr" /><i className="corner bl" /><i className="corner br" />
              <div className="focus-reticle"><span /><span /></div>
              <div className="viewfinder-copy"><span className="camera-glyph">◉</span><strong>Place the garment in frame</strong><small>Natural light and a plain background are perfect.</small></div>
              <div className="viewfinder-actions">
                <button onClick={() => cameraRef.current?.click()}><span>◎</span> Take photo</button>
                <button onClick={() => uploadRef.current?.click()}><span>↥</span> Upload photos</button>
              </div>
            </div>
          ) : (
            <div className="photo-stage">
              <div className="hero-photo">
                <img src={previews[0].url} alt="Primary product preview" />
                <span className="primary-shot">PRIMARY SHOT</span>
                <button onClick={() => removePhoto(previews[0].id)} aria-label="Remove primary photo">×</button>
              </div>
              <div className="photo-strip">
                {previews.slice(1).map((preview, index) => (
                  <div className="photo-thumb" key={preview.id}>
                    <img src={preview.url} alt={`Product preview ${index + 2}`} />
                    <button onClick={() => removePhoto(preview.id)} aria-label={`Remove photo ${index + 2}`}>×</button>
                  </div>
                ))}
                {previews.length < MAX_PHOTOS && <button className="add-photo" onClick={() => uploadRef.current?.click()}><span>＋</span>Add another</button>}
              </div>
              <div className="stage-actions"><button onClick={() => cameraRef.current?.click()}>◎ Take another</button><button onClick={() => uploadRef.current?.click()}>↥ Choose from device</button></div>
            </div>
          )}
          <p className="capture-hint"><span>✦</span> Include a close-up of embroidery, weave or border. Aava optimizes phone photos before upload without changing their proportions.</p>
        </section>

        <section className="capture-story" aria-labelledby="story-heading">
          <div className="capture-section-head">
            <span className="capture-step">02</span>
            <div><h2 id="story-heading">Tell its story</h2><p>Voice or text—whichever feels natural.</p></div>
            <div className="voice-language-toggle" role="group" aria-label="Voice language">
              {(Object.keys(merchantLanguages) as MerchantLanguage[]).map((language) => (
                <button
                  type="button"
                  className={voiceLanguage === language ? "active" : ""}
                  aria-pressed={voiceLanguage === language}
                  disabled={recording || transcribing}
                  onClick={() => setVoiceLanguage(language)}
                  key={language}
                >
                  {merchantLanguages[language].nativeLabel}
                </button>
              ))}
            </div>
          </div>

          <div className={recording ? "voice-recorder is-recording" : "voice-recorder"}>
            <button className="record-or-stop" onClick={toggleRecording} disabled={transcribing} aria-label={recording ? "Stop recording" : voiceCaptured ? "Record another voice note" : "Record voice note"}><i /></button>
            <div className="voice-copy">
              <strong>{recording ? "Listening to you…" : transcribing ? "Turning voice into text…" : voiceCaptured ? "Transcript ready" : "Record a voice note"}</strong>
              <small>{recording ? `Speak naturally in ${merchantLanguages[voiceLanguage].label}, then tap the square` : transcribing ? `Whisper is transcribing in ${merchantLanguages[voiceLanguage].label}` : voiceCaptured ? `${formatTime(recordingSeconds)} · Recording discarded · Edit the transcript below` : voiceLanguage === "te" ? "తెలుగులో సహజంగా మాట్లాడండి" : "Speak naturally in English"}</small>
            </div>
            <div className="audio-wave" aria-hidden="true">{Array.from({ length: 16 }).map((_, index) => <i key={index} />)}</div>
            <span className="voice-time">{formatTime(recordingSeconds)}</span>
          </div>

          <label className={recording ? "story-field transcript-field is-live" : "story-field transcript-field"}>
            <span>Editable transcript</span>
            <b className={recording && liveCaptionStatus === "live" ? "transcript-status live" : "transcript-status"} aria-live="polite"><i />{transcriptStatus}</b>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value.slice(0, 4_000))}
              rows={7}
              readOnly={recording || transcribing}
              placeholder={recording ? (voiceLanguage === "te" ? "మాట్లాడటం ప్రారంభించండి—మీ మాటలు ఇక్కడ కనిపిస్తాయి…" : "Start speaking—your words will appear here…") : voiceLanguage === "te" ? "ఉదాహరణ: ఇది కంచిపట్టు చీర. బ్లౌజ్ పీస్ ఉంది. పెళ్లిళ్లు మరియు పండుగలకు బాగుంటుంది…" : "Record above or type here. For example: Banarasi silk saree, bought directly from the weaver. Includes blouse piece. Good for weddings and festivals…"}
            />
            <small>{description.length} / 4,000</small>
          </label>

          <div className="prompt-chips" aria-label="Helpful details"><span>Fabric</span><span>Size</span><span>Your cost</span><span>Occasion</span><span>Special work</span></div>

          {error && <p className="capture-error" role="alert"><span>!</span>{error}</p>}
          <button className="capture-submit" onClick={submitProduct} disabled={!canSubmit}>
            <span>{submitting ? "UPLOADING YOUR PRODUCT" : transcribing ? "FINISHING YOUR TRANSCRIPT" : "LET AAVA ANALYSE THE PRODUCT"}</span>
            <i>{submitting ? <b className="submit-spinner" /> : "→"}</i>
          </button>
          <p className="capture-private"><span>◇</span> Private until you review and publish</p>
        </section>
      </div>
    </main>
  );
}
