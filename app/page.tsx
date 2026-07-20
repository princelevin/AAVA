"use client";

import { ChangeEvent, useRef, useState } from "react";

type View = "home" | "products" | "studio" | "storefront";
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

export default function Home() {
  const [view, setView] = useState<View>("home");
  const [agentState, setAgentState] = useState<AgentState>("empty");
  const [fileName, setFileName] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [recording, setRecording] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [price, setPrice] = useState("2490");
  const [toast, setToast] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setPreviewUrl(URL.createObjectURL(file));
    setAgentState("ready");
  }

  function toggleRecording() {
    if (!recording) {
      setRecording(true);
      setVoiceReady(false);
      return;
    }
    setRecording(false);
    setVoiceReady(true);
    setAgentState((current) => current === "empty" ? "ready" : current);
  }

  function runAgent() {
    setAgentState("working");
    window.setTimeout(() => setAgentState("draft"), 1800);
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
              onClick={() => setView(item.id)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.id === "products" && <small>12</small>}
            </button>
          ))}
        </nav>

        <div className="sidebar-grow" />
        <div className="plan-card">
          <div className="plan-icon">✦</div>
          <strong>Aava is learning</strong>
          <p>4 of 10 AI listings used this month</p>
          <div className="meter"><span /></div>
          <button>View your plan</button>
        </div>
        <div className="profile-row">
          <span className="avatar">M</span>
          <span><strong>Meera Shah</strong><small>Vanya by Meera</small></span>
          <button aria-label="Open account menu">•••</button>
        </div>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <span className="mobile-brand"><BrandMark /> aava</span>
            <p>{view === "storefront" ? "Your public shop" : "Monday, 20 July"}</p>
          </div>
          <div className="top-actions">
            <button className="language">EN <span>⌄</span></button>
            <button className="notification" aria-label="Notifications">♢<i /></button>
            <button className="primary compact" onClick={() => { setView("studio"); setAgentState("empty"); }}>
              <span>＋</span> Add product
            </button>
          </div>
        </header>

        {view === "home" && (
          <div className="page home-page">
            <section className="welcome-row">
              <div>
                <p className="eyebrow">NAMASTE, MEERA</p>
                <h1>Your shop is quietly growing.</h1>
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
                  <button onClick={() => { setView("studio"); inputRef.current?.click(); }}>
                    <span className="camera-symbol">⌾</span>
                    <strong>Add product photos</strong>
                    <small>From your phone or computer</small>
                  </button>
                  <span className="or">OR</span>
                  <button onClick={() => setView("studio")}>
                    <span className="mic-symbol">●</span>
                    <strong>Start with a voice note</strong>
                    <small>Speak in English, Hindi or Gujarati</small>
                  </button>
                </div>
                <button className="text-link" onClick={() => setView("studio")}>See how Aava creates a listing <span>→</span></button>
              </article>

              <aside className="suggestion-card">
                <p className="eyebrow">ONE SMALL WIN</p>
                <h3>Your indigo saree is getting noticed</h3>
                <div className="mini-product">
                  <div className="catalog-image position-left" />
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
              <button className="primary" onClick={() => setView("studio")}>＋ Add a product</button>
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
                <input ref={inputRef} type="file" accept="image/*" hidden onChange={handleUpload} />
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
                    <strong>{recording ? "Listening… tap to finish" : voiceReady ? "Voice note added · 0:18" : "Tap to record a voice note"}</strong>
                    <small>{recording ? "Speak naturally in any language" : voiceReady ? "“Indigo cotton silk… handwoven border…”" : "Hindi · English · Gujarati · Marathi"}</small>
                  </div>
                  <div className="wave" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
                </div>

                <button className="primary full" onClick={runAgent} disabled={agentState === "empty" || agentState === "working"}>
                  {agentState === "working" ? "Aava is working…" : "✦ Create my listing"}
                </button>
                <p className="privacy-note">Your photos stay private until you publish.</p>
              </section>

              <section className="result-card" aria-live="polite">
                {agentState === "empty" && <EmptyResult />}
                {agentState === "ready" && <ReadyResult />}
                {agentState === "working" && <WorkingResult />}
                {(agentState === "draft" || agentState === "published") && (
                  <DraftResult price={price} setPrice={setPrice} published={agentState === "published"} onPublish={publish} />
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
          <div className={`product-image catalog-image position-${product.position}`}>
            <span className={product.status === "Live" ? "status live" : "status draft"}>{product.status}</span>
            <button aria-label={`More options for ${product.name}`}>•••</button>
          </div>
          <div className="product-info">
            <div><h3>{product.name}</h3><p>{product.meta}</p></div>
            <strong>{product.price}</strong>
          </div>
          <div className="product-footer"><span>{product.views}</span><button>Edit <span>→</span></button></div>
        </article>
      ))}
      {large && products.concat(products).slice(0, 3).map((product, index) => (
        <article className="product-card muted-card" key={`extra-${index}`}>
          <div className={`product-image catalog-image position-${product.position}`}><span className="status live">Live</span><button>•••</button></div>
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

function DraftResult({ price, setPrice, published, onPublish }: { price: string; setPrice: (value: string) => void; published: boolean; onPublish: () => void }) {
  return (
    <div className="draft-result">
      <div className="draft-top"><div><p className="eyebrow">YOUR LISTING IS READY</p><h2>Beautiful work, Meera.</h2></div><span>92% confident</span></div>
      <div className="draft-body">
        <div className="draft-image catalog-image position-left"><button>✦ Enhance photo</button></div>
        <div className="draft-content">
          <div className="edit-label"><span>Product title</span><button>✎ Edit</button></div>
          <h3>Neelam Handloom Cotton-Silk Saree</h3>
          <div className="tags"><span>Handloom</span><span>Cotton-silk</span><span>Indigo</span><span>Festive</span></div>
          <div className="price-panel">
            <div><p>Aava’s suggested price</p><label>₹ <input aria-label="Selling price" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} /></label></div>
            <div><small>Expected profit</small><strong>₹1,040</strong><em>Good margin</em></div>
          </div>
          <div className="price-reason">Based on similar handloom sarees priced at ₹2,200–₹2,800 and your estimated cost of ₹1,450.</div>
          <div className="edit-label"><span>Description</span><button>✎ Edit</button></div>
          <p className="description">A deep indigo saree with a quietly beautiful handwoven gold border. Light, elegant, and easy to drape—made for festive evenings and thoughtful gifting.</p>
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
      <header className="shop-header"><div className="shop-brand"><span>VM</span><div><strong>VANYA</strong><small>by Meera</small></div></div><nav><a href="#collection">New arrivals</a><a href="#collection">Sarees</a><a href="#collection">Kurta sets</a><a href="#about">Our story</a></nav><button>◉ WhatsApp us</button></header>
      <section className="shop-hero"><div><p>THE MONSOON EDIT</p><h1>Made slowly.<br />Worn beautifully.</h1><span>Thoughtful Indian wear, handpicked from weavers and makers across the country.</span><a href="#collection">Explore the collection →</a></div><div className="shop-hero-image catalog-image position-left"><span>New arrival</span></div></section>
      <section className="shop-collection" id="collection"><p>FRESHLY ADDED</p><h2>Pieces you’ll keep reaching for</h2><div className="shop-grid">{products.map((product) => <article key={product.name}><div className={`catalog-image position-${product.position}`}><button aria-label={`Save ${product.name}`}>♡</button></div><h3>{product.name}</h3><p>{product.meta.split("·")[0]}</p><strong>{product.price}</strong><button className="order-button">Enquire on WhatsApp</button></article>)}</div></section>
      <section className="shop-story" id="about"><p>“Every piece in Vanya is chosen the way I would choose for a friend—with care, honesty, and a love for Indian craft.”</p><span>— Meera, Ahmedabad</span></section>
    </div>
  );
}
