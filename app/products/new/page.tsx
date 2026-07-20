"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChangeEvent, DragEvent, useEffect, useRef, useState } from "react";
import { clearCaptureDraft, readCaptureDraft, saveCaptureDraft } from "@/lib/client/capture-draft";

const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Preview = { file: File; url: string; id: string };
type IntakeResponse = { productId?: string; analysisJobId?: string | null; error?: string };

function formatTime(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function CaptureProductPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uploadRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const idempotencyKey = useRef(crypto.randomUUID());
  const linkedProductId = useRef<string | undefined>(undefined);
  const linkedJobId = useRef<string | null | undefined>(undefined);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [description, setDescription] = useState("");
  const [voiceNote, setVoiceNote] = useState<File | null>(null);
  const [voiceUrl, setVoiceUrl] = useState("");
  const [recording, setRecording] = useState(false);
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
        if (!active || !draft || (!draft.photos.length && !draft.voiceNote && !draft.description)) return;
        const requestedProduct = searchParams.get("restore");
        if (requestedProduct && draft.productId && requestedProduct !== draft.productId) return;
        setPreviews(draft.photos.map((file) => ({ file, url: URL.createObjectURL(file), id: crypto.randomUUID() })));
        setDescription(draft.description);
        setVoiceNote(draft.voiceNote);
        setRecordingSeconds(draft.recordingSeconds);
        if (draft.voiceNote) setVoiceUrl(URL.createObjectURL(draft.voiceNote));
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
    if (!draftReady || (!previews.length && !voiceNote && !description.trim())) return;
    const timer = window.setTimeout(() => {
      void saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote,
        description,
        recordingSeconds,
        idempotencyKey: idempotencyKey.current,
        productId: linkedProductId.current,
        analysisJobId: linkedJobId.current,
      }).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [description, draftReady, previews, recordingSeconds, voiceNote]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [recording]);

  function addPhotos(files: File[]) {
    setError("");
    const invalid = files.find((file) => !PHOTO_TYPES.has(file.type) || file.size === 0 || file.size > MAX_PHOTO_BYTES);
    if (invalid) {
      setError(`${invalid.name} is not supported. Choose JPG, PNG or WebP files under 15 MB.`);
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

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not available in this browser. Type the product details instead.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const file = new File([blob], "aava-product-note.webm", { type: mimeType });
        if (voiceUrl) URL.revokeObjectURL(voiceUrl);
        setVoiceNote(file);
        setVoiceUrl(URL.createObjectURL(file));
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      };
      setError("");
      setRecordingSeconds(0);
      setVoiceNote(null);
      recorder.start();
      setRecording(true);
    } catch {
      setError("Microphone access was blocked. Allow it in your browser, or type the product details below.");
    }
  }

  function removeVoice() {
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    setVoiceNote(null);
    setVoiceUrl("");
    setRecordingSeconds(0);
  }

  async function startFresh() {
    previews.forEach((preview) => URL.revokeObjectURL(preview.url));
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    await clearCaptureDraft().catch(() => undefined);
    setPreviews([]);
    setVoiceNote(null);
    setVoiceUrl("");
    setDescription("");
    setRecordingSeconds(0);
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
    if (!voiceNote && !description.trim()) {
      setError("Record a voice note or type a short product description.");
      return;
    }

    setSubmitting(true);
    setError("");
    const formData = new FormData();
    previews.forEach(({ file }) => formData.append("photos", file));
    if (voiceNote) formData.append("voiceNote", voiceNote);
    if (description.trim()) formData.append("sellerContext", description.trim());

    try {
      await saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote,
        description,
        recordingSeconds,
        idempotencyKey: idempotencyKey.current,
        productId: linkedProductId.current,
        analysisJobId: linkedJobId.current,
      }).catch(() => undefined);
      const response = await fetch("/api/products/intake", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey.current },
        body: formData,
      });
      const result = await response.json() as IntakeResponse;
      if (!response.ok || !result.productId) throw new Error(result.error ?? "Aava could not create this product.");
      linkedProductId.current = result.productId;
      linkedJobId.current = result.analysisJobId;
      await saveCaptureDraft({
        photos: previews.map((preview) => preview.file),
        voiceNote,
        description,
        recordingSeconds,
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

  const canSubmit = previews.length > 0 && Boolean(voiceNote || description.trim()) && !submitting;

  return (
    <main className="capture-shell">
      <header className="capture-header">
        <Link href="/" className="capture-brand" aria-label="Back to Aava home"><span>आ</span><strong>aava</strong></Link>
        <div className="capture-progress" aria-label="Product creation progress"><i className="active" /><i /><i /><small>Capture</small></div>
        <Link href="/" className="capture-close" aria-label="Close capture studio">×</Link>
      </header>

      <section className="capture-intro">
        <p className="capture-kicker"><span /> NEW PRODUCT STUDIO</p>
        <h1>Show Aava what<br />you&apos;re selling.</h1>
        <p>Use natural phone photos. Aava will study the garment, listen to your story, and build the listing.</p>
      </section>

      {restored && <div className="capture-restored" role="status"><span>↺</span><div><strong>Your capture was restored</strong><small>Photos, voice note and typed details are still here.</small></div><button onClick={startFresh}>Start fresh</button></div>}

      <div className="capture-workspace">
        <section className="capture-photos" aria-labelledby="photo-heading">
          <div className="capture-section-head">
            <span className="capture-step">01</span>
            <div><h2 id="photo-heading">Photograph the piece</h2><p>Front, back and detail shots work best.</p></div>
            <span className="photo-count">{previews.length} / {MAX_PHOTOS}</span>
          </div>

          <input ref={uploadRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={handleFiles} />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handleFiles} />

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
          <p className="capture-hint"><span>✦</span> Include a close-up of embroidery, weave or border for a richer description.</p>
        </section>

        <section className="capture-story" aria-labelledby="story-heading">
          <div className="capture-section-head">
            <span className="capture-step">02</span>
            <div><h2 id="story-heading">Tell its story</h2><p>Voice or text—whichever feels natural.</p></div>
          </div>

          <div className={recording ? "voice-recorder is-recording" : "voice-recorder"}>
            <button className="record-or-stop" onClick={toggleRecording} aria-label={recording ? "Stop recording" : "Record voice note"}><i /></button>
            <div className="voice-copy">
              <strong>{recording ? "Listening to you…" : voiceNote ? "Voice note ready" : "Record a voice note"}</strong>
              <small>{recording ? "Tap the square when you are done" : voiceNote ? `${formatTime(recordingSeconds)} · Aava will transcribe it` : "Speak in Hindi, English or your own mix"}</small>
            </div>
            <div className="audio-wave" aria-hidden="true">{Array.from({ length: 16 }).map((_, index) => <i key={index} />)}</div>
            <span className="voice-time">{formatTime(recordingSeconds)}</span>
          </div>
          {voiceUrl && <div className="voice-playback"><audio controls src={voiceUrl}>Your browser does not support audio playback.</audio><button onClick={removeVoice}>Remove</button></div>}

          <div className="story-divider"><span>OR TYPE IT</span></div>
          <label className="story-field">
            <span>What should Aava know?</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value.slice(0, 4_000))}
              rows={7}
              placeholder="For example: Banarasi silk saree, bought directly from the weaver. Includes blouse piece. Good for weddings and festivals. My cost was ₹1,350…"
            />
            <small>{description.length} / 4,000</small>
          </label>

          <div className="prompt-chips" aria-label="Helpful details"><span>Fabric</span><span>Size</span><span>Your cost</span><span>Occasion</span><span>Special work</span></div>

          {error && <p className="capture-error" role="alert"><span>!</span>{error}</p>}
          <button className="capture-submit" onClick={submitProduct} disabled={!canSubmit}>
            <span>{submitting ? "UPLOADING YOUR PRODUCT" : "LET AAVA CREATE THE LISTING"}</span>
            <i>{submitting ? <b className="submit-spinner" /> : "→"}</i>
          </button>
          <p className="capture-private"><span>◇</span> Private until you review and publish</p>
        </section>
      </div>
    </main>
  );
}
