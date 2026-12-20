import * as OTPAuth from "otpauth";

type ReadSetting = (path: string, body: { key: string }) => Promise<Response>;

// Only return a code checker. Neither the key nor an enrollment URI belongs
// in a response. An incomplete or failed read must never skip verification.
export async function ownerAuthenticator(read: ReadSetting) {
  async function get(key: string) {
    const reply = await read("/kv/get", { key });
    if (!reply.ok) return null;
    const data = await reply.json();
    return data?.value;
  }

  try {
    if ((await get("flag:two_factor")) !== "true") return null;
    const value = await get("2fa:secret");
    if (typeof value !== "string" || !value.trim()) return null;
    const secret = OTPAuth.Secret.fromBase32(value);
    // A short status string can also decode as Base32. Reject truncated values.
    if (secret.bytes.length < 10) return null;
    // Retain the existing enrollment and its six-digit, 30-second settings.
    const factor = new OTPAuth.TOTP({
      issuer: "Lazynext", label: "founder", algorithm: "SHA1",
      digits: 6, period: 30, secret,
    });
    return (code: unknown) => typeof code === "string" &&
      /^[0-9]{6}$/.test(code) && factor.validate({ token: code, window: 1 }) !== null;
  } catch {
    return null;
  }
}

export const checkUnavailable = "The phone check is unavailable. Please try again later.";
