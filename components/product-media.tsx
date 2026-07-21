"use client";

/* eslint-disable @next/next/no-img-element */

import { type ReactNode, useState } from "react";

const demoPositions = new Set(["left", "center", "right"]);

function demoSprite(url: string) {
  const hashIndex = url.lastIndexOf("#");
  if (hashIndex === -1) return null;
  const position = url.slice(hashIndex + 1);
  if (!demoPositions.has(position)) return null;
  return { source: url.slice(0, hashIndex), position };
}

export function ProductMedia({
  src,
  alt,
  className = "",
  fallback,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  fallback: ReactNode;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const failed = Boolean(src && failedSource === src);
  const sprite = src ? demoSprite(src) : null;

  if (!src || failed) return <>{fallback}</>;

  if (sprite) {
    return (
      <span className={`aava-demo-product-media aava-demo-product-media-${sprite.position} ${className}`.trim()} role="img" aria-label={alt}>
        <img src={sprite.source} alt="" aria-hidden="true" onError={() => setFailedSource(src)} />
      </span>
    );
  }

  return <img className={className || undefined} src={src} alt={alt} onError={() => setFailedSource(src)} />;
}
