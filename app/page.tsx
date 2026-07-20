"use client";

import { ChangeEvent, type ReactNode, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ProductAnalysis } from "@/lib/ai/product";
import { merchantIdentity } from "@/lib/merchant";

type View = "home" | "products" | "studio" | "storefront" | "growth";
type AgentState = "empty" | "ready" | "working" | "draft" | "published";

const products = [
  {
    name: "Neelam Handloom Saree",
    meta: "Indigo cotton-silk · 1 piece",
    price: "₹2,490",
    status: "Live",
    position: "left",
    views: "184 views",
  },
  {
    name: "Meher Block Print Set",
    meta: "Cotton · Sizes M–XXL",
    price: "₹1,890",
    status: "Live",
    position: "center",
    views: "96 views",
  },
  {
    name: "Gul Festive Lehenga",
    meta: "Organza · Made to order",
    price: "₹5,800",
    status: "Draft",
    position: "right",
    views: "Ready to publish",
  },
];

function BrandMark() {
  return <span className="brand-mark" aria-hidden="true">आ</span>;
}

function DemoCatalogImage({ position, alt, className = "", children }: { position: string; alt: string; className?: string; children?: ReactNode }) {
  return <div className={`catalog-image position-${position} ${className}`.trim()}><img className="catalog-sprite" src="/aava-catalog-triptych.png" alt={alt} />{children}</div>;
}

