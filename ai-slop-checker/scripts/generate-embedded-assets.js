"use strict";
/**
 * Lazynext AI Slop Checker — regenerate api/embedded-assets.js.
 *
 * Embeds llms.txt, api/openapi.json, robots.txt and sitemap.xml as string
 * constants so the Workers entry (api/worker.js) can serve the discovery
 * routes without node:fs — workerd has no filesystem, and the previously
 * used readFileSync calls made the Worker bundle fail (wrangler refuses
 * external node:* imports in Service Worker format).
 *
 * The deployed worker prefers passing these routes through the [assets]
 * binding (env.ASSETS, byte-exact files); the embedded constants are the
 * env-less fallback (local unit tests) and keep the routes working wherever
 * the binding is absent.
 *
 * Usage: node scripts/generate-embedded-assets.js
 * (also: npm run gen:assets)
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const LLMS_SRC = path.join(ROOT, "llms.txt");
const OPENAPI_SRC = path.join(ROOT, "api", "openapi.json");
const ROBOTS_SRC = path.join(ROOT, "robots.txt");
const SITEMAP_SRC = path.join(ROOT, "sitemap.xml");
const OUT = path.join(ROOT, "api", "embedded-assets.js");

const llms = fs.readFileSync(LLMS_SRC, "utf8");
const openapi = fs.readFileSync(OPENAPI_SRC, "utf8");
const robots = fs.readFileSync(ROBOTS_SRC, "utf8");
const sitemap = fs.readFileSync(SITEMAP_SRC, "utf8");

const out =
  '"use strict";\n' +
  "// GENERATED FILE — do not edit by hand. Regenerate with:\n" +
  "//   node scripts/generate-embedded-assets.js   (npm run gen:assets)\n" +
  "//\n" +
  "// Embeds llms.txt, api/openapi.json, robots.txt and sitemap.xml as\n" +
  "// constants so the Workers entry (api/worker.js) can serve those routes\n" +
  "// without node:fs (no filesystem at the edge). The deployed worker passes\n" +
  "// them through the [assets] binding when present; these constants are the\n" +
  "// env-less fallback (unit tests / local). Drift is pinned by\n" +
  "// test/worker-edge.test.js (embedded content must equal the files on\n" +
  "// disk) — regenerate after editing any of them.\n" +
  "const LLMS_TXT = " + JSON.stringify(llms) + ";\n" +
  "const OPENAPI_JSON = " + JSON.stringify(openapi) + ";\n" +
  "const ROBOTS_TXT = " + JSON.stringify(robots) + ";\n" +
  "const SITEMAP_XML = " + JSON.stringify(sitemap) + ";\n" +
  "module.exports = { LLMS_TXT, OPENAPI_JSON, ROBOTS_TXT, SITEMAP_XML };\n";

fs.writeFileSync(OUT, out);
console.log(
  `wrote api/embedded-assets.js (llms.txt ${Buffer.byteLength(llms)} bytes, ` +
  `openapi.json ${Buffer.byteLength(openapi)} bytes, ` +
  `robots.txt ${Buffer.byteLength(robots)} bytes, ` +
  `sitemap.xml ${Buffer.byteLength(sitemap)} bytes)`
);
