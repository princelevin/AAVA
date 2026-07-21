"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProductMedia } from "@/components/product-media";
import { SignOutButton } from "@/components/sign-out-button";

type DashboardProduct = {
  id: string;
  title: string;
  category: string;
  fabric?: string | null;
  color?: string | null;
  sku?: string | null;
  price?: number | null;
  status: string;
  stockQuantity: number;
  imageUrl?: string | null;
  imageType?: string | null;
  updatedAt: string;
};

type DashboardData = {
  profile: { id: string; email: string; ownerName: string; boutiqueName: string; storefrontSlug: string };
  metrics: { published: number; inProgress: number; total: number };
  products: DashboardProduct[];
  error?: string;
};

type ProductFilter = "all" | "published" | "in-progress";

const inProgressStatuses = new Set(["draft", "analyzing", "clarifying", "pricing", "generating", "pending_approval"]);

function money(value?: number | null) {
  if (value === null || value === undefined) return "Price pending";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ProductFilter>("all");
  const [search, setSearch] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function loadDashboard() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/dashboard", { cache: "no-store", signal: controller.signal });
        const result = await response.json() as DashboardData;
        if (!response.ok) throw new Error(result.error ?? "Your catalog could not be loaded.");
        if (active) setData(result);
      } catch (caught) {
        if (active && !(caught instanceof DOMException && caught.name === "AbortError")) {
          setError(caught instanceof Error ? caught.message : "Your catalog could not be loaded.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadDashboard();
    return () => { active = false; controller.abort(); };
  }, [reloadKey]);

  const products = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.products ?? []).filter((product) => {
      if (filter === "published" && product.status !== "published") return false;
      if (filter === "in-progress" && !inProgressStatuses.has(product.status)) return false;
      if (!query) return true;
      return [product.title, product.category, product.fabric, product.color, product.sku]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }, [data?.products, filter, search]);

  const nextProduct = data?.products.find((product) => inProgressStatuses.has(product.status));
  const firstPublished = data?.products.find((product) => product.status === "published");
  const showFullCatalog = filter !== "all" || Boolean(search.trim());
  const visibleProducts = showFullCatalog ? products : products.slice(0, 6);
  const profile = data?.profile;
  const ownerName = profile?.ownerName ?? "Merchant";
  const boutiqueName = profile?.boutiqueName ?? "Your boutique";
  const storefrontHref = profile ? `/shop?storefront=${encodeURIComponent(profile.storefrontSlug)}` : "/shop";

  async function deleteProduct(product: DashboardProduct) {
    if (!window.confirm(`Delete “${product.title}”? This permanently removes the product and its stored media.`)) return;
    setDeletingProductId(product.id);
    setError("");
    try {
      const response = await fetch(`/api/products/${product.id}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "This product could not be deleted.");
      setData((current) => {
        if (!current) return current;
        const remaining = current.products.filter((item) => item.id !== product.id);
        return {
          ...current,
          products: remaining,
          metrics: {
            published: remaining.filter((item) => item.status === "published").length,
            inProgress: remaining.filter((item) => inProgressStatuses.has(item.status)).length,
            total: remaining.length,
          },
        };
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This product could not be deleted.");
    } finally {
      setDeletingProductId(null);
    }
  }

  return (
    <div className="dashboard-shell">
      <aside className="dashboard-sidebar">
        <Link className="dashboard-brand" href="/dashboard"><span>आ</span><strong>aava</strong></Link>
        <small>Your commerce saathi</small>
        <nav aria-label="Merchant navigation">
          <Link href="/dashboard" className="active"><span>⌂</span>Home</Link>
          <a href="#catalog"><span>▦</span>Products{data && <b>{data.metrics.total}</b>}</a>
          <Link href="/products/new"><span>✦</span>AI Studio</Link>
          <Link href={storefrontHref}><span>◫</span>Storefront</Link>
          <Link href="/growth"><span>↗</span>Growth</Link>
        </nav>
        <div className="dashboard-sidebar-spacer" />
        <div className="dashboard-profile" aria-label={`${ownerName}, ${boutiqueName}`}>
          <span>{ownerName.slice(0, 1).toUpperCase()}</span><div><strong>{ownerName}</strong><small>{boutiqueName}</small></div><SignOutButton compact />
        </div>
      </aside>

      <main className="dashboard-main">
        <header className="dashboard-topbar">
          <span>{boutiqueName.toUpperCase()} · MERCHANT WORKSPACE</span>
          <div><SignOutButton /><Link href="/products/new">＋ Add product</Link></div>
        </header>

        <div className="dashboard-content">
          <section className="dashboard-welcome">
            <div><p>{`NAMASTE, ${ownerName.toUpperCase()}`}</p><h1>Your real catalog,<br /><em>all in one place.</em></h1><span>Every count and product below belongs only to {boutiqueName}.</span></div>
            <Link href={storefrontHref}>View storefront <span>→</span></Link>
          </section>

          <section className="dashboard-metrics" aria-label="Catalog status">
            <Metric icon="✓" label="Published products" value={data?.metrics.published ?? 0} detail="Visible in the storefront" tone="green" loading={loading} />
            <Metric icon="✦" label="Products in progress" value={data?.metrics.inProgress ?? 0} detail="Draft, AI processing, or review" tone="violet" loading={loading} />
            <Metric icon="▦" label="Total products" value={data?.metrics.total ?? 0} detail="All database product records" tone="gold" loading={loading} />
          </section>

          <section className="dashboard-action-grid">
            <article className="dashboard-create-card">
              <div><p>AAVA AI STUDIO</p><h2>Turn one phone photo into a polished listing.</h2><span>Capture the garment, speak in English or Telugu, and let Aava prepare the product profile.</span></div>
              <div><Link href="/products/new"><span>⌾</span><strong>Add product photos</strong><small>Use your camera or photo library</small></Link><Link href="/products/new"><span>●</span><strong>Start with a voice note</strong><small>English and Telugu supported</small></Link></div>
            </article>

            <aside className="dashboard-next-card">
              <p>NEXT USEFUL STEP</p>
              {nextProduct ? <>
                <h3>Continue {nextProduct.title}</h3>
                <ProductMiniature product={nextProduct} />
                <span>This product is currently {titleCase(nextProduct.status)}. Continue the workflow to move it closer to publishing.</span>
                <Link href={`/products/${nextProduct.id}`}>Continue workflow →</Link>
              </> : firstPublished ? <>
                <h3>Your storefront has live products</h3>
                <ProductMiniature product={firstPublished} />
                <span>Share the storefront or open Growth to see visits, enquiries, and completed sales.</span>
                <Link href={storefrontHref}>Open storefront →</Link>
              </> : <>
                <h3>Start your first product</h3>
                <div className="dashboard-empty-mark">आ</div>
                <span>Add photos and a short voice note. Your first real catalog record will appear here automatically.</span>
                <Link href="/products/new">Create a product →</Link>
              </>}
            </aside>
          </section>

          <section className="dashboard-catalog" id="catalog">
            <header><div><p>YOUR COLLECTION</p><h2>Products</h2></div>{data && data.metrics.total > 0 && <span>{data.metrics.total} total</span>}</header>
            <div className="dashboard-toolbar">
              <label><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products" aria-label="Search products" /></label>
              <div role="group" aria-label="Filter products">
                <button className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}>All {data?.metrics.total ?? 0}</button>
                <button className={filter === "published" ? "selected" : ""} onClick={() => setFilter("published")}>Published {data?.metrics.published ?? 0}</button>
                <button className={filter === "in-progress" ? "selected" : ""} onClick={() => setFilter("in-progress")}>In progress {data?.metrics.inProgress ?? 0}</button>
              </div>
            </div>

            {error && <div className="dashboard-error" role="alert"><div><strong>Catalog unavailable</strong><p>{error}</p></div><button onClick={() => setReloadKey((value) => value + 1)}>Try again</button></div>}
            {loading && <div className="dashboard-product-grid" aria-label="Loading products">{Array.from({ length: 3 }).map((_, index) => <div className="dashboard-product-skeleton" key={index}><span /><i /><i /></div>)}</div>}
            {!loading && !error && data?.metrics.total === 0 && <EmptyCatalog boutiqueName={boutiqueName} />}
            {!loading && !error && data && data.metrics.total > 0 && visibleProducts.length === 0 && <div className="dashboard-empty-state"><span>◇</span><h3>No products match this view.</h3><p>Try another search or change the status filter.</p><button onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</button></div>}
            {!loading && !error && visibleProducts.length > 0 && <ProductGrid products={visibleProducts} deletingProductId={deletingProductId} onDelete={deleteProduct} />}
          </section>
        </div>
      </main>
    </div>
  );
}

function Metric({ icon, label, value, detail, tone, loading }: { icon: string; label: string; value: number; detail: string; tone: string; loading: boolean }) {
  return <article><span className={tone}>{icon}</span><div><small>{label}</small><strong>{loading ? "—" : value}</strong><p>{detail}</p></div></article>;
}

function ProductMiniature({ product }: { product: DashboardProduct }) {
  return <div className="dashboard-mini-product"><ProductMedia src={product.imageUrl} alt={product.title} fallback={<span>आ</span>} /><div><strong>{product.title}</strong><small>{titleCase(product.category)} · {money(product.price)}</small></div></div>;
}

function ProductGrid({ products, deletingProductId, onDelete }: { products: DashboardProduct[]; deletingProductId: string | null; onDelete: (product: DashboardProduct) => void }) {
  return <div className="dashboard-product-grid">{products.map((product) => (
    <article className="dashboard-product-card" key={product.id}>
      <Link className="dashboard-product-media" href={`/products/${product.id}`} aria-label={`Open ${product.title}`}>
        <ProductMedia className={product.status === "published" ? "catalog-card-image" : "pending-card-image"} src={product.imageUrl} alt={product.title} fallback={<div><span>आ</span><small>Image not added yet</small></div>} />
        <b className={product.status === "published" ? "published" : "progress"}>{titleCase(product.status)}</b>
      </Link>
      <button className="dashboard-product-delete" type="button" disabled={deletingProductId === product.id} onClick={() => onDelete(product)} aria-label={`Delete ${product.title}`}>
        {deletingProductId === product.id ? "Deleting…" : "Delete"}
      </button>
      <div className="dashboard-product-copy"><div><h3>{product.title}</h3><p>{[product.fabric, product.color, titleCase(product.category)].filter(Boolean).join(" · ")}</p></div><strong>{money(product.price)}</strong></div>
      <footer><span>{product.stockQuantity} {product.stockQuantity === 1 ? "piece" : "pieces"}</span><Link href={`/products/${product.id}`}>{product.status === "published" ? "View" : "Continue"} →</Link></footer>
    </article>
  ))}</div>;
}

function EmptyCatalog({ boutiqueName }: { boutiqueName: string }) {
  return <div className="dashboard-empty-state"><span>आ</span><h3>No products yet.</h3><p>{boutiqueName} has a fresh workspace. Add your first product and it will appear here—other merchants&apos; records are never mixed in.</p><Link href="/products/new">＋ Add your first product</Link></div>;
}
