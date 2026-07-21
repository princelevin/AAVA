import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ThemeToggle } from "@/components/theme-toggle";
import "./globals.css";

const themeBootstrap = `
  (function () {
    var theme = "light";
    try {
      var saved = window.localStorage.getItem("aava-theme");
      if (saved === "light" || saved === "dark") theme = saved;
    } catch (_) {}
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  })();
`;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#f7f2e8",
};

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  const metadataBase = new URL(`${protocol}://${host}`);
  const title = "Aava — Your autonomous commerce saathi";
  const description = "Turn product photos and voice notes into beautiful listings, smart prices, social posts and a storefront.";

  return {
    metadataBase,
    title,
    description,
    icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
    openGraph: {
      title,
      description,
      type: "website",
      images: [{ url: "/og-dark.png", width: 1731, height: 909, alt: "Aava — Show it. Say it. Sell it." }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-dark.png"] },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" data-theme="light" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head><body>{children}<ThemeToggle /></body></html>;
}
