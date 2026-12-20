import offering from "../../core/operations/offering.json";

// The company_brain row describes the existing companion project. A missing
// or stale row is never an instruction to bootstrap another company, reset
// metrics, publish Pages, select a product with AI or replace a live Worker.
export function maintenanceTarget(brain: { product_name?: unknown; live_urls?: unknown } | null) {
  if (typeof brain?.product_name !== "string" ||
      brain.product_name.trim().toLowerCase() !== offering.companion.name.toLowerCase() ||
      typeof brain.live_urls !== "string") return null;
  try {
    const value: unknown = JSON.parse(brain.live_urls)?.repo;
    if (typeof value !== "string") return null;
    const host = "https://github.com/";
    const path = value.replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase();
    // Previous official owners are aliases only. Use the current owner even
    // when a legacy record still points at one of the retired names.
    if (![offering.companion.repository, "lazynext-ai/accessibility-checker",
        "lazynext-platform/accessibility-checker"].some(repo => path === host + repo)) return null;
    return { repo: host + offering.companion.repository };
  } catch {
    return null;
  }
}

export const companyScope = [
  offering.name, offering.mission, offering.work, offering.limits, offering.companion.purpose,
  "This maintenance queue can only propose local tests and documentation for the existing free checker.",
  "Never propose a different product, deploy, live signup, billing, direct contact or promotion.",
].join(" ");
