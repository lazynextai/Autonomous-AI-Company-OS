// New rows contain only a nonce. An independent Worker secret signs the link.
export interface SignIdentity {
  public_id: string;
  token: string;
  doc_hash: string | null;
  signer_email: string;
}

export const privateHeaders = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-frame-options": "DENY",
};

export function readyForSigning(secret: string | undefined): secret is string {
  return typeof secret === "string" && /^[0-9a-f]{64}$/.test(secret);
}

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
}

function keyFor(secret: string) {
  if (!readyForSigning(secret)) throw new Error("Signing key unavailable");
  return crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function input(row: SignIdentity) {
  return new TextEncoder().encode(JSON.stringify([
    "lazynext.sign.v2", row.public_id, row.token, row.doc_hash, row.signer_email,
  ]));
}

export async function issuedToken(secret: string, row: SignIdentity): Promise<string> {
  if (!row.token.startsWith("v2:")) return row.token;
  const signature = await crypto.subtle.sign("HMAC", await keyFor(secret), input(row));
  return "v2." + Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function acceptsToken(secret: string | undefined, row: SignIdentity, token: string) {
  // Existing requests retain their original invitations until the owner
  // elects to replace them. A v2 nonce cannot use this compatibility path.
  if (!row.token.startsWith("v2:")) return !!row.token && row.token === token;
  if (!readyForSigning(secret) || !/^v2\.[a-f0-9]{64}$/.test(token)) return false;
  return crypto.subtle.verify("HMAC", await keyFor(secret), bytes(token.slice(3)), input(row));
}
