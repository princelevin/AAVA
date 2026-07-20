"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SignOutButton } from "@/components/sign-out-button";

type Lever = { title: string; action: string; why: string; expected_impact: string; priority: "high" | "medium" | "test"; metric_to_watch: string; evidence: "merchant_data" | "catalog_signal" | "hypothesis" };
type GrowthPlan = { headline: string; summary: string; gap_amount: number; gap_percent: number; levers: Lever[]; weekly_focus: string[] };
type GrowthData = {
  profile: { id: string; email: string; ownerName: string; boutiqueName: string; storefrontSlug: string };
  metrics: { productsListed: number; drafts: number; revenue: number; orders: number; averageOrderValue: number; storefrontViews: number; enquiries: number; enquiryRate: number; analyticsAvailable: boolean };
  target: number;
  gap: number;
  history: Array<{ date: string; revenue: number; orders: number }>;
  signals: { priceBuckets: Record<string, number>; categories: Array<{ category: string; count: number }>; lifestyleCoverage: number; campaignCoverage: number; engagement: { catalog: number; lifestyle: number } | null };
  plan: GrowthPlan | null;
  analysedAt?: string | null;
  analyticsNote?: string | null;
  error?: string;
};

function money(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

export default function GrowthDashboardPage() {
  const [data, setData] = useState<GrowthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetInput, setTargetInput] = useState("75000");
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setError("");
      try {
        const response = await fetch("/api/growth", { cache: "no-store" });
        const result = await response.json() as GrowthData;
        if (!response.ok) throw new Error(result.error ?? "Growth metrics are not available.");
        if (active) {
          setData(result);
          setTargetInput(String(Math.round(result.target)));
        }
      } catch (caught) {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Growth metrics are not available.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reloadKey]);

  async function analyseTarget() {
    const target = Number(targetInput);
    if (!Number.isFinite(target) || target < 1_000) {
      setError("Choose a monthly target of at least ₹1,000.");
      return;
    }
    setAnalysing(true);
    setError("");
    try {
      const response = await fetch("/api/growth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revenueTarget: target }) });
      const result = await response.json() as GrowthData;
      if (!response.ok || !result.plan) throw new Error(result.error ?? "Aava could not prepare a growth plan.");
      setData(result);
      setTargetOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Aava could not prepare a growth plan.");
    } finally {
      setAnalysing(false);
    }
  }

  if (loading) return <GrowthLoading />;
  if (!data) return <GrowthError message={error || "Growth metrics are not available."} onRetry={() => { setError(""); setLoading(true); setReloadKey((value) => value + 1); }} />;
  const progress = data.target > 0 ? Math.min(100, Math.round((data.metrics.revenue / data.target) * 100)) : 0;
  const maxRevenue = Math.max(...data.history.map((row) => row.revenue), 1);
  const totalBucketProducts = Math.max(Object.values(data.signals.priceBuckets).reduce((sum, value) => sum + value, 0), 1);
  const lifestyleLift = data.signals.engagement && data.signals.engagement.catalog > 0 ? Math.round(((data.signals.engagement.lifestyle / data.signals.engagement.catalog) - 1) * 100) : null;
  const monthShort = new Intl.DateTimeFormat("en-IN", { month: "short" }).format(new Date()).toUpperCase();
  const storefrontHref = `/shop?storefront=${encodeURIComponent(data.profile.storefrontSlug)}`;

  return (
    <div className="growth-app">
      <aside className="growth-sidebar">
        <Link href="/dashboard" className="growth-brand"><span>आ</span><strong>aava</strong></Link><small>Your commerce saathi</small>
        <nav><Link href="/dashboard"><span>⌂</span>Home</Link><Link href="/dashboard#catalog"><span>▦</span>Products</Link><Link href="/products/new"><span>✦</span>AI Studio</Link><Link href={storefrontHref}><span>◫</span>Storefront</Link><Link href="/growth" className="active"><span>↗</span>Growth</Link></nav>
        <div className="growth-side-note"><span>✦</span><strong>Aava is watching</strong><p>Catalog signals and sales patterns refresh as new data arrives.</p></div>
        <div className="growth-profile"><span>{data.profile.ownerName.slice(0,1).toUpperCase()}</span><div><strong>{data.profile.ownerName}</strong><small>{data.profile.boutiqueName}</small></div><SignOutButton compact /></div>
      </aside>

      <main className="growth-main">
        <header className="growth-topbar"><div><span>GROWTH OPERATOR</span>{!data.metrics.analyticsAvailable && <b>ANALYTICS SETUP NEEDED</b>}</div><div><button>{new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date())}</button><Link href="/products/new">＋ Add product</Link></div></header>
        <div className="growth-content">
          <section className="growth-title"><div><p>YOUR MONTH IN MOTION</p><h1>Grow with intention,<br /><em>not guesswork.</em></h1><span>Aava turns your catalog and performance signals into a practical weekly plan.</span></div><button onClick={() => setTargetOpen(true)}><span>◎</span><div><small>MONTHLY TARGET</small><strong>{money(data.target)}</strong></div><i>✎</i></button></section>

          <section className="growth-metrics">
            <MetricCard icon="▦" label="Products listed" value={String(data.metrics.productsListed)} detail={`${data.metrics.drafts} drafts waiting`} accent="violet" />
            <MetricCard icon="◎" label="Storefront visits" value={String(data.metrics.storefrontViews)} detail="Product views this month" accent="violet" />
            <MetricCard icon="◉" label="Enquiries" value={String(data.metrics.enquiries)} detail={data.metrics.storefrontViews ? `${(data.metrics.enquiryRate * 100).toFixed(1)}% of visits` : "This month"} accent="green" />
            <MetricCard icon="₹" label="Revenue this month" value={money(data.metrics.revenue)} detail={data.metrics.analyticsAvailable ? "Paid and completed orders" : data.analyticsNote ?? "Analytics setup needed"} accent="gold" />
            <MetricCard icon="✓" label="Completed orders" value={String(data.metrics.orders)} detail="Paid or fulfilled this month" accent="green" />
            <MetricCard icon="↗" label="Average order value" value={money(data.metrics.averageOrderValue)} detail={data.metrics.orders ? "Revenue ÷ completed orders" : "No completed orders yet"} accent="gold" />
          </section>

          <section className="growth-overview-grid">
            <article className="revenue-chart-card">
              <header><div><p>REVENUE RHYTHM</p><h2>{money(data.metrics.revenue)} <small>month to date</small></h2></div><span><i /> Daily revenue</span></header>
              <div className="revenue-chart">{data.history.length ? data.history.map((row, index) => <div className="revenue-bar-wrap" key={`${row.date}-${index}`}><span className="revenue-bar" style={{ height: `${Math.max(5, (row.revenue / maxRevenue) * 100)}%` }}><i>{money(row.revenue)}</i></span><small>{new Date(`${row.date}T00:00:00`).getDate()}</small></div>) : Array.from({ length: 10 }).map((_, index) => <div className="revenue-bar-wrap empty" key={index}><span className="revenue-bar" style={{ height: "4%" }} /><small>{index * 2 + 1}</small></div>)}</div>
              <footer><span>1 {monthShort}</span><i /><span>NOW</span></footer>
            </article>
            <article className="target-progress-card">
              <p>TARGET PROGRESS</p><div className="growth-ring" style={{ "--progress": `${progress * 3.6}deg` } as React.CSSProperties}><span><strong>{progress}%</strong><small>achieved</small></span></div><div className="target-numbers"><span><small>REVENUE</small><strong>{money(data.metrics.revenue)}</strong></span><i /><span><small>GAP TO CLOSE</small><strong>{money(data.gap)}</strong></span></div><button onClick={() => setTargetOpen(true)}>Adjust target</button>
            </article>
          </section>

          <section className="aava-growth-plan">
            <header><div className="growth-ai-mark">आ<i /></div><div><p>AAVA&apos;S GROWTH READ</p><h2>{data.plan?.headline ?? "Set a target and Aava will map the route."}</h2><span>{data.plan?.summary ?? "Aava will analyse your assortment, price mix, image coverage and sales gap—without inventing performance signals."}</span></div><button onClick={() => setTargetOpen(true)}>{data.plan ? "Re-analyse ↻" : "Analyse my gap →"}</button></header>
            {data.plan && <div className="growth-levers">{data.plan.levers.map((lever, index) => <LeverCard lever={lever} index={index} key={`${lever.title}-${index}`} />)}</div>}
          </section>

          <section className="growth-bottom-grid">
            <article className="price-map-card"><header><div><p>CATALOG OPPORTUNITY</p><h2>Your price architecture</h2></div><span>{data.metrics.productsListed} live products</span></header><div className="price-bands">{Object.entries(data.signals.priceBuckets).map(([key, count], index) => <div key={key}><span><i style={{ width: `${Math.max(4, (count / totalBucketProducts) * 100)}%` }} className={`band-${index}`} /></span><strong>{count}</strong><small>{key === "under_800" ? "Under ₹800" : key === "from_800_to_1200" ? "₹800–₹1,200" : key === "from_1200_to_2000" ? "₹1,200–₹2,000" : "Above ₹2,000"}</small></div>)}</div><p className="price-insight"><span>✦</span>{data.signals.priceBuckets.from_800_to_1200 <= 1 ? "Your thinnest band is ₹800–₹1,200. Test 2–3 products here to create an easier entry point." : "Your price ladder has a healthy entry range. Keep testing which band converts best."}</p></article>
            <article className="image-signal-card"><header><div><p>CONTENT SIGNAL</p><h2>Images that work harder</h2></div><span>◎</span></header>{lifestyleLift !== null ? <div className="engagement-compare"><span><small>CATALOG</small><strong>{data.signals.engagement?.catalog}</strong><i style={{ height: "58%" }} /></span><span className="winner"><b>+{lifestyleLift}%</b><small>LIFESTYLE</small><strong>{data.signals.engagement?.lifestyle}</strong><i style={{ height: "82%" }} /></span></div> : <div className="engagement-empty"><span>◇</span><strong>No engagement comparison yet</strong><p>As storefront interactions arrive, Aava will compare catalog and lifestyle performance.</p></div>}<p className="image-insight"><span>✦</span>{lifestyleLift !== null ? `Lifestyle images are generating ${lifestyleLift}% more engagement. ${Math.round((1 - data.signals.lifestyleCoverage) * data.metrics.productsListed)} products still need one.` : `${Math.round(data.signals.lifestyleCoverage * 100)}% of live products have lifestyle imagery.`}</p></article>
            <article className="weekly-focus-card"><header><p>THIS WEEK&apos;S FOCUS</p><h2>Three small moves</h2></header><div>{(data.plan?.weekly_focus ?? ["Set a revenue target", "Publish one new product", "Add lifestyle imagery to a live product"]).slice(0,3).map((item, index) => <label key={item}><input type="checkbox" /><span>{String(index + 1).padStart(2,"0")}</span><p>{item}</p></label>)}</div><Link href="/products/new">Start with a product →</Link></article>
          </section>
        </div>
      </main>

      {targetOpen && <div className="target-modal" role="dialog" aria-modal="true" aria-labelledby="target-title"><button className="target-backdrop" onClick={() => !analysing && setTargetOpen(false)} aria-label="Close target dialog" /><section><button className="target-close" onClick={() => setTargetOpen(false)} disabled={analysing}>×</button><span className="target-icon">◎</span><p>SET YOUR NORTH STAR</p><h2 id="target-title">What would a good<br />month look like?</h2><span>Aava will analyse the gap and rebuild your action plan around this number.</span><label><small>MONTHLY REVENUE TARGET</small><div>₹ <input autoFocus inputMode="numeric" value={targetInput} onChange={(event) => setTargetInput(event.target.value.replace(/\D/g,""))} /></div></label>{data.metrics.revenue > 0 && <p className="target-context">Current revenue: {money(data.metrics.revenue)} · Proposed gap: {money(Math.max(0, Number(targetInput || 0) - data.metrics.revenue))}</p>}{error && <p className="target-error">{error}</p>}<button className="target-analyse" onClick={analyseTarget} disabled={analysing}>{analysing ? <><i /> Aava is analysing your gap…</> : "✦ Set target & build my plan"}</button><small className="target-footnote">You can change this any time.</small></section></div>}
    </div>
  );
}

