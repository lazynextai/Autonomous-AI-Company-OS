/** One test address in, one test address out. The writer is responsible
 * for supplying the final mapped alias. We never store that second value. */
export type RecipientCheck = "matched" | "different" | "unverified";

export function recipientCheck(trace: string, alias: unknown): RecipientCheck {
  if (typeof trace !== "string" || !/^[a-f0-9]{32}$/.test(trace) ||
      typeof alias !== "string" || !/^[a-f0-9]{32}$/.test(alias)) return "unverified";
  return alias === trace ? "matched" : "different";
}
