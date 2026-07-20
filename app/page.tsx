import Link from "next/link";

export default function MarketingHomePage() {
  return <main className="marketing-home">
    <header className="marketing-nav">
      <Link href="/" className="marketing-logo"><span>आ</span><strong>aava</strong></Link>
      <nav aria-label="Marketing navigation"><a href="#how">How it works</a><a href="#features">What Aava does</a><a href="#story">For boutiques</a></nav>
      <div><Link href="/auth/sign-in">Sign in</Link><Link href="/auth/sign-up">Get started</Link></div>
    </header>

    <section className="marketing-hero">
      <div className="marketing-hero-copy"><p><span />THE AI COMMERCE SAATHI</p><h1>Your eye for fashion.<br /><em>Aava handles the rest.</em></h1><span>Turn everyday product photos and natural voice notes into polished listings, smart prices, campaign imagery, and a storefront made for your boutique.</span><div><Link href="/auth/sign-up">Start your boutique <b>→</b></Link><Link href="/auth/sign-in">Sign in to Aava</Link></div><small>Built for independent Indian fashion sellers · English + తెలుగు</small></div>
      <div className="marketing-operator" aria-label="Aava product workflow preview">
        <div className="operator-orbit"><i /><i /><i /><span>आ</span></div>
        <div className="operator-card operator-input"><small>01 · YOU SHARE</small><strong>Photos + your voice</strong><p>“ఇది కాంచీపురం పట్టు చీర…”</p></div>
        <div className="operator-card operator-output"><small>02 · AAVA BUILDS</small><strong>Ready to sell</strong><div><span>Product profile</span><span>Smart price</span><span>Studio imagery</span><span>Listing copy</span></div></div>
        <p>From camera roll to catalog</p>
      </div>
    </section>

    <section className="marketing-proof"><span>FOR SAREES</span><i /><span>KURTIS</span><i /><span>LEHENGAS</span><i /><span>HANDLOOM</span><i /><span>EVERYDAY WEAR</span></section>

    <section className="marketing-how" id="how"><div className="marketing-section-title"><p>ONE SIMPLE FLOW</p><h2>Show it. Say it.<br /><em>Sell it beautifully.</em></h2><span>No catalog team, copywriter, or studio required. Aava works beside you from first photo to published product.</span></div><div className="marketing-steps"><article><b>01</b><span>⌾</span><h3>Capture the piece</h3><p>Use your phone camera. Portrait, square, bright, blurry—Aava starts with what you have.</p></article><article><b>02</b><span>●</span><h3>Tell its story</h3><p>Speak naturally in English or Telugu. Mention fabric, cost, occasion, or whatever you know.</p></article><article><b>03</b><span>✦</span><h3>Review Aava&apos;s work</h3><p>Approve the product profile, pricing, professional images, copy, and ready-to-share content.</p></article></div></section>

    <section className="marketing-features" id="features"><header><p>AN AUTONOMOUS COMMERCE OPERATOR</p><h2>One assistant. An entire<br />catalog operation.</h2></header><div><article className="feature-wide"><span>VISION + VOICE</span><h3>Aava understands the garment—not just the photograph.</h3><p>Fabric, colours, weave, work, occasion, style, and customer fit become a structured product truth record.</p><div className="truth-tags"><b>Silk</b><b>Kanjeevaram</b><b>Wedding</b><b>Gold zari</b><b>Premium</b></div></article><article><span>PRICING</span><h3>Price with context.</h3><p>Budget, balanced, and premium options with margins and transparent reasoning.</p><strong>₹2,490 <small>recommended</small></strong></article><article><span>CREATIVE STUDIO</span><h3>Professional presentation.</h3><p>Catalog, lifestyle, campaign, and Reel assets—checked against the original product.</p><div className="creative-frames"><i /><i /><i /></div></article><article><span>YOUR STOREFRONT</span><h3>A boutique customers can discover.</h3><p>Published products, natural-language search, and real visits and enquiries for every store.</p><Link href="/auth/sign-up">Create yours →</Link></article></div></section>

    <section className="marketing-story" id="story"><p>MADE FOR THE WAY YOU ALREADY SELL</p><blockquote>“Aava does not ask a boutique owner to become a marketer, photographer, or software expert. It turns the knowledge she already has into commerce.”</blockquote><div><span>Private merchant workspace</span><span>Every boutique separated</span><span>You approve before publishing</span></div></section>

    <section className="marketing-cta"><div className="cta-mark">आ</div><p>YOUR NEXT COLLECTION STARTS HERE</p><h2>Let your products look as<br /><em>special as they are.</em></h2><span>Create your boutique workspace in a few minutes.</span><div><Link href="/auth/sign-up">Get started with Aava →</Link><Link href="/auth/sign-in">I already have an account</Link></div></section>
    <footer className="marketing-footer"><Link href="/" className="marketing-logo"><span>आ</span><strong>aava</strong></Link><p>Autonomous commerce for independent Indian fashion.</p><div><Link href="/auth/sign-in">Sign in</Link><Link href="/auth/sign-up">Get started</Link></div></footer>
  </main>;
}
