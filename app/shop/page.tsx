"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ProductMedia } from "@/components/product-media";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

type Storefront = {
  businessName: string;
  displayName?: string | null;
  city?: string | null;
  instagramHandle?: string | null;
  storefrontSlug?: string | null;
};

type Product = {
  id: string;
  title: string;
  shortDescription?: string | null;
  description?: string | null;
  category?: string | null;
  fabric?: string | null;
  color?: string | null;
  price: number;
  currency: string;
  images: Array<{ id: string; type: string; altText?: string | null; url: string }>;
  seller?: Storefront | null;
  searchScore?: number;
  searchReason?: string;
};

type StorefrontResponse = {
  storefront: Storefront | null;
  products: Product[];
  count: number;
  totalMatched?: number;
  search: {
    query: string;
    interpretation: string;
    filters: { price_min?: number | null; price_max?: number | null; occasions?: string[]; categories?: string[]; colors?: string[] };
    unmatchedConstraints?: string[];
  } | null;
  error?: string;
};

const suggestions = [
  "Wedding guest under ₹3,000",
  "Elegant cotton for summer",
  "A festive saree in deep colours",
];

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

function titleCase(value?: string | null) {
  if (!value) return "Indian wear";
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function Brand({ storefront }: { storefront: Storefront | null }) {
  if (storefront) {
    return <Link className="shop-logo merchant" href="/shop"><span>{storefront.businessName.slice(0, 1)}</span><div><strong>{storefront.businessName}</strong><small>{storefront.displayName ? `by ${storefront.displayName}` : storefront.city ? `Made in ${storefront.city}` : "Independent Indian fashion"}</small></div></Link>;
  }
  return <Link className="shop-logo merchant" href="/shop"><span>आ</span><div><strong>Aava Boutique</strong><small>Independent Indian fashion</small></div></Link>;
}

export default function ShopPage() {
  const searchParams = useSearchParams();
  const storefrontSlug = searchParams.get("storefront") ?? "";
  const initialQuery = searchParams.get("q") ?? "";
  const [query, setQuery] = useState(initialQuery);
  const [activeQuery, setActiveQuery] = useState(initialQuery);
  const [data, setData] = useState<StorefrontResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sort, setSort] = useState<"recommended" | "low" | "high">("recommended");
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isMerchant, setIsMerchant] = useState(false);

  useEffect(() => {
    let active = true;
    try {
      const supabase = createBrowserSupabaseClient();
      void supabase.auth.getUser().then(({ data: { user } }) => {
        if (active) setIsMerchant(Boolean(user));
      });
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) setIsMerchant(Boolean(session?.user));
      });
      return () => {
        active = false;
        subscription.unsubscribe();
      };
    } catch {
      return () => { active = false; };
    }
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function loadProducts() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ limit: "18" });
        if (activeQuery) params.set("q", activeQuery);
        if (storefrontSlug) params.set("storefront", storefrontSlug);
        const response = await fetch(`/api/storefront/products?${params.toString()}`, { signal: controller.signal });
        const result = await response.json() as StorefrontResponse;
        if (!response.ok) throw new Error(result.error ?? "This collection could not be loaded.");
        if (active) setData(result);
      } catch (caught) {
        if (active && !(caught instanceof DOMException && caught.name === "AbortError")) {
          setError(caught instanceof Error ? caught.message : "This collection could not be loaded.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadProducts();
    return () => { active = false; controller.abort(); };
  }, [activeQuery, storefrontSlug, reloadKey]);

  const products = useMemo(() => {
    const rows = [...(data?.products ?? [])];
    if (sort === "low") return rows.sort((a, b) => Number(a.price) - Number(b.price));
    if (sort === "high") return rows.sort((a, b) => Number(b.price) - Number(a.price));
    return rows;
  }, [data?.products, sort]);

  function search(event?: FormEvent) {
    event?.preventDefault();
    const trimmed = query.trim();
    if (trimmed && trimmed.length < 2) return;
    setActiveQuery(trimmed);
    const params = new URLSearchParams();
    if (trimmed) params.set("q", trimmed);
    if (storefrontSlug) params.set("storefront", storefrontSlug);
    window.history.replaceState(null, "", `/shop${params.size ? `?${params.toString()}` : ""}`);
  }

  function applySuggestion(value: string) {
    setQuery(value);
    setActiveQuery(value);
    const params = new URLSearchParams({ q: value });
    if (storefrontSlug) params.set("storefront", storefrontSlug);
    window.history.replaceState(null, "", `/shop?${params.toString()}`);
  }

  function clearSearch() {
    setQuery("");
    setActiveQuery("");
    const suffix = storefrontSlug ? `?storefront=${encodeURIComponent(storefrontSlug)}` : "";
    window.history.replaceState(null, "", `/shop${suffix}`);
  }

  function focusStorefrontSearch() {
    const input = document.getElementById("shop-search") as HTMLInputElement | null;
    if (!input) return;
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus({ preventScroll: true });
    input.select();
  }

  function sessionId() {
    const storageKey = "aava-storefront-session";
    const existing = window.localStorage.getItem(storageKey);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(storageKey, created);
    return created;
  }

  function openProduct(product: Product) {
    setSelectedProduct(product);
    const image = product.images.find((item) => item.type === "catalog") ?? product.images[0];
    void fetch(`/api/storefront/products/${product.id}/visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sessionId(), source: activeQuery ? "search" : "storefront", imageType: image?.type }),
      keepalive: true,
    });
  }

  function enquire(product: Product) {
    const message = `Hello ${product.seller?.businessName ?? "the boutique"}, I am interested in ${product.title} (${money(Number(product.price), product.currency)}). Is it available?`;
    void fetch(`/api/storefront/products/${product.id}/enquiry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sessionId(), channel: "whatsapp", message }),
      keepalive: true,
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  const store = data?.storefront ?? null;
  return (
    <main className="customer-shop">
      <header className="customer-shop-header">
        <Brand storefront={store} />
        <nav aria-label="Store navigation"><a href="#collection">New arrivals</a><a href="#collection">Sarees</a><a href="#collection">Kurta sets</a><a href="#story">Our story</a></nav>
        <div className="customer-actions">
          {isMerchant && <Link className="merchant-dashboard-return" href="/dashboard">← Dashboard</Link>}
          <button type="button" aria-label="Search the collection" aria-controls="shop-search" title="Search the collection" onClick={focusStorefrontSearch}>⌕</button>
          <span>Thoughtfully selected</span>
        </div>
      </header>

      <section className="shop-search-hero" id="shop-search-section">
        <p>CURATED FOR REAL MOMENTS</p>
        <h1>What are you<br /><em>looking for?</em></h1>
        <p>Describe the occasion, your budget, a colour—or simply how you want to feel.</p>
        <form className="natural-search" onSubmit={search}>
          <span>✦</span>
          <input id="shop-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder='Try “something for a wedding under ₹2,000”' aria-label="Search products with natural language" />
          {query && <button type="button" className="search-clear" onClick={clearSearch} aria-label="Clear search">×</button>}
          <button type="submit" className="search-submit" disabled={loading}><span>{loading && activeQuery ? "Thinking…" : "Ask Aava"}</span><i>→</i></button>
        </form>
        <div className="search-suggestions"><span>Try</span>{suggestions.map((suggestion) => <button onClick={() => applySuggestion(suggestion)} key={suggestion}>{suggestion}</button>)}</div>
      </section>

      <section className="shop-results" id="collection">
        {data?.search && !loading && (
          <article className="ai-recommendation">
            <span className="recommendation-mark">आ</span>
            <div><small>AAVA&apos;S RECOMMENDATION</small><h2>{data.search.interpretation}</h2><p>{products.length ? `I found ${data.totalMatched ?? products.length} ${products.length === 1 ? "piece" : "pieces"} that fit what you described. I’ve placed the strongest matches first.` : "I couldn’t find an exact match in this collection yet. Try relaxing the budget or describing the occasion differently."}</p>
              <div className="interpreted-filters">{data.search.filters.price_max && <span>Under {money(data.search.filters.price_max, "INR")}</span>}{data.search.filters.occasions?.map((item) => <span key={item}>{titleCase(item)}</span>)}{data.search.filters.categories?.map((item) => <span key={item}>{titleCase(item)}</span>)}</div>
            </div>
            <button onClick={clearSearch}>See all pieces</button>
          </article>
        )}

        <div className="results-heading">
          <div><p>{activeQuery ? "SELECTED FOR YOU" : "THE LATEST EDIT"}</p><h2>{activeQuery ? "A thoughtful match" : "Pieces worth keeping"}</h2></div>
          <label><span>{loading ? "Finding pieces…" : `${products.length} ${products.length === 1 ? "piece" : "pieces"}`}</span><select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} aria-label="Sort products"><option value="recommended">Recommended</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label>
        </div>

        {error && <div className="shop-error" role="alert"><span>!</span><div><strong>The collection paused for a moment.</strong><p>{error}</p></div><button onClick={() => setReloadKey((value) => value + 1)}>Try again</button></div>}
        {loading && <div className="shop-product-grid" aria-label="Loading products">{Array.from({ length: 6 }).map((_, index) => <div className="shop-card-skeleton" key={index}><span /><i /><i /></div>)}</div>}
        {!loading && !error && products.length === 0 && <div className="empty-collection"><span>◇</span><h3>No pieces match just yet.</h3><p>Try a wider budget, another colour, or browse the full collection.</p><button onClick={clearSearch}>View all products</button></div>}
        {!loading && !error && products.length > 0 && <div className="shop-product-grid">{products.map((product, index) => <ProductCard product={product} index={index} onOpen={openProduct} key={product.id} />)}</div>}
      </section>

      <section className="shop-promise" id="story"><p>THE AAVA PROMISE</p><h2>Independent sellers.<br />Pieces with a point of view.</h2><div><span>01 <b>AI-curated discovery</b></span><span>02 <b>True-to-product images</b></span><span>03 <b>Direct from small sellers</b></span></div></section>
      <footer className="customer-shop-footer"><Brand storefront={store} /><p>Every purchase supports an independent Indian fashion business.</p><span>© 2026 Aava</span></footer>
      {selectedProduct && <ProductDialog product={selectedProduct} onClose={() => setSelectedProduct(null)} onEnquire={() => enquire(selectedProduct)} />}
    </main>
  );
}

