export type Scope = {
  mode: "fixture" | "pilot"; space: string; reviewer: string; destination: string;
  origin: string; windowSeconds: number;
};
export type Overview = {
  id: string; revision: number; status: string; title: string; next: string; task: string; kind: string;
  release?: string; attempts: number; maxRuns: number; retainUntil: number; updatedAt: number;
  costs: { humanMinutes: number; directCents: number; recordedRuns: number }; reopenCount: number;
};
export type Board = {
  items: Overview[]; scope: Scope; next: string | null; now: number; dailyLimit: number; runs24h: number;
};
export type Detail = Overview & {
  compatible: boolean; digest: string; now: number; reconcile: boolean;
  checks: { width: number; result: string; reviewWidth?: number }[];
  current: {
    spec: Scope & { path: string; form: string; labels: string[]; button: string; confirmation: string };
    run?: {
      id: string; permission: string; release: string; expiresAt: number; authorizedAt: number;
      resolvedBy?: string; startedAt?: number; reportedAt?: number; observeAfter?: number; observedAt?: number;
      tool?: { browser: string; runner: string };
      probes: {
        width: number; browser?: { signal: string; elapsedMs: number; stableMs?: number; displayWidths?: number[]; reviewWidth?: number };
        receipt?: { available: boolean; matches: number; other: number; digest: string | null;
          mapping?: "matched" | "different" | "unverified" };
      }[];
    };
    reason: string; costRun?: string;
    firstFailure?: { release: string; reason: string };
    repair?: { reference: string; release: string };
    lastAccepted?: { reference: string; release: string; at: number };
    review?: { reference: string; accepted: boolean; at: number; visualReview?: true };
  };
  events: { revision: number; at: number; action: string; actor: string; digest: string }[];
};
export type Command = (id: string, revision: number, action: string, data: Record<string, unknown>) => Promise<void>;
const signals: Record<string, string> = {
  retry_conflict: "record number reused with different details",
  receipt_unknown: "evidence incomplete", recipient_mismatch: "wrong test address",
  layout_review: "review the display", low_contrast: "hard-to-read text",
  confirmation_changed: "conflicting reply", contrast_unknown: "readability uncertain",
  unsupported_form: "outside the email-only test", outside_scope: "outside the approved test",
};
export const words = (value: string) => Object.hasOwn(signals, value) ? signals[value] : value.replaceAll("_", " ");
export const date = (ms?: number) => !ms ? "Pending" : new Date(ms).toLocaleString(undefined, {
  month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
