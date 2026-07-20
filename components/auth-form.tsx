"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { MAANVI_DEMO } from "@/lib/demo";

const demoCredentials = { email: MAANVI_DEMO.email, password: MAANVI_DEMO.password };

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedNext = searchParams.get("next");
  const next = requestedNext?.startsWith("/") && !requestedNext.startsWith("//") ? requestedNext : "/dashboard";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [boutiqueName, setBoutiqueName] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const isSignUp = mode === "sign-up";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setWorking(true); setError(""); setNotice("");
    try {
      const supabase = createBrowserSupabaseClient();
      if (isSignUp) {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { owner_name: ownerName.trim(), boutique_name: boutiqueName.trim() }, emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
        });
        if (signUpError) throw signUpError;
        if (!data.session) { setNotice("Check your email to confirm your account. Your boutique workspace will be ready when you return."); return; }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
      }
      router.replace(next); router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Aava could not complete sign in.");
    } finally { setWorking(false); }
  }

  async function googleSignIn() {
    setWorking(true); setError("");
    const supabase = createBrowserSupabaseClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`, queryParams: { prompt: "select_account" } } });
    if (oauthError) { setError(oauthError.message); setWorking(false); }
  }

  async function useDemo() {
    setEmail(demoCredentials.email); setPassword(demoCredentials.password); setWorking(true); setError("");
    const { error: demoError } = await createBrowserSupabaseClient().auth.signInWithPassword(demoCredentials);
    if (demoError) { setError(demoError.message); setWorking(false); return; }
    router.replace("/dashboard"); router.refresh();
  }

  return <div className="auth-shell">
    <Link href="/" className="auth-brand"><span>आ</span><strong>aava</strong></Link>
    <section className="auth-stage">
      <div className="auth-story"><p>{isSignUp ? "YOUR BOUTIQUE, OPERATED BEAUTIFULLY" : "WELCOME BACK"}</p><h1>{isSignUp ? <>Make room for<br /><em>more selling.</em></> : <>Continue building<br /><em>your collection.</em></>}</h1><span>{isSignUp ? "Aava gives every boutique its own private product workspace, AI studio, storefront, and growth view." : "Your catalog, approvals, storefront, and growth signals are waiting."}</span><div><i>✦</i><p><strong>Your data stays separated</strong><small>Products and analytics are scoped to your account.</small></p></div></div>
      <div className="auth-card"><header><p>{isSignUp ? "CREATE YOUR STORE" : "MERCHANT SIGN IN"}</p><h2>{isSignUp ? "Meet your commerce saathi." : "Good to see you again."}</h2><span>{isSignUp ? "Start with your boutique details." : "Sign in to your merchant workspace."}</span></header>
        <button className="google-auth" type="button" onClick={googleSignIn} disabled={working}><b>G</b> Continue with Google</button>
        <div className="auth-divider"><span>or use email</span></div>
        <form onSubmit={submit}>
          {isSignUp && <div className="auth-two-fields"><label><span>Your name</span><input required value={ownerName} onChange={(event) => setOwnerName(event.target.value)} placeholder="Ananya" autoComplete="name" /></label><label><span>Boutique name</span><input required value={boutiqueName} onChange={(event) => setBoutiqueName(event.target.value)} placeholder="Ananya Studio" autoComplete="organization" /></label></div>}
          <label><span>Email address</span><input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@boutique.in" autoComplete="email" /></label>
          <label><span>Password</span><input required type="password" minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" autoComplete={isSignUp ? "new-password" : "current-password"} /></label>
          {error && <p className="auth-error" role="alert">{error}</p>}{notice && <p className="auth-notice" role="status">{notice}</p>}
          <button className="auth-submit" type="submit" disabled={working}>{working ? "Please wait…" : isSignUp ? "Create my boutique →" : "Sign in →"}</button>
        </form>
        {!isSignUp && <button className="demo-login" type="button" onClick={useDemo} disabled={working}><span>DEMO STORE</span><strong>Open Manvitha&apos;s Maanvi boutique</strong><small>demo@maanvi.in · demo123</small></button>}
        <footer>{isSignUp ? <>Already have an account? <Link href="/auth/sign-in">Sign in</Link></> : <>New to Aava? <Link href="/auth/sign-up">Create your boutique</Link></>}</footer>
      </div>
    </section>
  </div>;
}