function MetricCard({ icon, label, value, detail, accent }: { icon: string; label: string; value: string; detail: string; accent: string }) {
  return <article className="growth-metric-card"><span className={accent}>{icon}</span><div><small>{label}</small><strong>{value}</strong><p>{detail}</p></div><i>↗</i></article>;
}

function LeverCard({ lever, index }: { lever: Lever; index: number }) {
  return <article className="growth-lever"><header><span>{String(index + 1).padStart(2,"0")}</span><b className={lever.priority}>{lever.priority}</b></header><h3>{lever.title}</h3><p>{lever.action}</p><div><span>{lever.expected_impact}</span><small>{lever.evidence === "merchant_data" ? "Based on your data" : lever.evidence === "catalog_signal" ? "Catalog signal" : "Recommended test"}</small></div><details><summary>Why this lever?</summary><p>{lever.why}</p><small>Watch: {lever.metric_to_watch}</small></details></article>;
}

function GrowthLoading() {
  return <div className="growth-loading"><span>आ</span><p>Aava is reading your growth signals…</p><i /></div>;
}

function GrowthError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="workflow-error-page"><span>!</span><p className="capture-kicker"><i />GROWTH DATA</p><h1>The dashboard could not load.</h1><p>{message}</p><div><Link href="/dashboard">← Back to dashboard</Link><button className="primary" onClick={onRetry}>Try again</button></div></div>;
}