export default function Home() {
  const router = useRouter();
  const [view, setView] = useState<View>("home");
  const [agentState, setAgentState] = useState<AgentState>("empty");
  const [fileName, setFileName] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [recording, setRecording] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [sellerContext, setSellerContext] = useState("");
  const [price, setPrice] = useState("2490");
  const [analysis, setAnalysis] = useState<ProductAnalysis | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [generatedImageUrl, setGeneratedImageUrl] = useState("");
  const [generatingImage, setGeneratingImage] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [toast, setToast] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);

  function getSafetyId() {
    const key = "aava-safety-id";
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  }

  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []).slice(0, 6);
    if (!files.length) return;
    setSelectedFiles(files);
    setFileName(files.length === 1 ? files[0].name : `${files.length} photos selected`);
    setPreviewUrl(URL.createObjectURL(files[0]));
    setGeneratedImageUrl("");
    setAgentError("");
    setAgentState("ready");
  }

  async function transcribeAudio(blob: Blob) {
    const formData = new FormData();
    formData.append("audio", new File([blob], "aava-voice-note.webm", { type: blob.type || "audio/webm" }));
    const response = await fetch("/api/ai/transcribe", { method: "POST", body: formData });
    const result = await response.json() as { text?: string; error?: string };
    if (!response.ok || !result.text) throw new Error(result.error ?? "Transcription failed");
    setVoiceTranscript(result.text);
    setToast("Voice note transcribed and ready for Aava");
    window.setTimeout(() => setToast(""), 3200);
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
      setRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordingChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setVoiceReady(true);
        setAgentState((current) => current === "empty" ? "ready" : current);
        try {
          await transcribeAudio(blob);
        } catch (error) {
          setAgentError(error instanceof Error ? error.message : "Voice transcription failed");
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setVoiceReady(false);
      setVoiceTranscript("");
      setAgentError("");
    } catch {
      setAgentError("Microphone access was not available. You can type the product details instead.");
    }
  }

  async function runAgent() {
    if (!selectedFiles.length) {
      setAgentError("Add at least one product photo before creating the listing.");
      return;
    }

    setAgentState("working");
    setAgentError("");
    const formData = new FormData();
    selectedFiles.forEach((file) => formData.append("images", file));
    formData.append("voiceNote", voiceTranscript);
    formData.append("sellerContext", sellerContext);

    try {
      const response = await fetch("/api/ai/analyze", {
        method: "POST",
        headers: { "x-aava-safety-id": getSafetyId() },
        body: formData,
      });
      const result = await response.json() as { analysis?: ProductAnalysis; error?: string };
      if (!response.ok || !result.analysis) throw new Error(result.error ?? "Product analysis failed");
      setAnalysis(result.analysis);
      setPrice(String(Math.round(result.analysis.price_suggestion.recommended)));
      setAgentState("draft");
    } catch (error) {
      setAgentState("ready");
      setAgentError(error instanceof Error ? error.message : "Aava could not create this listing.");
    }
  }

  async function generateCatalogImage() {
    if (!analysis) return;
    setGeneratingImage(true);
    setAgentError("");
    try {
      const response = await fetch("/api/ai/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-aava-safety-id": getSafetyId() },
        body: JSON.stringify({ prompt: analysis.image_prompt }),
      });
      const result = await response.json() as { imageUrl?: string; error?: string };
      if (!response.ok || !result.imageUrl) throw new Error(result.error ?? "Catalog image generation failed");
      setGeneratedImageUrl(result.imageUrl);
      setToast("Your catalog-quality image is ready");
      window.setTimeout(() => setToast(""), 3500);
    } catch (error) {
      setAgentError(error instanceof Error ? error.message : "Aava could not create the catalog image.");
    } finally {
      setGeneratingImage(false);
    }
  }

  function publish() {
    setAgentState("published");
    setToast("Neelam Handloom Saree is now live on your storefront");
    window.setTimeout(() => setToast(""), 4200);
  }

  const navItems: { id: View; label: string; icon: string }[] = [
    { id: "home", label: "Home", icon: "⌂" },
    { id: "products", label: "Products", icon: "▦" },
    { id: "studio", label: "AI Studio", icon: "✦" },
    { id: "storefront", label: "Storefront", icon: "◫" },
    { id: "growth", label: "Growth", icon: "↗" },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setView("home")} aria-label="Aava home">
          <BrandMark />
          <span className="brand-word">aava</span>
        </button>
        <p className="brand-note">Your commerce saathi</p>

        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={view === item.id ? "nav-item active" : "nav-item"}
              onClick={() => item.id === "storefront" ? router.push("/shop") : item.id === "growth" ? router.push("/growth") : setView(item.id)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.id === "products" && <small>12</small>}
            </button>
          ))}
        </nav>

        <div className="sidebar-grow" />
        <div className="profile-row" aria-label={`${merchantIdentity.name}, ${merchantIdentity.boutiqueName}`}>
          <span className="avatar">M</span>
          <span><strong>{merchantIdentity.name}</strong><small>{merchantIdentity.boutiqueName}</small></span>
        </div>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <span className="mobile-brand"><BrandMark /> aava</span>
            <p>{view === "storefront" ? "Your public shop" : "Monday, 20 July"}</p>
          </div>
          <div className="top-actions">
            <button className="primary compact" onClick={() => router.push("/products/new")}>
              <span>＋</span> Add product
            </button>
          </div>
        </header>

        {view === "home" && (
          <div className="page home-page">
            <section className="welcome-row">
              <div>
                <p className="eyebrow">{`NAMASTE, ${merchantIdentity.name.toUpperCase()}`}</p>
                <h1>{`${merchantIdentity.boutiqueName} is quietly growing.`}</h1>
                <p>Aava has prepared today’s work. You’re one listing away from a fresh collection.</p>
              </div>
              <div className="day-chip"><span>20</span>JUL</div>
            </section>

            <section className="stats-grid" aria-label="Store performance">
              <article>
                <span className="stat-icon green">↗</span>
                <div><p>Store visits</p><strong>1,284</strong><small><b>↑ 18%</b> this month</small></div>
              </article>
              <article>
                <span className="stat-icon clay">◎</span>
                <div><p>WhatsApp enquiries</p><strong>38</strong><small><b>12 new</b> this week</small></div>
              </article>
              <article>
                <span className="stat-icon gold">₹</span>
                <div><p>Potential sales</p><strong>₹42,600</strong><small>From open enquiries</small></div>
              </article>
            </section>

            <section className="today-grid">
              <article className="agent-card">
                <div className="section-heading">
                  <div><p className="eyebrow">AAVA’S PICK FOR TODAY</p><h2>Turn one photo into a product page</h2></div>
                  <span className="agent-badge">✦ AI Agent</span>
                </div>
                <p className="section-copy">Add a quick photo and tell Aava what you know. It will handle the details.</p>
                <div className="quick-create">
                  <button onClick={() => router.push("/products/new")}>
                    <span className="camera-symbol">⌾</span>
                    <strong>Add product photos</strong>
                    <small>From your phone or computer</small>
                  </button>
                  <span className="or">OR</span>
                  <button onClick={() => router.push("/products/new")}>
                    <span className="mic-symbol">●</span>
                    <strong>Start with a voice note</strong>
                    <small>Speak in English, Hindi or Gujarati</small>
                  </button>
                </div>
                <button className="text-link" onClick={() => router.push("/products/new")}>See how Aava creates a listing <span>→</span></button>
              </article>

              <aside className="suggestion-card">
                <p className="eyebrow">ONE SMALL WIN</p>
                <h3>Your indigo saree is getting noticed</h3>
                <div className="mini-product">
                  <DemoCatalogImage position="left" alt="Neelam Handloom Saree" />
                  <div><strong>Neelam Saree</strong><small>184 views · 7 saves</small></div>
                </div>
                <p>Posting it to WhatsApp today could bring 3–5 more enquiries.</p>
                <button onClick={() => { setToast("WhatsApp post copied and ready to share"); window.setTimeout(() => setToast(""), 3500); }}>Prepare WhatsApp post <span>→</span></button>
              </aside>
            </section>

            <ProductSection onSeeAll={() => setView("products")} published={agentState === "published"} />
          </div>
        )}

        {view === "products" && (
          <div className="page products-page">
            <section className="page-title-row">
              <div><p className="eyebrow">YOUR CATALOG</p><h1>Products</h1><p>Everything you sell, beautifully organised.</p></div>
              <button className="primary" onClick={() => router.push("/products/new")}>＋ Add a product</button>
            </section>
            <div className="catalog-toolbar">
              <label><span>⌕</span><input aria-label="Search products" placeholder="Search products" /></label>
              <div><button className="selected">All 12</button><button>Live 9</button><button>Drafts 3</button></div>
              <button className="filter">≡ Filter</button>
            </div>
            <ProductGrid large published={agentState === "published"} />
          </div>
        )}

        {view === "studio" && (
          <div className="page studio-page">
            <section className="page-title-row studio-title">
              <div><p className="eyebrow">AI LISTING STUDIO</p><h1>Show it. Say it. Sell it.</h1><p>Aava turns your photos and voice into a ready-to-share product.</p></div>
              <div className="step-count">Listing <strong>5</strong> of 10 this month</div>
            </section>

            <div className="studio-layout">
              <section className="input-card">
                <div className="input-step">
                  <span className="step-number">1</span>
                  <div><h2>Add your photos</h2><p>Phone photos are perfect. Add up to 6.</p></div>
                </div>
                <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={handleUpload} />
                <button className={previewUrl ? "drop-zone has-preview" : "drop-zone"} onClick={() => inputRef.current?.click()}>
                  {previewUrl ? (
                    <><img src={previewUrl} alt="Your uploaded product" /><span className="replace-pill">Change photo</span></>
                  ) : (
                    <><span className="upload-icon">↥</span><strong>Drop photos here or choose from device</strong><small>JPG, PNG or HEIC · up to 15 MB each</small></>
                  )}
                </button>
                {fileName && <p className="file-ready"><span>✓</span>{fileName} <small>ready</small></p>}

                <div className="divider"><span>and</span></div>
                <div className="input-step">
                  <span className="step-number">2</span>
                  <div><h2>Tell Aava about it</h2><p>Share fabric, size, cost or anything you remember.</p></div>
                </div>
                <div className={recording ? "voice-box recording" : "voice-box"}>
                  <button className="record-button" onClick={toggleRecording} aria-label={recording ? "Stop recording" : "Start voice recording"}>
                    {recording ? "■" : "●"}
                  </button>
                  <div>
                    <strong>{recording ? "Listening… tap to finish" : voiceReady ? "Voice note transcribed" : "Tap to record a voice note"}</strong>
                    <small>{recording ? "Speak naturally in any language" : voiceReady ? voiceTranscript || "Transcribing your voice note…" : "Hindi · English · Gujarati · Marathi"}</small>
                  </div>
                  <div className="wave" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
                </div>

                <label className="seller-notes">
                  <span>Or type what you know</span>
                  <textarea value={sellerContext} onChange={(event) => setSellerContext(event.target.value)} placeholder="Fabric, cost price, sizes, delivery, or anything else…" rows={3} />
                </label>

                <button className="primary full" onClick={runAgent} disabled={agentState === "empty" || agentState === "working"}>
                  {agentState === "working" ? "Aava is working…" : "✦ Create my listing"}
                </button>
                {agentError && <p className="agent-error" role="alert">{agentError}</p>}
                <p className="privacy-note">Your photos stay private until you publish.</p>
              </section>

              <section className="result-card" aria-live="polite">
                {agentState === "empty" && <EmptyResult />}
                {agentState === "ready" && <ReadyResult />}
                {agentState === "working" && <WorkingResult />}
                {(agentState === "draft" || agentState === "published") && (
                  <DraftResult
                    price={price}
                    setPrice={setPrice}
                    published={agentState === "published"}
                    onPublish={publish}
                    analysis={analysis}
                    imageUrl={generatedImageUrl || previewUrl}
                    onGenerateImage={generateCatalogImage}
                    generatingImage={generatingImage}
                  />
                )}
              </section>
            </div>
          </div>
        )}

        {view === "storefront" && <Storefront onBack={() => setView("home")} />}
      </main>

      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </div>
  );
}