function ProductCard({ product, index, onOpen }: { product: Product; index: number; onOpen: (product: Product) => void }) {
  const image = product.images.find((item) => item.type === "catalog") ?? product.images[0];
  return (
    <button type="button" className="customer-product-card" onClick={() => onOpen(product)} style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }} aria-label={`View ${product.title}`}>
      <div className="customer-product-image">
        <ProductMedia src={image?.url} alt={image?.altText ?? product.title} fallback={<div className="no-product-image"><span>आ</span><small>Image being prepared</small></div>} />
        <span className="product-category">{titleCase(product.category)}</span>
        {typeof product.searchScore === "number" && product.searchScore >= .8 && <span className="best-match">✦ Best match</span>}
      </div>
      <div className="customer-product-copy">
        <div><p>{product.seller?.businessName ?? "Independent seller"}</p><h3>{product.title}</h3></div>
        <strong>{money(Number(product.price), product.currency)}</strong>
        <span>{[product.fabric, product.color].filter(Boolean).join(" · ") || titleCase(product.category)}</span>
        {product.searchReason && <p className="match-reason"><i>✦</i>{product.searchReason}</p>}
      </div>
    </button>
  );
}

function ProductDialog({ product, onClose, onEnquire }: { product: Product; onClose: () => void; onEnquire: () => void }) {
  const image = product.images.find((item) => item.type === "catalog") ?? product.images[0];
  return <div className="storefront-product-modal" role="dialog" aria-modal="true" aria-labelledby="storefront-product-title">
    <button className="storefront-product-backdrop" onClick={onClose} aria-label="Close product details" />
    <section>
      <button className="storefront-product-close" onClick={onClose} aria-label="Close product details">×</button>
      <div className="storefront-product-detail-image"><ProductMedia src={image?.url} alt={image?.altText ?? product.title} fallback={<div className="no-product-image"><span>आ</span><small>Image being prepared</small></div>} /></div>
      <div className="storefront-product-detail-copy"><p>{product.seller?.businessName ?? "Independent boutique"}</p><h2 id="storefront-product-title">{product.title}</h2><strong>{money(Number(product.price), product.currency)}</strong><span>{[product.fabric, product.color, titleCase(product.category)].filter(Boolean).join(" · ")}</span><p>{product.description || product.shortDescription || "Ask the boutique owner for fabric, sizing, and delivery details."}</p><button onClick={onEnquire}>◉ Enquire on WhatsApp</button><small>This enquiry helps the boutique understand which products customers want.</small></div>
    </section>
  </div>;
}
