// Server-side issuer. Only explicitly provisioned requests have a recovery key.
function hex(data: ArrayBuffer) {
  return Array.from(new Uint8Array(data), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function issueReplacement(configuration: string | undefined, id: string, now = Date.now()) {
  if (!configuration || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return null;
  const encode = new TextEncoder();
  const index = hex(await crypto.subtle.digest("SHA-256", encode.encode(id)));
  try {
    const grant = JSON.parse(configuration)?.[index];
    if (!grant || !["request", "certificate"].includes(grant.scope) ||
        typeof grant.key !== "string" || !/^[0-9a-f]{64}$/.test(grant.key)) return null;
    const raw = Uint8Array.from(grant.key.match(/../g) as string[], (part) => parseInt(part, 16));
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expiry = String(Math.floor(now / 1000) + 900);
    const input = encode.encode(JSON.stringify(["lazynext.owner.v1", id, grant.scope, expiry]));
    const proof = hex(await crypto.subtle.sign("HMAC", key, input));
    const path = grant.scope === "certificate" ? "/certificate" : "";
    return {
      url: `https://ai-company.lazynext.com/sign/${id}${path}?t=r1.${expiry}.${proof}`,
      expiresAt: Number(expiry) * 1000,
    };
  } catch {
    return null;
  }
}