function ProductSection({ onSeeAll, published }: { onSeeAll: () => void; published: boolean }) {
  return (
    <section className="product-section">
      <div className="section-heading">
        <div><p className="eyebrow">YOUR COLLECTION</p><h2>Recently added</h2></div>
        <button className="text-link" onClick={onSeeAll}>View all products <span>→</span></button>
      </div>
      <ProductGrid published={published} />
    </section>
  );
}

function ProductGrid({ large = false, published }: { large?: boolean; published: boolean }) {
  const rows = published ? [{ ...products[0], status: "Live" }, ...products.slice(1)] : products;
  return (
    <div className={large ? "product-grid large" : "product-grid"}>
      {rows.map((product, index) => (
        <article className="product-card" key={`${product.name}-${index}`}>
          <DemoCatalogImage className="product-image" position={product.position} alt={product.name}>
            <span className={product.status === "Live" ? "status live" : "status draft"}>{product.status}</span>
          </DemoCatalogImage>
          <div className="product-info">
            <div><h3>{product.name}</h3><p>{product.meta}</p></div>
            <strong>{product.price}</strong>
          </div>
          <div className="product-footer"><span>{product.views}</span><button>Edit <span>→</span></button></div>
        </article>
      ))}
      {large && products.concat(products).slice(0, 3).map((product, index) => (
        <article className="product-card muted-card" key={`extra-${index}`}>
          <DemoCatalogImage className="product-image" position={product.position} alt={["Saanjh Tissue Saree", "Kesar Everyday Kurta", "Noor Wedding Lehenga"][index]}><span className="status live">Live</span></DemoCatalogImage>
          <div className="product-info"><div><h3>{["Saanjh Tissue Saree", "Kesar Everyday Kurta", "Noor Wedding Lehenga"][index]}</h3><p>{product.meta}</p></div><strong>{["₹3,200", "₹1,590", "₹7,400"][index]}</strong></div>
          <div className="product-footer"><span>{["62 views", "141 views", "88 views"][index]}</span><button>Edit <span>→</span></button></div>
        </article>
      ))}
    </div>
  );
}

