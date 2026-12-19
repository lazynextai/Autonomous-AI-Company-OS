// Optional entry point for ONE client-approved pilot. Never deployed on the
// shared rehearsal. Only a service binding can read its evidence projection.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { DeliveryEnv } from "./delivery/service";
import type { PilotBinding } from "./workspace/receipts";
import { summarize } from "./workspace/receipts";
export { default } from "./delivery-worker";

type Env = DeliveryEnv & { PILOT_COMPANY?: string };
export class PilotProof extends WorkerEntrypoint<Env> {
  async summary(project: string, ticket: string, link: PilotBinding) {
    if (!link || !this.env.PILOT_COMPANY || this.env.PILOT_COMPANY !== link.company) return null;
    try {
      return await summarize(this.env, project, ticket, Date.now(), link);
    } catch {
      return null;
    }
  }
}
