// Dedicated, private controller for one agency. No public sign-in or company
// credentials. Approval references stay on this side of the service binding.
import { WorkerEntrypoint } from "cloudflare:workers";
import { config, expireDelivery, handleDelivery } from "./delivery/service";
import type { DeliveryEnv } from "./delivery/service";
import type { PilotBinding } from "./workspace/receipts";
import { summarize } from "./workspace/receipts";
import { validWindow } from "./workspace/policy";
import type { AgencyWindow } from "./workspace/policy";
import type { ReleaseRecords } from "./pilot-inbox-worker";

type Env = DeliveryEnv & {
  PILOT_COMPANY?: string;
  PILOT_REVIEW?: string;
  PILOT_AUTHORIZATION?: string;
  RELEASE_RECORDS?: Pick<ReleaseRecords, "check">;
};
type Permission = AgencyWindow & { privacyRef: string; scopeRef: string; recheckRef: string };

// These references point at records checked by a person outside the system.
// A form, AI suggestion or click on the planning page cannot supply them.
function permission(env: Env): Permission | null {
  const raw = env.PILOT_AUTHORIZATION;
  if (!raw || raw.length > 1024) return null;
  try {
    const p: Permission = JSON.parse(raw);
    const ref = (v: string) => typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,62}$/.test(v);
    const { scope } = config(env);
    return p &&
      Object.keys(p).length === 8 &&
      Object.values(p).every((v) => typeof v === "string") &&
      p.company === env.PILOT_COMPANY &&
      p.space === scope.space &&
      scope.mode === "pilot" &&
      validWindow(p) &&
      ref(p.scopeRef) &&
      ref(p.privacyRef) &&
      ref(p.recheckRef) &&
      new Set([p.privacyRef, p.scopeRef, p.recheckRef].map((id) => id.toLowerCase())).size === 3
      ? p
      : null;
  } catch {
    return null;
  }
}

export class PilotProof extends WorkerEntrypoint<Env> {
  async available(w: AgencyWindow) {
    const p = permission(this.env);
    return !!(
      p &&
      w &&
      p.host === w.host &&
      p.space === w.space &&
      p.company === w.company &&
      p.start === w.start &&
      p.end === w.end
    );
  }
  async summary(project: string, ticket: string, link: PilotBinding) {
    const p = permission(this.env);
    if (!p || !link || p.company !== link.company || p.space !== link.scope) return null;
    try {
      const { host, start, end, company, space, recheckRef } = p;
      const result = await summarize(this.env, project, ticket, Date.now(), link, this.env.PILOT_REVIEW, {
        reader: this.env.RELEASE_RECORDS, window: { host, start, end, company, space, recheckRef },
      });
      if (!result) return null;
      return { ...result, expires: Math.min(result.expires, Date.parse(p.end)) };
    } catch {
      return null;
    }
  }
}

export default {
  fetch(request: Request, env: Env) {
    const p = permission(env);
    return handleDelivery(request, { ...env, approvedUntil: p ? Date.parse(p.end) : 0 });
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await expireDelivery(env);
  },
} satisfies ExportedHandler<Env>;
