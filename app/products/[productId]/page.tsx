"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

type JobStatus = "queued" | "running" | "completed" | "failed";
type JobResponse = { job?: { status: JobStatus; error_message?: string | null }; error?: string };

export default function ProductWorkflowPage() {
  const params = useParams<{ productId: string }>();
  const searchParams = useSearchParams();
  const jobId = searchParams.get("jobId");
  const [status, setStatus] = useState<JobStatus>("queued");
  const [message, setMessage] = useState("Your files are safely uploaded. Aava is opening the studio.");

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    async function checkStatus() {
      try {
        const response = await fetch(`/api/products/intake?jobId=${encodeURIComponent(jobId!)}`, { cache: "no-store" });
        const result = await response.json() as JobResponse;
        if (!active) return;
        if (!response.ok || !result.job) {
          setMessage(result.error ?? "We could not refresh the analysis status.");
          return;
        }
        setStatus(result.job.status);
        setMessage(result.job.status === "completed" ? "The first product draft is ready for your review." : result.job.status === "failed" ? (result.job.error_message ?? "The analysis needs another try.") : "Aava is studying the garment and listening to your notes.");
      } catch {
        if (active) setMessage("The status connection paused. Your product is still saved.");
      }
    }
    void checkStatus();
    const interval = window.setInterval(() => { if (status !== "completed" && status !== "failed") void checkStatus(); }, 3_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [jobId, status]);

  const completed = status === "completed";
  const failed = status === "failed";
  return (
    <main className="workflow-shell">
      <header className="workflow-header"><Link href="/" className="capture-brand"><span>आ</span><strong>aava</strong></Link><Link href="/products/new">＋ Add another</Link></header>
      <section className="workflow-card">
        <p className="capture-kicker"><span /> PRODUCT WORKFLOW</p>
        <div className={completed ? "workflow-orbit complete" : failed ? "workflow-orbit failed" : "workflow-orbit"}><span>आ</span><i /><i /></div>
        <p className="workflow-overline">{completed ? "DRAFT READY" : failed ? "NEEDS ATTENTION" : "AAVA IS AT WORK"}</p>
        <h1>{completed ? "Your product has a story now." : failed ? "The product is safe." : "Turning your capture into commerce."}</h1>
        <p className="workflow-message">{message}</p>
        <div className="workflow-steps">
          <article className="done"><span>✓</span><div><strong>Capture saved</strong><small>Original photos and merchant notes</small></div></article>
          <article className={completed ? "done" : failed ? "failed" : "active"}><span>{completed ? "✓" : failed ? "!" : "✦"}</span><div><strong>Understand the product</strong><small>Fabric, colour, craft, occasion and customer</small></div></article>
          <article className={completed ? "ready" : ""}><span>03</span><div><strong>Review and position</strong><small>Choose pricing, images and listing copy</small></div></article>
          <article><span>04</span><div><strong>Publish</strong><small>Approve assets, assign SKU and go live</small></div></article>
        </div>
        <div className="workflow-actions">{failed ? <Link href="/products/new" className="capture-submit"><span>TRY A NEW CAPTURE</span><i>→</i></Link> : completed ? <button className="capture-submit"><span>REVIEW THE DRAFT</span><i>→</i></button> : <span className="workflow-wait"><i /> This usually takes less than a minute</span>}<Link href="/">Back to dashboard</Link></div>
        <small className="workflow-id">Product {params.productId}</small>
      </section>
    </main>
  );
}
