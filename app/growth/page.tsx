"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { merchantIdentity } from "@/lib/merchant";

type Lever = { title: string; action: string; why: string; expected_impact: string; priority: "high" | "medium" | "test"; metric_to_watch: string; evidence: "merchant_data" | "catalog_signal" | "hypothesis" };
type GrowthPlan = { headline: string; summary: string; gap_amount: number; gap_percent: number; levers: Lever[]; weekly_focus: string[] };
type GrowthData = {
  metrics: { productsListed: number; drafts: number; revenue: number; orders: number; averageOrderValue: number; storefrontViews: number; enquiries: number; enquiryRate: number; analyticsAvailable: boolean };
  target: number;
  gap: number;
  history: Array<{ date: string; revenue: number; orders: number }>;
  signals: { priceBuckets: Record<string, number>; categories: Array<{ category: string; count: number }>; lifestyleCoverage: number; campaignCoverage: number; engagement: { catalog: number; lifestyle: number } | null };
  plan: GrowthPlan | null;
  analysedAt?: string | null;
  error?: string;
};

const demoPlan: GrowthPlan = {
  headline: "The next ₹32,400 is hiding in your assortment—not in more discounting.",
  summary: "Your storefront is attracting interest, but the catalog has a gap in accessible occasionwear. A tighter price ladder and more lifestyle coverage can turn more browsers into enquiries.",
  gap_amount: 32_400,
  gap_percent: 76,
  levers: [
    { title: "Fill the ₹800–₹1,200 gap", action: "Add 3 versatile kurtis or everyday sets in the ₹800–₹1,200 range this month.", why: "Only one current product gives budget-conscious shoppers an entry point into your collection.", expected_impact: "+₹9k–₹14k potential", priority: "high", metric_to_watch: "Enquiries by price band", evidence: "catalog_signal" },
    { title: "Lead with lifestyle imagery", action: "Create lifestyle images for the 5 products that currently have catalog-only presentation.", why: "Your lifestyle images receive 40% more engagement than catalog-only images this month.", expected_impact: "+8–12% enquiry rate", priority: "high", metric_to_watch: "Image engagement", evidence: "merchant_data" },
    { title: "Build a wedding-ready edit", action: "Group 4 premium pieces into a wedding guest collection and share it twice this week.", why: "Wedding and festive pieces make up your highest-value price band but are not merchandised together.", expected_impact: "+₹7k–₹11k potential", priority: "medium", metric_to_watch: "Collection enquiries", evidence: "catalog_signal" },
  ],
  weekly_focus: ["Publish one ₹800–₹1,200 product by Wednesday", "Add lifestyle imagery to your top two viewed products", "Share one wedding edit on Instagram and WhatsApp"],
};

const demoData: GrowthData = {
  metrics: { productsListed: 12, drafts: 3, revenue: 42_600, orders: 18, averageOrderValue: 2_367, storefrontViews: 1_284, enquiries: 38, enquiryRate: .0296, analyticsAvailable: true },
  target: 75_000,
  gap: 32_400,
  history: [
    { date: "2026-07-01", revenue: 2200, orders: 1 }, { date: "2026-07-03", revenue: 4600, orders: 2 }, { date: "2026-07-05", revenue: 1800, orders: 1 }, { date: "2026-07-07", revenue: 6100, orders: 3 }, { date: "2026-07-09", revenue: 3200, orders: 1 }, { date: "2026-07-11", revenue: 7900, orders: 3 }, { date: "2026-07-13", revenue: 4500, orders: 2 }, { date: "2026-07-15", revenue: 2500, orders: 1 }, { date: "2026-07-17", revenue: 5800, orders: 2 }, { date: "2026-07-19", revenue: 4000, orders: 2 }],
  signals: { priceBuckets: { under_800: 1, from_800_to_1200: 1, from_1200_to_2000: 5, over_2000: 5 }, categories: [{ category: "saree", count: 5 }, { category: "kurta set", count: 4 }, { category: "lehenga", count: 3 }], lifestyleCoverage: .58, campaignCoverage: .42, engagement: { catalog: 250, lifestyle: 350 } },
  plan: demoPlan,
  analysedAt: new Date().toISOString(),
};

