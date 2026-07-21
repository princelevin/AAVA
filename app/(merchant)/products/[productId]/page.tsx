"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { clearCaptureDraftForProduct } from "@/lib/client/capture-draft";

type Phase = "processing" | "questions" | "generating" | "review" | "published" | "error";
type ReviewChoice = "approved" | "rejected";
type Positioning = "budget" | "mid" | "premium";
type VisualStyle = "auto" | "vintage" | "modern" | "elegant" | "minimal" | "festive" | "editorial";
type JobStatus = "queued" | "running" | "completed" | "failed";
type ReelStatus = "none" | "queued" | "in_progress" | "ready" | "failed";

const visualStyleOptions: Array<{ value: VisualStyle; label: string; detail: string }> = [
  { value: "auto", label: "Aava decides", detail: "Best fit for this piece" },
  { value: "vintage", label: "Vintage", detail: "Heritage warmth" },
  { value: "modern", label: "Modern", detail: "Fresh and contemporary" },
  { value: "elegant", label: "Elegant", detail: "Refined and graceful" },
  { value: "minimal", label: "Minimal", detail: "Clean, quiet luxury" },
  { value: "festive", label: "Festive", detail: "Rich celebratory glow" },
  { value: "editorial", label: "Editorial", detail: "Fashion-magazine drama" },
];

type MediaAsset = {
  id: string;
  origin?: string;
  type: string;
  imageUrl: string;
  altText?: string | null;
  reviewStatus?: string | null;
  fidelity?: { status?: string | null; flagged: boolean; score?: number | null; report?: Record<string, unknown> } | null;
};

type Analysis = {
  id: string;
  status: string;
  review_status: string;
  raw_response?: Record<string, unknown>;
  category?: string | null;
  fabric?: string | null;
  primary_color?: string | null;
  colors?: string[];
  occasions?: string[];
  styles?: string[];
  target_customer?: string | null;
  selling_points?: string[];
  confidence_scores?: { overall?: number };
  source_voice_transcript?: string | null;
  seller_context?: string | null;
};

type Pricing = {
  id: string;
  currency: string;
  cost_price?: number | null;
  suggested_min?: number | null;
  suggested_max?: number | null;
  recommended_price?: number | null;
  rationale?: string | null;
  confidence?: number | null;
  market_inputs?: { options?: PricingOption[]; recommended_strategy?: string };
  review_status?: string;
};

type PricingOption = {
  strategy: "fast_moving" | "balanced" | "higher_margin";
  price: number;
  reasoning: string;
  best_for: string;
};

type Listing = {
  id: string;
  title: string;
  short_description?: string | null;
  description: string;
  short_caption?: string | null;
  instagram_captions?: Array<{ angle: string; caption: string; hashtags: string[] }>;
  hashtags?: string[];
  generation_metadata?: { highlights?: string[]; requested_visual_style?: string; resolved_visual_style?: string; visual_style_reason?: string };
  review_status?: string;
};

type WorkflowData = {
  product: { id: string; title: string; category?: string | null; fabric?: string | null; color?: string | null; work?: string | null; occasions?: string[]; status: string; sku?: string | null; ai_confidence?: number | null; costPrice?: number | null; sellingPrice?: number | null; positioning?: Positioning | null };
  analysis: Analysis | null;
  pricing: Pricing | null;
  generation: { status?: string | null; requestedVisualStyle?: VisualStyle | null; resolvedVisualStyle?: string | null; error?: string | null };
  listing: Listing | null;
  originals: MediaAsset[];
  generatedImages: MediaAsset[];
  reel: { status: ReelStatus; progress?: number; videoUrl?: string | null; posterUrl?: string | null; caption?: string; hashtags?: string[]; durationSeconds?: number; size?: string; model?: string | null; error?: string | null };
  ingestionJob: { id: string; status: JobStatus; attempts: number; error_message?: string | null } | null;
};

type PricingResponse = {
  pricingVersionId: string;
  currency: string;
  options: PricingOption[];
  recommended_strategy: string;
  positioning_rationale: string;
  confidence: number;
  error?: string;
};

const productIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveProductId(routeValue: string | string[] | undefined, pathname: string) {
  const routeProductId = Array.isArray(routeValue) ? routeValue[0] : routeValue;
  const pathProductId = pathname.match(/^\/products\/([^/?#]+)/)?.[1];

  for (const candidate of [routeProductId, pathProductId]) {
    if (!candidate) continue;
    try {
      const decoded = decodeURIComponent(candidate);
      if (productIdPattern.test(decoded)) return decoded;
    } catch {
      // Keep checking the remaining route source when a malformed URL is opened.
    }
  }

  return "";
}

function persistedDecisions(workflow: WorkflowData) {
  const decisions: Record<string, ReviewChoice> = {};
  if (workflow.analysis?.review_status === "approved" || workflow.analysis?.review_status === "rejected") decisions[`analysis:${workflow.analysis.id}`] = workflow.analysis.review_status;
  if (workflow.pricing?.review_status === "approved" || workflow.pricing?.review_status === "rejected") decisions[`pricing:${workflow.pricing.id}`] = workflow.pricing.review_status;
  if (workflow.listing?.review_status === "approved" || workflow.listing?.review_status === "rejected") decisions[`listing:${workflow.listing.id}`] = workflow.listing.review_status;
  for (const image of workflow.generatedImages) {
    if (image.reviewStatus === "approved" || image.reviewStatus === "rejected") decisions[`image:${image.id}`] = image.reviewStatus;
  }
  return decisions;
}

function money(value?: number | null) {
  return typeof value === "number" ? `₹${Math.round(value).toLocaleString("en-IN")}` : "—";
}

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function preparedShareCaption(reel?: WorkflowData["reel"]) {
  if (!reel) return "";
  return [reel.caption?.trim(), reel.hashtags?.join(" ")].filter(Boolean).join("\n\n");
}

function Brand() {
  return <Link href="/dashboard" className="capture-brand"><span>आ</span><strong>aava</strong></Link>;
}

export default function ProductWorkflowPage() {
  const routeParams = useParams<{ productId?: string | string[] }>();
  const pathname = usePathname();
  const productId = resolveProductId(routeParams?.productId, pathname);
  const searchParams = useSearchParams();
  const jobId = searchParams.get("jobId");
  const reviewRequestId = useRef(crypto.randomUUID());
  const [phase, setPhase] = useState<Phase>("processing");
  const [workflow, setWorkflow] = useState<WorkflowData | null>(null);
  const [processStep, setProcessStep] = useState(0);
  const [generationStep, setGenerationStep] = useState(0);
  const [positioning, setPositioning] = useState<Positioning>("mid");
  const [visualStyle, setVisualStyle] = useState<VisualStyle>("auto");
  const [costPrice, setCostPrice] = useState("");
  const [deliveryIncluded, setDeliveryIncluded] = useState<"yes" | "no">("yes");
  const [selectedOriginal, setSelectedOriginal] = useState(0);
  const [selectedGenerated, setSelectedGenerated] = useState(0);
  const [copyTab, setCopyTab] = useState<"listing" | "instagram">("listing");
  const [decisions, setDecisions] = useState<Record<string, ReviewChoice>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [sku, setSku] = useState("");
  const [message, setMessage] = useState("Aava is reading every detail in your photos.");
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishedSku, setPublishedSku] = useState("");

  async function loadWorkflow(setNextPhase = true) {
    if (!productId) throw new Error("This product link is missing a valid product ID.");
    const statusQuery = jobId ? `?jobId=${encodeURIComponent(jobId)}` : "";
    const response = await fetch(`/api/products/${productId}/workflow${statusQuery}`, { cache: "no-store" });
    const result = await response.json() as WorkflowData & { error?: string };
    if (!response.ok || !result.product) throw new Error(result.error ?? "Aava could not load this workflow.");
    setWorkflow(result);
    const savedVisualStyle = result.generation?.requestedVisualStyle;
    if (savedVisualStyle && visualStyleOptions.some((option) => option.value === savedVisualStyle)) setVisualStyle(savedVisualStyle);
    if (result.product.positioning && ["budget", "mid", "premium"].includes(result.product.positioning)) setPositioning(result.product.positioning);
    if (typeof result.product.costPrice === "number" && result.product.costPrice > 0) setCostPrice(String(result.product.costPrice));
    setDecisions((current) => ({ ...persistedDecisions(result), ...current }));
    if (setNextPhase) {
      if (result.ingestionJob?.status === "failed" || result.analysis?.status === "failed") {
        throw new Error(result.ingestionJob?.error_message ?? "Product analysis needs another try.");
      }
      if (result.product.status === "published") {
        setPublishedSku(result.product.sku ?? "");
        setPhase("published");
        void clearCaptureDraftForProduct(productId);
      } else if (result.generatedImages.length > 0 && result.listing && result.pricing && result.analysis) {
        setPhase("review");
      } else if (result.generatedImages.length > 0 || result.listing) {
        throw new Error("The generated asset set is incomplete. Please retry generation from this workflow.");
      } else if (result.analysis?.status === "completed") {
        setPhase("questions");
      }
    }
    return result;
  }

  useEffect(() => {
    let active = true;
    let interval: number | undefined;

    async function begin() {
      try {
        const initial = await loadWorkflow(true);
        if (!active || initial.product.status === "published" || initial.generatedImages.length > 0 || initial.analysis?.status === "completed") return;

        interval = window.setInterval(() => {
          void loadWorkflow(true).then((result) => {
            if (!active) return;
            if (result.analysis?.status === "completed") {
              setProcessStep(3);
              setMessage("The product profile is ready. Aava has two quick questions.");
              if (interval) window.clearInterval(interval);
            }
          }).catch(handleFatalError);
        }, 2_500);
      } catch (loadError) {
        handleFatalError(loadError);
      }
    }

    function handleFatalError(caught: unknown) {
      if (!active) return;
      setError(caught instanceof Error ? caught.message : "Aava could not continue this workflow.");
      setPhase("error");
      if (interval) window.clearInterval(interval);
    }

    void begin();
    return () => { active = false; if (interval) window.clearInterval(interval); };
    // The workflow should bootstrap once for this route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, jobId]);

  useEffect(() => {
    if (phase !== "processing") return;
    const timer = window.setInterval(() => setProcessStep((current) => Math.min(current + 1, 2)), 4_200);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== "generating") return;
    const timer = window.setInterval(() => setGenerationStep((current) => Math.min(current + 1, 4)), 7_500);
    return () => window.clearInterval(timer);
  }, [phase]);

  async function answerQuestions() {
    setPhase("generating");
    setGenerationStep(0);
    setError("");
    try {
      const pricingResponse = await fetch(`/api/products/${productId}/pricing-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          positioning,
          costPrice: costPrice ? Number(costPrice) : undefined,
          merchantContext: `Delivery is ${deliveryIncluded === "yes" ? "included" : "charged separately"}.`,
        }),
      });
      const pricing = await pricingResponse.json() as PricingResponse;
      if (!pricingResponse.ok || !pricing.pricingVersionId) throw new Error(pricing.error ?? "Aava could not prepare pricing.");
      setGenerationStep(1);

      const generationResponse = await fetch(`/api/products/${productId}/generate-assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: "en-IN", tone: positioning === "premium" ? "luxurious, editorial and specific" : positioning === "budget" ? "friendly, practical and value-led" : "warm, polished and specific", quality: "hd", fidelityThreshold: 0.92, visualStyle }),
      });
      const assets = await generationResponse.json() as { listingVersionId?: string; error?: string };
      if (!generationResponse.ok || !assets.listingVersionId) throw new Error(assets.error ?? "Aava could not create the asset set.");
      setGenerationStep(5);
      const refreshed = await loadWorkflow(false);
      if (!refreshed.listing || !refreshed.pricing || refreshed.generatedImages.length === 0) {
        throw new Error("Aava saved the generation, but the review assets are not ready yet. Please retry.");
      }
      setPhase("review");
    } catch (generationError) {
      setError(generationError instanceof Error ? generationError.message : "Aava could not finish this asset set.");
      setPhase("questions");
    }
  }

  const originals = workflow?.originals ?? [];
  const generatedImages = workflow?.generatedImages ?? [];
  const listing: Listing | null = workflow?.listing ?? null;
  const pricing: Pricing | null = workflow?.pricing ?? null;
  const analysis = workflow?.analysis ?? null;

  const reviewTargets = [
    ...(analysis ? [`analysis:${analysis.id}`] : []),
    ...(pricing ? [`pricing:${pricing.id}`] : []),
    ...(listing ? [`listing:${listing.id}`] : []),
    ...generatedImages.map((image) => `image:${image.id}`),
  ];
  const allReviewed = reviewTargets.length > 0 && reviewTargets.every((target) => decisions[target]);
  const allApproved = allReviewed && reviewTargets.every((target) => decisions[target] === "approved");

  function choose(target: string, decision: ReviewChoice) {
    setDecisions((current) => ({ ...current, [target]: decision }));
  }

  function approveEverything() {
    setDecisions(Object.fromEntries(reviewTargets.map((target) => [target, "approved"])));
  }

  async function submitReview() {
    if (!allReviewed) return;
    setPublishing(true);
    setError("");
    const payload = reviewTargets.map((target) => {
      const [targetType, targetId] = target.split(":");
      const decision = decisions[target];
      return {
        targetType,
        targetId,
        decision,
        feedback: decision === "rejected" ? (feedback[target]?.trim() || "Please regenerate this asset with closer attention to the original product.") : undefined,
      };
    });
    try {
      const response = await fetch(`/api/products/${productId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": reviewRequestId.current },
        body: JSON.stringify({ decisions: payload, publishWhenReady: allApproved, sku: sku.trim() || undefined }),
      });
      const result = await response.json() as { published?: boolean; sku?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Aava could not save your review.");
      reviewRequestId.current = crypto.randomUUID();
      if (result.published) {
        setPublishedSku(result.sku ?? sku);
        await clearCaptureDraftForProduct(productId).catch(() => undefined);
        await loadWorkflow(false).catch(() => undefined);
        setPhase("published");
      } else {
        await loadWorkflow(false);
        setMessage("Your feedback is saved. Aava will use it for the next generation.");
        setPublishing(false);
      }
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Aava could not save your review.");
      setPublishing(false);
    }
  }

  return (
    <main className="ai-workflow-shell">
      <header className="ai-workflow-header">
        <Brand />
        <div className="workflow-breadcrumb"><Link className="workflow-back-link" href={`/products/new?restore=${encodeURIComponent(productId)}`}>← Back to capture</Link><span>/</span><strong>{workflow?.product.title || "New product"}</strong></div>
        <div className="workflow-live"><i /> {workflow?.ingestionJob?.status === "running" ? "ANALYSING LIVE" : "AI WORKFLOW"}</div>
      </header>

      {phase === "processing" && <ProcessingView step={processStep} originals={originals} message={message} />}
      {phase === "questions" && <QuestionsView positioning={positioning} setPositioning={setPositioning} visualStyle={visualStyle} setVisualStyle={setVisualStyle} costPrice={costPrice} setCostPrice={setCostPrice} deliveryIncluded={deliveryIncluded} setDeliveryIncluded={setDeliveryIncluded} onContinue={answerQuestions} error={error} />}
      {phase === "generating" && <GeneratingView step={generationStep} originals={originals} visualStyle={visualStyle} />}
      {phase === "review" && analysis && pricing && listing && (
        <ReviewView
          workflow={workflow}
          analysis={analysis}
          pricing={pricing}
          listing={listing}
          originals={originals}
          generatedImages={generatedImages}
          selectedOriginal={selectedOriginal}
          setSelectedOriginal={setSelectedOriginal}
          selectedGenerated={selectedGenerated}
          setSelectedGenerated={setSelectedGenerated}
          copyTab={copyTab}
          setCopyTab={setCopyTab}
          decisions={decisions}
          feedback={feedback}
          setFeedback={setFeedback}
          choose={choose}
          approveEverything={approveEverything}
          allReviewed={allReviewed}
          allApproved={allApproved}
          sku={sku}
          setSku={setSku}
          submitReview={submitReview}
          publishing={publishing}
          error={error}
          message={message}
        />
      )}
      {phase === "published" && <PublishedView productId={productId} title={workflow?.product.title ?? listing?.title ?? "Your product"} sku={publishedSku} initialReel={workflow?.reel} />}
      {phase === "error" && <ErrorView error={error} productId={productId} />}
    </main>
  );
}

function ProcessingView({ step, originals, message }: { step: number; originals: MediaAsset[]; message: string }) {
  const steps = [
    ["Analysing your photos", "Reading colour, weave, silhouette and fine details"],
    ["Building the product profile", "Understanding fabric, craft, occasion and customer"],
    ["Preparing smart pricing", "Looking for the right positioning and price signals"],
  ];
  return (
    <section className="live-process-page">
      <div className="live-process-copy">
        <p className="capture-kicker"><span /> AAVA IS WORKING</p>
        <h1>Watching closely.<br /><em>Thinking deeply.</em></h1>
        <p>{message}</p>
        <div className="live-step-list">
          {steps.map(([title, detail], index) => <article className={index < step ? "done" : index === step ? "active" : ""} key={title}><span>{index < step ? "✓" : String(index + 1).padStart(2, "0")}</span><div><strong>{title}</strong><small>{detail}</small></div>{index === step && <i />}</article>)}
        </div>
        <p className="processing-note"><i /> You can leave this page. Your work is saved safely.</p>
      </div>
      <div className="ai-vision-stage">
        <div className="vision-label"><span>LIVE VISION</span><b>GPT-4.1</b></div>
        <div className="vision-photo">
          {originals[0] ? <img src={originals[0].imageUrl} alt="Product being analysed" /> : <div className="vision-placeholder" />}
          <div className="scan-line" />
          <i className="scan-corner a" /><i className="scan-corner b" /><i className="scan-corner c" /><i className="scan-corner d" />
          <span className="vision-tag fabric">FABRIC <b>examining</b></span>
          <span className="vision-tag colour">COLOUR <b>mapping</b></span>
          <span className="vision-tag craft">CRAFT <b>detecting</b></span>
        </div>
        <div className="vision-stream"><span>✦</span><p><b>Aava noticed</b><br />Studying border details and surface texture…</p><i /><i /><i /></div>
      </div>
    </section>
  );
}

function QuestionsView({ positioning, setPositioning, visualStyle, setVisualStyle, costPrice, setCostPrice, deliveryIncluded, setDeliveryIncluded, onContinue, error }: { positioning: Positioning; setPositioning: (value: Positioning) => void; visualStyle: VisualStyle; setVisualStyle: (value: VisualStyle) => void; costPrice: string; setCostPrice: (value: string) => void; deliveryIncluded: "yes" | "no"; setDeliveryIncluded: (value: "yes" | "no") => void; onContinue: () => void; error: string }) {
  return (
    <section className="questions-page">
      <div className="question-ready"><span>✓</span><div><small>PRODUCT PROFILE COMPLETE</small><strong>Aava understands the piece.</strong></div></div>
      <p className="capture-kicker"><span /> A FEW QUICK CHOICES</p>
      <h1>Shape how Aava<br /><em>sells the piece.</em></h1>
      <p className="question-intro">Choose the price position and visual mood. Leave the style on Auto and Aava will art-direct it from the product itself.</p>

      <div className="question-card">
        <div className="question-number">01</div>
        <div className="question-body"><h2>Where should this product sit?</h2><p>Choose the feeling you want customers to have about the price.</p>
          <div className="positioning-options">
            {(["budget", "mid", "premium"] as Positioning[]).map((value) => <button key={value} className={positioning === value ? "selected" : ""} onClick={() => setPositioning(value)}><span>{value === "budget" ? "₹" : value === "mid" ? "₹₹" : "₹₹₹"}</span><strong>{value === "budget" ? "Everyday value" : value === "mid" ? "Thoughtful quality" : "Premium piece"}</strong><small>{value === "budget" ? "Quick-moving, accessible" : value === "mid" ? "Balanced price and margin" : "Craft-led, higher margin"}</small><i>{positioning === value ? "✓" : ""}</i></button>)}
          </div>
        </div>
      </div>

      <div className="question-card">
        <div className="question-number">02</div>
        <div className="question-body"><h2>What did the piece cost you?</h2><p>Optional, but it helps Aava protect your margin.</p>
          <div className="cost-row"><label><span>YOUR COST PRICE</span><div>₹ <input inputMode="numeric" value={costPrice} onChange={(event) => setCostPrice(event.target.value.replace(/\D/g, ""))} placeholder="1,350" /></div></label><div className="delivery-toggle"><span>Delivery in selling price?</span><div><button className={deliveryIncluded === "yes" ? "selected" : ""} onClick={() => setDeliveryIncluded("yes")}>Yes</button><button className={deliveryIncluded === "no" ? "selected" : ""} onClick={() => setDeliveryIncluded("no")}>No</button></div></div></div>
        </div>
      </div>

      <div className="question-card">
        <div className="question-number">03</div>
        <div className="question-body"><h2>How should the photos feel?</h2><p>Aava rebuilds the set and lighting professionally while keeping the garment itself true.</p>
          <div className="visual-style-options">
            {visualStyleOptions.map((option) => <button type="button" key={option.value} className={visualStyle === option.value ? "selected" : ""} onClick={() => setVisualStyle(option.value)}><strong>{option.label}</strong><small>{option.detail}</small><i>{visualStyle === option.value ? "✓" : ""}</i>{option.value === "auto" && <b>RECOMMENDED</b>}</button>)}
          </div>
          <p className="visual-style-note">Every option keeps Aava&apos;s warm studio and signature mannequin. Your choice changes only the lighting mood and subtle props; Auto chooses those accents from the product profile.</p>
        </div>
      </div>
      {error && <p className="capture-error" role="alert"><span>!</span>{error}</p>}
      <button className="question-continue" onClick={onContinue}><span>CONTINUE WITH AAVA</span><i>→</i></button>
      <p className="question-private">✦ Aava uses these answers only for this product.</p>
    </section>
  );
}

function GeneratingView({ step, originals, visualStyle }: { step: number; originals: MediaAsset[]; visualStyle: VisualStyle }) {
  const tasks = ["Building three price strategies", "Creating a clean catalog image", "Placing the product in a lifestyle scene", "Crafting the campaign visual", "Writing titles, descriptions and captions"];
  return (
    <section className="generation-page">
      <div className="generation-orbit"><span>आ</span>{Array.from({ length: 5 }).map((_, index) => <i key={index} />)}</div>
      <p className="capture-kicker"><span /> AUTONOMOUS COMMERCE STUDIO</p>
      <h1>Aava is building<br />your complete listing.</h1>
      <p>{visualStyle === "auto" ? "Aava is choosing the best visual direction from the product itself." : `Aava is art-directing this piece in a ${visualStyle} style.`} Every image is then checked against your original.</p>
      <div className="generation-grid">
        <div className="generation-original">{originals[0] ? <img src={originals[0].imageUrl} alt="Original product" /> : <div />}<span>YOUR ORIGINAL</span></div>
        <div className="generation-arrow"><i>✦</i><span /><span /><span /></div>
        <div className="generation-output"><div className="output-shimmer" /><span>AAVA&apos;S VERSIONS</span><b>3</b></div>
      </div>
      <div className="generation-task"><span>{step >= tasks.length ? "✓" : "✦"}</span><div><small>NOW WORKING ON</small><strong>{tasks[Math.min(step, tasks.length - 1)]}</strong></div><i>{Math.min(92, 18 + step * 18)}%</i></div>
      <p className="generation-wait">Image generation and product checks can take a few minutes.</p>
    </section>
  );
}

function DecisionButtons({ target, decisions, choose }: { target: string; decisions: Record<string, ReviewChoice>; choose: (target: string, value: ReviewChoice) => void }) {
  return <div className="decision-buttons"><button aria-pressed={decisions[target] === "rejected"} className={decisions[target] === "rejected" ? "reject selected" : "reject"} onClick={() => choose(target, "rejected")}>× Reject</button><button aria-pressed={decisions[target] === "approved"} className={decisions[target] === "approved" ? "approve selected" : "approve"} onClick={() => choose(target, "approved")}>✓ Approve</button></div>;
}

function ReviewView({ workflow, analysis, pricing, listing, originals, generatedImages, selectedOriginal, setSelectedOriginal, selectedGenerated, setSelectedGenerated, copyTab, setCopyTab, decisions, feedback, setFeedback, choose, approveEverything, allReviewed, allApproved, sku, setSku, submitReview, publishing, error, message }: {
  workflow: WorkflowData | null; analysis: Analysis; pricing: Pricing; listing: Listing; originals: MediaAsset[]; generatedImages: MediaAsset[]; selectedOriginal: number; setSelectedOriginal: (value: number) => void; selectedGenerated: number; setSelectedGenerated: (value: number) => void; copyTab: "listing" | "instagram"; setCopyTab: (value: "listing" | "instagram") => void; decisions: Record<string, ReviewChoice>; feedback: Record<string, string>; setFeedback: React.Dispatch<React.SetStateAction<Record<string, string>>>; choose: (target: string, value: ReviewChoice) => void; approveEverything: () => void; allReviewed: boolean; allApproved: boolean; sku: string; setSku: (value: string) => void; submitReview: () => void; publishing: boolean; error: string; message: string;
}) {
  const selectedImage = generatedImages[selectedGenerated];
  const imageTarget = selectedImage ? `image:${selectedImage.id}` : "";
  const pricingOptions = pricing.market_inputs?.options ?? [];
  const profileTarget = `analysis:${analysis.id}`;
  const pricingTarget = `pricing:${pricing.id}`;
  const listingTarget = `listing:${listing.id}`;
  const confidence = analysis.confidence_scores?.overall ?? workflow?.product.ai_confidence;
  const rawDescription = typeof analysis.raw_response?.description === "string" ? analysis.raw_response.description : null;
  const analysisRead = analysis.selling_points?.length ? analysis.selling_points.join(" · ") : rawDescription || analysis.seller_context || analysis.source_voice_transcript || "Aava did not return an additional product summary.";
  const resolvedStyle = listing.generation_metadata?.resolved_visual_style;
  const imageTargets = generatedImages.map((image) => `image:${image.id}`);
  const reviewTargets = [...imageTargets, profileTarget, pricingTarget, listingTarget];
  const reviewedCount = reviewTargets.filter((target) => Boolean(decisions[target])).length;
  const reviewedImageCount = imageTargets.filter((target) => Boolean(decisions[target])).length;
  const remainingImageCount = imageTargets.length - reviewedImageCount;

  function chooseImage(target: string, decision: ReviewChoice) {
    choose(target, decision);
    if (decision !== "approved") return;
    const nextIndex = generatedImages.findIndex((image, index) => index > selectedGenerated && !decisions[`image:${image.id}`]);
    const wrappedIndex = nextIndex >= 0 ? nextIndex : generatedImages.findIndex((image, index) => index !== selectedGenerated && !decisions[`image:${image.id}`]);
    if (wrappedIndex >= 0) window.setTimeout(() => setSelectedGenerated(wrappedIndex), 180);
  }
  return (
    <section className="review-page">
      <div className="review-title-row"><div><p className="capture-kicker"><span /> READY FOR YOUR EYES</p><h1>Aava made the first draft.<br /><em>You make the final call.</em></h1><p>Compare every generated asset with your original, then approve what feels true.</p></div><div className="review-summary"><span>✦</span><div><small>AI CONFIDENCE</small><strong>{typeof confidence === "number" ? `${Math.round(confidence * 100)}%` : "—"}</strong></div></div></div>

      <div className="review-section-title"><div><span>01</span><div><h2>Visual direction {resolvedStyle && <b className="resolved-style">{titleCase(resolvedStyle)}</b>}</h2><p>{listing.generation_metadata?.visual_style_reason || "Original photos stay on the left. Aava's catalog-ready versions are on the right."}</p><small className="image-review-guide">Review all {generatedImages.length} image tabs separately. Together with product understanding, pricing and copy, that makes {reviewTargets.length} approval items.</small></div></div><button onClick={approveEverything}>✓ Approve everything</button></div>
      <div className="comparison-grid">
        <article className="original-panel"><header><span>YOUR ORIGINAL</span><small>{originals.length} PHOTO{originals.length === 1 ? "" : "S"}</small></header><div className="comparison-image">{originals[selectedOriginal] && <img src={originals[selectedOriginal].imageUrl} alt="Merchant original" />}</div><div className="comparison-thumbs">{originals.map((image, index) => <button className={index === selectedOriginal ? "selected" : ""} onClick={() => setSelectedOriginal(index)} key={image.id}><img src={image.imageUrl} alt={`Original ${index + 1}`} /></button>)}</div><p>Untouched merchant upload</p></article>
        <div className="compare-bridge"><span>✦</span><i /><b>MATCH<br />CHECK</b></div>
        <article className="generated-panel"><header><div>{generatedImages.map((image, index) => { const target = `image:${image.id}`; const decision = decisions[target]; return <button aria-label={`${titleCase(image.type)} image, ${decision ?? "pending"}`} aria-pressed={index === selectedGenerated} className={index === selectedGenerated ? "selected" : ""} onClick={() => setSelectedGenerated(index)} key={image.id}><span>{index + 1}. {titleCase(image.type)}</span><small className={decision ?? "pending"}>{decision === "approved" ? "✓" : decision === "rejected" ? "×" : "Pending"}</small></button>; })}</div>{selectedImage?.fidelity && <span className={selectedImage.fidelity.flagged ? "fidelity flagged" : "fidelity"}>{selectedImage.fidelity.flagged ? "! Needs a closer look" : `✓ ${Math.round((selectedImage.fidelity.score ?? 0) * 100)}% product match`}</span>}</header><div className="comparison-image generated">{selectedImage && <img src={selectedImage.imageUrl} alt={selectedImage.altText ?? `${selectedImage.type} generated image`} />}<span>AI GENERATED</span></div>{selectedImage && <DecisionButtons target={imageTarget} decisions={decisions} choose={chooseImage} />}{decisions[imageTarget] === "rejected" && <textarea className="reject-feedback" value={feedback[imageTarget] ?? ""} onChange={(event) => setFeedback((current) => ({ ...current, [imageTarget]: event.target.value }))} placeholder="Tell Aava what needs to change…" />}</article>
      </div>

      <div className="review-section-title"><div><span>02</span><div><h2>Product understanding</h2><p>Check that Aava understood the garment before approving the listing.</p></div></div><DecisionButtons target={profileTarget} decisions={decisions} choose={choose} /></div>
      <div className="profile-review-card"><div className="profile-tags"><span><small>FABRIC</small><strong>{analysis.fabric || workflow?.product.fabric || "Not detected"}</strong></span><span><small>COLOUR</small><strong>{analysis.primary_color || workflow?.product.color || "Not detected"}</strong></span><span><small>CATEGORY</small><strong>{analysis.category || workflow?.product.category ? titleCase(analysis.category || workflow?.product.category || "") : "Not detected"}</strong></span><span><small>BEST FOR</small><strong>{analysis.occasions?.slice(0, 2).join(" · ") || "Not detected"}</strong></span></div><div className="profile-story"><small>AAVA&apos;S READ</small><p>{analysisRead}</p></div></div>
      {decisions[profileTarget] === "rejected" && <textarea className="reject-feedback wide" value={feedback[profileTarget] ?? ""} onChange={(event) => setFeedback((current) => ({ ...current, [profileTarget]: event.target.value }))} placeholder="What did Aava misunderstand?" />}

      <div className="review-two-column">
        <section>
          <div className="review-section-title compact"><div><span>03</span><div><h2>Smart pricing</h2><p>Three ways to position this piece.</p></div></div><DecisionButtons target={pricingTarget} decisions={decisions} choose={choose} /></div>
          <div className="pricing-review-list">{pricingOptions.length ? pricingOptions.map((option) => <article className={pricing.market_inputs?.recommended_strategy === option.strategy ? "recommended" : ""} key={option.strategy}><div><span>{titleCase(option.strategy)}</span>{pricing.market_inputs?.recommended_strategy === option.strategy && <b>AAVA&apos;S PICK</b>}</div><strong>{money(option.price)}</strong><p>{option.best_for || option.reasoning}</p></article>) : <article className="recommended"><div><span>Recommended</span><b>AAVA&apos;S PICK</b></div><strong>{money(pricing.recommended_price)}</strong><p>{pricing.rationale}</p></article>}</div>
          {decisions[pricingTarget] === "rejected" && <textarea className="reject-feedback wide" value={feedback[pricingTarget] ?? ""} onChange={(event) => setFeedback((current) => ({ ...current, [pricingTarget]: event.target.value }))} placeholder="What price range would feel right?" />}
        </section>

        <section>
          <div className="review-section-title compact"><div><span>04</span><div><h2>Listing copy</h2><p>Ready for your store and social channels.</p></div></div><DecisionButtons target={listingTarget} decisions={decisions} choose={choose} /></div>
          <div className="copy-review-card"><nav><button className={copyTab === "listing" ? "selected" : ""} onClick={() => setCopyTab("listing")}>Store listing</button><button className={copyTab === "instagram" ? "selected" : ""} onClick={() => setCopyTab("instagram")}>Instagram</button></nav>{copyTab === "listing" ? <div><small>PRODUCT TITLE</small><h3>{listing.title}</h3><p className="short-copy">{listing.short_description}</p><small>FULL DESCRIPTION</small><p>{listing.description}</p><div className="copy-highlights">{listing.generation_metadata?.highlights?.map((highlight) => <span key={highlight}>✓ {highlight}</span>)}</div></div> : <div className="instagram-copy"><span>◎</span><p>{listing.instagram_captions?.[0]?.caption || listing.short_caption}</p><div>{listing.instagram_captions?.[0]?.hashtags?.map((tag) => <b key={tag}>{tag}</b>)}</div></div>}</div>
          {decisions[listingTarget] === "rejected" && <textarea className="reject-feedback wide" value={feedback[listingTarget] ?? ""} onChange={(event) => setFeedback((current) => ({ ...current, [listingTarget]: event.target.value }))} placeholder="What tone or detail should change?" />}
        </section>
      </div>

      <div className="review-footer"><div><small>{allReviewed ? "REVIEW COMPLETE" : `${reviewedCount} OF ${reviewTargets.length} ITEMS REVIEWED`}</small><strong>{allApproved ? "Everything looks true to the product." : allReviewed ? "Your feedback is ready to save." : remainingImageCount > 0 ? `${remainingImageCount} generated image tab${remainingImageCount === 1 ? "" : "s"} still need${remainingImageCount === 1 ? "s" : ""} review.` : "Review each item to continue."}</strong></div>{allApproved && <label><span>SKU (OPTIONAL)</span><input value={sku} onChange={(event) => setSku(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} placeholder="Aava can assign one" /></label>}<button onClick={submitReview} disabled={!allReviewed || publishing}>{publishing ? "SAVING YOUR REVIEW…" : allApproved ? "APPROVE & PUBLISH →" : "SAVE FEEDBACK →"}</button></div>
      {message.includes("feedback") && <p className="review-saved">✓ {message}</p>}
      {error && <p className="capture-error" role="alert"><span>!</span>{error}</p>}
    </section>
  );
}

function PublishedView({ productId, title, sku, initialReel }: { productId: string; title: string; sku: string; initialReel?: WorkflowData["reel"] }) {
  const [reel, setReel] = useState<WorkflowData["reel"]>(initialReel ?? { status: "none" });
  const [starting, setStarting] = useState(false);
  const [reelError, setReelError] = useState("");
  const [shareCaption, setShareCaption] = useState(() => preparedShareCaption(initialReel));
  const [shareNotice, setShareNotice] = useState("");

  useEffect(() => {
    if (reel.status !== "queued" && reel.status !== "in_progress") return;
    let active = true;
    async function poll() {
      try {
        const response = await fetch(`/api/products/${productId}/video`, { cache: "no-store" });
        const text = await response.text();
        const result = text ? JSON.parse(text) as { reel?: WorkflowData["reel"]; error?: string } : {};
        if (!response.ok || !result.reel) throw new Error(result.error ?? "Aava could not check the video yet.");
        if (active) {
          setReel(result.reel);
          if (result.reel.videoUrl) setShareCaption(preparedShareCaption(result.reel));
        }
      } catch (caught) {
        if (active) setReelError(caught instanceof Error ? caught.message : "Aava could not check the video yet.");
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 12_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [productId, reel.status]);

  async function createReel(regenerate = false) {
    setStarting(true);
    setReelError("");
    setShareNotice("");
    try {
      const response = await fetch(`/api/products/${productId}/video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerate }),
      });
      const text = await response.text();
      const result = text ? JSON.parse(text) as { reel?: WorkflowData["reel"]; error?: string } : {};
      if (!response.ok || !result.reel) throw new Error(result.error ?? "Aava could not start the Reel.");
      setReel(result.reel);
      if (result.reel.videoUrl) setShareCaption(preparedShareCaption(result.reel));
    } catch (caught) {
      setReelError(caught instanceof Error ? caught.message : "Aava could not start the Reel.");
    } finally {
      setStarting(false);
    }
  }

  async function fallbackShare(platform: "whatsapp" | "instagram", videoUrl: string) {
    try { await navigator.clipboard.writeText(shareCaption); } catch { /* Browsers may block clipboard access. */ }
    const download = document.createElement("a");
    download.href = videoUrl;
    download.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "aava-product"}-reel.mp4`;
    document.body.appendChild(download);
    download.click();
    download.remove();
    if (platform === "whatsapp") window.open(`https://wa.me/?text=${encodeURIComponent(shareCaption)}`, "_blank", "noopener,noreferrer");
    else window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
    setShareNotice(`The video was downloaded and the caption copied. Attach it in ${platform === "whatsapp" ? "WhatsApp" : "Instagram"} to finish sharing.`);
  }

  async function share(platform: "whatsapp" | "instagram") {
    if (!reel.videoUrl) return;
    setShareNotice("");
    try {
      const response = await fetch(reel.videoUrl);
      if (!response.ok) throw new Error("Video download failed");
      const file = new File([await response.blob()], `${title.slice(0, 40) || "Aava product"}.mp4`, { type: "video/mp4" });
      const shareData = { title, text: shareCaption, files: [file] };
      if (navigator.share && (!navigator.canShare || navigator.canShare(shareData))) {
        await navigator.share(shareData);
        setShareNotice(`Choose ${platform === "whatsapp" ? "WhatsApp" : "Instagram"} in the share sheet to finish posting.`);
        return;
      }
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
    }
    await fallbackShare(platform, reel.videoUrl);
  }

  const rendering = reel.status === "queued" || reel.status === "in_progress";
  return (
    <section className="published-page">
      <div className="published-bloom"><span>✓</span><i /><i /><i /></div>
      <p className="capture-kicker"><span /> PUBLISHED</p>
      <h1>{title}<br /><em>is ready to be discovered.</em></h1>
      <p>Aava saved your approved images, pricing and words to the storefront.</p>
      {sku && <span className="published-sku">SKU · {sku}</span>}
      <div className="published-links"><Link href="/dashboard">Back to products</Link><Link href="/products/new?new=1">Add another product →</Link></div>

      <section className="reel-studio">
        <header><div><p className="capture-kicker"><span /> AAVA REEL STUDIO</p><h2>Turn this listing into<br /><em>a quiet fabric story.</em></h2><p>One intimate, text-free vertical film with a slow tactile reveal, warm natural light and a soft original piano instrumental. The exact English caption and price stay editable beside it.</p></div><span className="reel-format"><b>9:16</b><small>REEL · STATUS</small></span></header>

        {(reel.status === "none" || reel.status === "failed") && <div className="reel-empty"><div className="reel-phone-placeholder"><span>आ</span><i /><i /><i /></div><div><strong>{reel.status === "failed" ? "The first render needs another try." : "Your approved product is ready for a quiet reveal."}</strong><p>Aava will keep the real colours, border, motifs and pallu true while using one slow overhead fabric reveal, warm window light, no generated lettering and only a quiet felt-piano instrumental.</p><button onClick={() => void createReel()} disabled={starting}>{starting ? "PREPARING THE FIRST FRAME…" : reel.status === "failed" ? "TRY THE REEL AGAIN →" : "CREATE MY 8-SECOND REEL →"}</button>{reel.error && <small>{reel.error}</small>}</div></div>}

        {rendering && <div className="reel-rendering"><div className="reel-render-preview">{reel.posterUrl ? <img src={reel.posterUrl} alt="Aava Reel opening frame" /> : <span>आ</span>}<i /></div><div><small>VIDEO GENERATION IN PROGRESS</small><h3>Aava is directing the fabric reveal.</h3><p>The approved product details, warm natural light, restrained overhead movement and soft piano soundtrack are being rendered together. This can take a few minutes; you can safely return later.</p><div className="reel-progress"><span style={{ width: `${Math.max(6, reel.progress ?? 0)}%` }} /></div><b>{Math.round(reel.progress ?? 0)}%</b></div></div>}

        {reel.status === "ready" && reel.videoUrl && <div className="reel-ready"><div className="reel-video-wrap"><video src={reel.videoUrl} poster={reel.posterUrl ?? undefined} controls playsInline loop preload="metadata" /><span>8 SEC · 9:16 · SOFT PIANO</span></div><div className="reel-share-panel"><small>READY TO SHARE</small><h3>Your Reel is ready.</h3><p>The video stays text-free so no AI lettering can appear. Edit the exact English caption and price here before sharing. Aava never posts automatically—you make the final tap.</p><label><span>ENGLISH CAPTION & HASHTAGS</span><textarea value={shareCaption} onChange={(event) => setShareCaption(event.target.value)} maxLength={2_200} /><small>{shareCaption.length.toLocaleString("en-IN")} / 2,200</small></label><div className="reel-share-buttons"><button className="whatsapp" onClick={() => void share("whatsapp")}><span>◉</span> SHARE TO WHATSAPP</button><button className="instagram" onClick={() => void share("instagram")}><span>◎</span> SHARE TO INSTAGRAM</button></div><div className="reel-file-actions"><a href={reel.videoUrl} download>↓ Download MP4</a><button onClick={() => void createReel(true)} disabled={starting}>{starting ? "STARTING A PREMIUM REVEAL…" : "↻ Regenerate premium reveal"}</button></div>{shareNotice && <p className="share-notice">✓ {shareNotice}</p>}</div></div>}
        {reelError && <p className="capture-error" role="alert"><span>!</span>{reelError}</p>}
        <footer>Sharing opens your device&apos;s share sheet when supported. If an app cannot accept the video directly, Aava downloads it and copies the caption for you.</footer>
      </section>
    </section>
  );
}

function ErrorView({ error, productId }: { error: string; productId: string }) {
  const invalidLink = !productId || error.toLowerCase().includes("invalid product id") || error.toLowerCase().includes("product link");
  return <section className="workflow-error-page"><span>!</span><p className="capture-kicker"><i /> {invalidLink ? "PRODUCT LINK ERROR" : "WORKFLOW PAUSED"}</p><h1>{invalidLink ? "We couldn’t open this product." : "Your product is safe."}</h1><p>{invalidLink ? "The link did not contain a valid product ID. No product data was changed." : error}</p><div>{productId && <Link href={`/products/new?restore=${encodeURIComponent(productId)}`}>Back to your capture</Link>}<Link href="/dashboard">Back to dashboard</Link></div></section>;
}
