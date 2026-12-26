import { sourceGuide, sourceIndex } from "./source-guide.mjs";
import { readFileSync } from "node:fs";

// Public routing only. Never put an agency identity or credential here.
// Keep the allowed origin as narrow as the owner pass destination.
const agencyHost = process.env.NEXT_PUBLIC_AGENCY_HOST || "";
if (agencyHost && !/^agency-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.lazynext\.com$/.test(agencyHost))
  throw new Error("Invalid dedicated agency host");

function publicOffer() {
  const { name, mission, work, proposal } = JSON.parse(
    readFileSync(new URL("../core/operations/offering.json", import.meta.url), "utf8")
  );
  if (![name, mission, work, proposal].every(value => typeof value === "string" && value.trim()))
    throw new Error("The public agency offer is incomplete");
  return { name, mission, work, proposal };
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Include just the public copy. Keep project files and private settings
  // outside the dashboard's build root.
  env: {
    NEXT_PUBLIC_LAZYNEXT_OFFER: JSON.stringify(publicOffer()),
    NEXT_PUBLIC_LAZYNEXT_GUIDE: JSON.stringify(sourceGuide()),
    NEXT_PUBLIC_LAZYNEXT_CODE: JSON.stringify(sourceIndex()),
    // Defined only for the server route. This contains a public, filtered copy, never GitHub credentials.
    LAZYNEXT_PUBLIC_PROJECT: process.env.LAZYNEXT_PUBLIC_PROJECT || "",
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            // This host is an authenticated admin surface — never index it.
            // robots.txt cannot enforce that here: the zone's Cloudflare
            // Managed Content preamble opens with `User-agent: * / Allow: /`,
            // and RFC 9309 §2.2.2 resolves an equal-length Allow/Disallow
            // conflict in favour of Allow, voiding any appended Disallow group.
            // Set in proxy.ts as well, which is what carries it onto the 307.
            key: "X-Robots-Tag",
            value: "noindex, nofollow",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            // Owner pages and private link responses share this policy. The
            // deployment can override a handler's narrower response header.
            key: "Referrer-Policy",
            value: "no-referrer",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy",
            // Next App Router needs inline scripts/styles; connect stays same-origin
            // plus the platform/product surfaces the dashboard talks to.
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              "connect-src 'self' https://ai-company.lazynext.com https://api.lazynext.com https://checker.lazynext.com https://penpot.lazynext.com https://workspace.lazynext.com/api/open" +
              (agencyHost ? " https://" + agencyHost + "/api/open" : ""),
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
