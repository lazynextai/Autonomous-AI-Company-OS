// Optional per-client entry point. Deliberately contains no company or fleet access.
import { expireDelivery, handleDelivery } from "./delivery/service";
import type { DeliveryEnv } from "./delivery/service";

export default {
  fetch: handleDelivery,
  async scheduled(_event: ScheduledController, env: DeliveryEnv) {
    await expireDelivery(env);
  },
} satisfies ExportedHandler<DeliveryEnv>;