function EmptyResult() {
  return <div className="result-empty"><div className="result-orbit"><span>आ</span><i /><i /><i /></div><h2>Your finished listing will appear here</h2><p>Add a photo and a few words. Aava will understand the garment, write the story, and suggest a smart selling price.</p><div className="capability-list"><span>✦ Product details</span><span>₹ Smart pricing</span><span>▣ Social captions</span></div></div>;
}

function ReadyResult() {
  return <div className="result-empty ready"><div className="ready-check">✓</div><h2>Aava has enough to begin</h2><p>For the best price suggestion, mention what the piece cost you and whether delivery is included.</p><div className="tip-box"><strong>Try saying</strong><p>“I bought this for ₹1,450, and I want at least ₹700 profit.”</p></div></div>;
}

function WorkingResult() {
  return <div className="working-result"><div className="aava-thinking"><BrandMark /><span /><span /></div><p className="eyebrow">AAVA IS CREATING</p><h2>Reading the weave and listening to your story…</h2><div className="progress-steps"><p className="done"><span>✓</span>Product recognised</p><p className="active"><span>✦</span>Writing a warm description</p><p><span>3</span>Checking a fair market price</p><p><span>4</span>Preparing social posts</p></div></div>;
}

function DraftResult({
  price,
  setPrice,
  published,
  onPublish,
  analysis,
  imageUrl,
  onGenerateImage,
  generatingImage,
}: {
  price: string;
  setPrice: (value: string) => void;
  published: boolean;
  onPublish: () => void;
  analysis: ProductAnalysis | null;
  imageUrl: string;
  onGenerateImage: () => void;
  generatingImage: boolean;
}) {
  const draft = analysis ?? {
    title: "Neelam Handloom Cotton-Silk Saree",
    fabric: "Cotton-silk",
    color: "Indigo",
    work: "Woven gold border",
    occasions: ["Festive"],
    description: "A deep indigo saree with a quietly beautiful handwoven gold border. Light, elegant, and easy to drape—made for festive evenings and thoughtful gifting.",
    price_suggestion: { min: 2200, max: 2800, recommended: 2490, rationale: "Based on similar handloom sarees and the seller’s estimated cost.", confidence: .92 },
  };

  return (
    <div className="draft-result">
      <div className="draft-top"><div><p className="eyebrow">YOUR LISTING IS READY</p><h2>Beautiful work, {merchantIdentity.name}.</h2></div><span>{Math.round(draft.price_suggestion.confidence * 100)}% confident</span></div>
      <div className="draft-body">
        {imageUrl ? <div className="draft-image user-draft-image"><img src={imageUrl} alt={draft.title} /><button onClick={onGenerateImage} disabled={generatingImage}>{generatingImage ? "Creating…" : "✦ Create catalog image"}</button></div> : <DemoCatalogImage className="draft-image" position="left" alt={draft.title}><button onClick={onGenerateImage} disabled={generatingImage}>{generatingImage ? "Creating…" : "✦ Create catalog image"}</button></DemoCatalogImage>}
        <div className="draft-content">
          <div className="edit-label"><span>Product title</span><button>✎ Edit</button></div>
          <h3>{draft.title}</h3>
          <div className="tags"><span>{draft.fabric}</span><span>{draft.color}</span><span>{draft.work}</span>{draft.occasions.slice(0, 2).map((occasion) => <span key={occasion}>{occasion}</span>)}</div>
          <div className="price-panel">
            <div><p>Aava’s suggested price</p><label>₹ <input aria-label="Selling price" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} /></label></div>
            <div><small>Suggested range</small><strong>₹{Math.round(draft.price_suggestion.min).toLocaleString("en-IN")}–₹{Math.round(draft.price_suggestion.max).toLocaleString("en-IN")}</strong><em>AI recommendation</em></div>
          </div>
          <div className="price-reason">{draft.price_suggestion.rationale}</div>
          <div className="edit-label"><span>Description</span><button>✎ Edit</button></div>
          <p className="description">{draft.description}</p>
          <div className="channel-row"><span>Ready for</span><b>◎ Instagram</b><b>◉ WhatsApp</b><b>◫ Storefront</b></div>
        </div>
      </div>
      <div className="draft-actions"><button className="secondary">Save as draft</button><button className="primary" onClick={onPublish} disabled={published}>{published ? "✓ Published" : "Publish everywhere →"}</button></div>
    </div>
  );
}

