"use client";

import Script from "next/script";

/**
 * Scalar's API reference, pinned to one release and checked against its
 * hash, so a changed file on the CDN never runs here.
 */
const SCALAR_SRC =
  "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.76.0/dist/browser/standalone.js";
const SCALAR_INTEGRITY =
  "sha384-oH1C0RwqcwbVXkC+r8A+4qRoyEUQdtxAzOwumkxZtQBBcsy61FOoPt7B50OVJYYQ";

type Scalar = {
  createApiReference: (target: string, config: Record<string, unknown>) => void;
};

function mount() {
  const { Scalar } = window as Window & { Scalar?: Scalar };
  Scalar?.createApiReference("#api-reference", {
    // The API's public document, through this app's own origin.
    url: "/openapi.json",
    // No calls to Scalar's own services: fonts, telemetry, its AI agent.
    withDefaultFonts: false,
    telemetry: false,
    agent: { disabled: true },
    mcp: { disabled: true },
    documentDownloadType: "json",
  });
}

/** Renders the API's OpenAPI document once Scalar's script has loaded. */
export function ApiReference() {
  return (
    <>
      <div id="api-reference" className="min-h-[60vh]" />
      <Script
        src={SCALAR_SRC}
        integrity={SCALAR_INTEGRITY}
        crossOrigin="anonymous"
        onReady={mount}
      />
    </>
  );
}
