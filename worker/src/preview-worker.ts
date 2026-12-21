/**
 * Reference client application for a disposable rehearsal. Replace the
 * application's terminal action in a real pilot. This standalone example
 * cannot establish that any client's original routing works.
 */
import { checkPreviewRequest, sandboxBuild, syntheticSubmission, saveTestRecord } from "./delivery/preview";
import type { TestSink } from "./delivery/preview";
import { newsletter, recordForInbox } from "./delivery/subscriber";
import { code, Invalid } from "./delivery/model";

interface Env extends TestSink {
  PREVIEW_TEST_LIST: string;
}
const form = `<form id="newsletter" action="/_lazynext/submit/newsletter" method="post">
  <label for="signup-email">Email</label>
  <input name="email" autocomplete="email" id="signup-email" type="email" required>
  <button type="submit">Subscribe</button>
</form>`;
const confirmation =
  '<p role="status">Subscribed</p><p>The independent observer must still confirm the test record.</p>';

function page(content: string, build: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test newsletter | Lazynext</title>
<style>
:root{font:106%/1.5 system-ui,sans-serif;color:#12253f;background:#f4f7fb}
main{margin:clamp(1rem,9vh,7rem) auto;padding:clamp(1rem,5vw,3rem);max-width:26rem;background:white;border:1px solid #cddae9;border-radius:1rem}
small{color:#034ba1;font-weight:650}h1{line-height:1.15;font-size:clamp(1.75rem,7vw,2.4rem)}
input,button{display:block;font:inherit;box-sizing:border-box;padding:.65rem .8rem;width:100%;border:1px solid #546785;border-radius:.4rem}
label{display:block;font-weight:600;margin:.9rem 0 .4rem}button{color:white;background:#064cba;border:0;font-weight:650;margin:1rem 0}
:focus-visible{outline:3px solid #003a86;outline-offset:4px}
[role=status]{color:#116035;font-size:1.5rem;font-weight:700}
</style><main><small>LAZYNEXT / PRIVATE REHEARSAL</small><h1>Test newsletter</h1>
<p>This form accepts synthetic addresses. No person will receive email.</p>${content}</main></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "x-lazynext-preview": "sandbox",
        "x-lazynext-release": build,
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex, nofollow",
      },
    },
  );
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let release = "unconfigured";
    try {
      release = sandboxBuild(env);
      const destination = code(env.PREVIEW_TEST_LIST, "Preview list");
      checkPreviewRequest(request, env);
      const path = new URL(request.url).pathname;
      if (request.method === "GET" && path === "/landing") return page(form, release);
      if (path !== "/_lazynext/submit/newsletter") return page("<p>Unknown path.</p>", release, 404);
      const attempt = await syntheticSubmission(request, env, "newsletter");
      // This demo has one logical subscriber record per synthetic address. An
      // existing application should use its actual logical record identifier.
      const subscriber = newsletter(attempt.email, destination);
      await saveTestRecord(env, recordForInbox({ trace: attempt.trace, release }, subscriber));
      return page(confirmation, release);
    } catch (e) {
      return page(
        "<p>Review this test with the owner before trying again.</p>",
        release,
        e instanceof Invalid ? e.status : 503,
      );
    }
  },
} satisfies ExportedHandler<Env>;