function Storefront({ onBack }: { onBack: () => void }) {
  return (
    <div className="storefront-page">
      <div className="store-preview-bar"><button onClick={onBack}>← Back to Aava</button><span><i /> Your storefront is live</span><button>Copy shop link</button></div>
      <header className="shop-header"><div className="shop-brand"><span>M</span><div><strong>{merchantIdentity.boutiqueName.toUpperCase()}</strong><small>by {merchantIdentity.name}</small></div></div><nav><a href="#collection">New arrivals</a><a href="#collection">Sarees</a><a href="#collection">Kurta sets</a><a href="#about">Our story</a></nav><button>◉ WhatsApp us</button></header>
      <section className="shop-hero"><div><p>THE MONSOON EDIT</p><h1>Made slowly.<br />Worn beautifully.</h1><span>Thoughtful Indian wear, handpicked from weavers and makers across the country.</span><a href="#collection">Explore the collection →</a></div><DemoCatalogImage className="shop-hero-image" position="left" alt="Neelam Handloom Saree"><span>New arrival</span></DemoCatalogImage></section>
      <section className="shop-collection" id="collection"><p>FRESHLY ADDED</p><h2>Pieces you’ll keep reaching for</h2><div className="shop-grid">{products.map((product) => <article key={product.name}><DemoCatalogImage position={product.position} alt={product.name}><button aria-label={`Save ${product.name}`}>♡</button></DemoCatalogImage><h3>{product.name}</h3><p>{product.meta.split("·")[0]}</p><strong>{product.price}</strong><button className="order-button">Enquire on WhatsApp</button></article>)}</div></section>
      <section className="shop-story" id="about"><p>“Every piece in {merchantIdentity.boutiqueName} is chosen the way I would choose for a friend—with care, honesty, and a love for Indian craft.”</p><span>— {merchantIdentity.name}</span></section>
    </div>
  );
}
