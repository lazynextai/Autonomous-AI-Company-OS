// Ghost blog worker — one Cloudflare Container running the official
// ghost image with embedded sqlite. Zero external services; content lives
// on the container fs under /var/lib/ghost/content. A new instance can
// start without an owner, so guard setup before contacting the container.
import { Container } from "@cloudflare/containers";
import { guardSetup } from "./setup";

interface Env {
  GHOST: DurableObjectNamespace<GhostBlog>;
}

export class GhostBlog extends Container<Env> {
  defaultPort = 2368; // ghost's own listen port
  sleepAfter = "30m";

  envVars = {
    url: "https://ghost.lazynext.com",
    NODE_ENV: "production",
    server__host: "0.0.0.0",
    server__port: "2368",
    database__client: "sqlite3",
    database__connection__filename:
      "/var/lib/ghost/content/data/ghost.db",
    mail__transport: "Direct",
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const denied = guardSetup(req);
    if (denied) return denied;
    const id = env.GHOST.idFromName("singleton");
    const stub = env.GHOST.get(id);
    return stub.fetch(req);
  },
};
