// Private rehearsal only. The normal credentialed HTTP API remains unchanged.
// This named service exposes only the scoped, synthetic evidence projection.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { DeliveryEnv } from "./delivery/service";
import { summarize } from "./workspace/receipts";
export { default } from "./delivery-worker";

export class WorkspaceReceipts extends WorkerEntrypoint<DeliveryEnv> {
  async summary(project: string, ticket: string) {
    try {
      return await summarize(this.env, project, ticket, Date.now());
    } catch {
      return null;
    }
  }
}