function money(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

export default function GrowthDashboardPage() {
  const [data, setData] = useState<GrowthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [demo, setDemo] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetInput, setTargetInput] = useState("75000");
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/growth", { cache: "no-store" });
        const result = await response.json() as GrowthData;
        if (!response.ok) throw new Error(result.error ?? "Growth metrics are not available.");
        if (active) {
          setData(result);
          setTargetInput(String(Math.round(result.target)));
        }
      } catch {
        if (active) {
          setData(demoData);
          setTargetInput(String(demoData.target));
          setDemo(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function analyseTarget() {
    const target = Number(targetInput);
    if (!Number.isFinite(target) || target < 1_000) {
      setError("Choose a monthly target of at least ₹1,000.");
      return;
    }
    setAnalysing(true);
    setError("");
    try {
      if (demo) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_500));
        const currentRevenue = demoData.metrics.revenue;
        const gap = Math.max(0, target - currentRevenue);
        setData({ ...demoData, target, gap, plan: { ...demoPlan, gap_amount: gap, gap_percent: currentRevenue ? Math.round((gap / currentRevenue) * 100) : 100, headline: gap === 0 ? "You’re already beyond this target. Let’s protect the momentum." : `Your clearest route to the next ${money(gap)} starts with the catalog.` } });
      } else {
        const response = await fetch("/api/growth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revenueTarget: target }) });
        const result = await response.json() as GrowthData;
        if (!response.ok || !result.plan) throw new Error(result.error ?? "Aava could not prepare a growth plan.");
        setData(result);
      }
      setTargetOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Aava could not prepare a growth plan.");
    } finally {
      setAnalysing(false);
    }
  }

  if (loading || !data) return <GrowthLoading />;
  const progress = data.target > 0 ? Math.min(100, Math.round((data.metrics.revenue / data.target) * 100)) : 0;
  const maxRevenue = Math.max(...data.history.map((row) => row.revenue), 1);
  const totalBucketProducts = Math.max(Object.values(data.signals.priceBuckets).reduce((sum, value) => sum + value, 0), 1);
  const lifestyleLift = data.signals.engagement && data.signals.engagement.catalog > 0 ? Math.round(((data.signals.engagement.lifestyle / data.signals.engagement.catalog) - 1) * 100) : null;

  return (
    <div className="growth-app">
      <aside className="growth-sidebar">
        <Link href="/" className="growth-brand"><span>आ</span><strong>aava</strong></Link><small>Your commerce saathi</small>
        <nav><Link href="/"><span>⌂</span>Home</Link><Link href="/"><span>▦</span>Products</Link><Link href="/products/new"><span>✦</span>AI Studio</Link><Link href="/shop"><span>◫</span>Storefront</Link><Link href="/growth" className="active"><span>↗</span>Growth</Link></nav>
        <div className="growth-side-note"><span>✦</span><strong>Aava is watching</strong><p>Catalog signals and sales patterns refresh as new data arrives.</p></div>
        <div className="growth-profile"><span>M</span><div><strong>{merchantIdentity.name}</strong><small>{merchantIdentity.boutiqueName}</small></div></div>
      </aside>

      <main className="growth-main">
        <header className="growth-topbar"><div><span>GROWTH OPERATOR</span>{demo && <b>PREVIEW DATA</b>}</div><div><button>July 2026⌄</button><Link href="/products/new">＋ Add product</Link></div></header>
        <div className="growth-content">
          <section className="growth-title"><div><p>YOUR MONTH IN MOTION</p><h1>Grow with intention,<br /><em>not guesswork.</em></h1><span>Aava turns your catalog and performance signals into a practical weekly plan.</span></div><button onClick={() => setTargetOpen(true)}><span>◎</span><div><small>MONTHLY TARGET</small><strong>{money(data.target)}</strong></div><i>✎</i></button></section>

          <section className="growth-metrics">
            <MetricCard icon="▦" label="Products listed" value={String(data.metrics.productsListed)} detail={`${data.metrics.drafts} drafts waiting`} accent="violet" />
            <MetricCard icon="₹" label="Revenue this month" value={money(data.metrics.revenue)} detail={data.metrics.analyticsAvailable ? `${data.metrics.orders} completed orders` : "Connect order data to track"} accent="gold" />
            <MetricCard icon="↗" label="Average order value" value={money(data.metrics.averageOrderValue)} detail={data.metrics.orders ? "Revenue ÷ completed orders" : "No completed orders yet"} accent="green" />
          </section>

          <section className="growth-overview-grid">
            <article className="revenue-chart-card">
              <header><div><p>REVENUE RHYTHM</p><h2>{money(data.metrics.revenue)} <small>month to date</small></h2></div><span><i /> Daily revenue</span></header>
              <div className="revenue-chart">{data.history.length ? data.history.map((row, index) => <div className="revenue-bar-wrap" key={`${row.date}-${index}`}><span className="revenue-bar" style={{ height: `${Math.max(5, (row.revenue / maxRevenue) * 100)}%` }}><i>{money(row.revenue)}</i></span><small>{new Date(`${row.date}T00:00:00`).getDate()}</small></div>) : Array.from({ length: 10 }).map((_, index) => <div className="revenue-bar-wrap empty" key={index}><span className="revenue-bar" style={{ height: "4%" }} /><small>{index * 2 + 1}</small></div>)}</div>
              <footer><span>1 JUL</span><i /><span>NOW</span></footer>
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
