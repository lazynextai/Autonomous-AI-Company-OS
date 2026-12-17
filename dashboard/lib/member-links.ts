// Store a purpose-specific digest. A database export must never double as
// the email link. Inputs come from the network, even for a typed request.
export async function memberLinkDigest(kind: "verify" | "reset", token: unknown) {
  if (typeof token !== "string" || !/^[0-9a-f]{48}$/.test(token)) return null;
  const bytes = new TextEncoder().encode(`lazynext/member/${kind}/v1/${token}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return "v1:" + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

// Check expiry and consume the link in one write. Exactly one request can
// report a changed row, even if the member opens the same link in two tabs.
export const confirmMember = `UPDATE users
  SET email_verified = 1, verify_token = NULL
  WHERE verify_token = ? AND email_verified = 0
    AND datetime(created_at) > datetime('now', '-24 hours')
    AND datetime(created_at) <= datetime('now')`;

// Recovery proves access to the inbox with a fresh one-hour link. It also
// replaces any password chosen before confirmation. No session is issued.
export const recoverMember = `UPDATE users
  SET password_hash = ?, salt = ?, reset_token = NULL, reset_expires = NULL,
      email_verified = 1, verify_token = NULL
  WHERE reset_token = ? AND datetime(reset_expires) > datetime('now')`;
