// The provider receives a known plan. No arbitrary products, buyers or return URLs.
export const plans = { Team: 4900, Scale: 19900 } as const;
export type Plan = keyof typeof plans;
export const testPlan = (v: unknown): v is Plan => v === "Team" || v === "Scale";
type Call = (path: string, body: unknown, method: string, internal: boolean) => Promise<Response>;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function sandboxAddress(value: unknown, session?: unknown): value is string {
  if (typeof value !== "string") return false;
  const key = /^https:\/\/test\.checkout\.dodopayments\.com\/session\/(cks_[A-Za-z0-9_-]{5,120})$/.exec(
    value,
  );
  return !!key && key[0] === value && (session === undefined || key[1] === session);
}

export function checkoutRequest(headers: Headers, query: string) {
  return (
    !query &&
    headers.get("host") === "dashboard.lazynext.com" &&
    headers.get("origin") === "https://dashboard.lazynext.com" &&
    (!headers.has("sec-fetch-site") || headers.get("sec-fetch-site") === "same-origin") &&
    headers.get("x-lz-confirm") === "mutate" &&
    headers.get("content-type")?.split(";")[0].trim() === "application/json" &&
    Number(headers.get("content-length") || 0) <= 180
  );
}

const exactPrice = (p: unknown, plan: Plan) =>
  record(p) &&
  p.type === "recurring_price" &&
  p.price === plans[plan] &&
  p.currency === "USD" &&
  p.payment_frequency_count === 1 &&
  p.payment_frequency_interval === "Month" &&
  p.trial_period_days === 0;

function productMatches(p: unknown, plan: Plan) {
  return (
    record(p) &&
    p.name === plan &&
    p.is_recurring === true &&
    p.archived !== true &&
    typeof p.product_id === "string" &&
    /^pdt_[A-Za-z0-9]{5,80}$/.test(p.product_id)
  );
}

const root = "/api/v1/billing";
export async function checkoutSession(body: unknown, call: Call, configured?: string) {
  if (!record(body) || Object.keys(body).length !== 2 || !testPlan(body.plan) || body.mode !== "test")
    return { status: 400, error: "Choose a listed test plan." } as const;
  const plan = body.plan;
  try {
    const list = await call(root + "/products", undefined, "GET", true);
    if (!list.ok) throw Error();
    const catalogue: unknown = await list.json();
    if (!record(catalogue) || !Array.isArray(catalogue.items) || catalogue.items.length >= 100) throw Error();
    const matches = catalogue.items.filter((p) => record(p) && p.name === plan);
    const p = matches[0];
    if (
      matches.length !== 1 ||
      !productMatches(p, plan) ||
      p.currency !== "USD" ||
      p.price !== plans[plan] ||
      !exactPrice(p.price_detail, plan) ||
      (configured !== undefined && configured !== p.product_id)
    )
      throw Error();
    const detail = await call(root + "/products/" + p.product_id, undefined, "GET", true);
    if (!detail.ok) throw Error();
    const item = await detail.json();
    if (!productMatches(item, plan) || item.product_id !== p.product_id || !exactPrice(item.price, plan))
      throw Error();
    const created = await call(root + "/checkout", { product_id: p.product_id, plan }, "POST", true);
    if (!created.ok) throw Error();
    const result: unknown = await created.json();
    if (
      !record(result) ||
      result.mode !== "test" ||
      typeof result.session_id !== "string" ||
      !sandboxAddress(result.checkout_url, result.session_id)
    )
      throw Error();
    return { status: 200, checkout_url: result.checkout_url, mode: "test" } as const;
  } catch {
    // Upstream errors can contain identifiers and provider diagnostics.
    return {
      status: 503,
      error:
        "Couldn’t confirm the test plan or address. No payment was submitted. Check the setup before trying again.",
    } as const;
  }
}

// Compare displayed amounts in a single currency, entirely inside the tab.
// A translated price alone says nothing about whether an order was paid.
export function checkTotal(input: string[], plan: Plan, currency: string) {
  if (!testPlan(plan) || !["USD", "INR", "EUR", "GBP"].includes(currency) || input.length !== 4) return null;
  const amounts: number[] = [];
  for (const value of input) {
    if (typeof value !== "string") return null;
    const parsed = /^(0|[1-9]\d{0,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
    if (!parsed) return null;
    amounts.push(Number(parsed[1]) * 100 + Number((parsed[2] || "").padEnd(2, "0")));
  }
  const [base, extra, discount, total] = amounts;
  if (!base || discount > base || !total) return null;
  const wanted = base + extra - discount;
  return {
    expected: wanted,
    difference: total - wanted,
    catalogue: currency === "USD" ? plans[plan] === base : null,
  };
}
