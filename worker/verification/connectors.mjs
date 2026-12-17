import { createHash } from "node:crypto";
import { schnorr } from "@noble/curves/secp256k1";
import { withTestRelay } from "./network.mjs";

// Deliberately synthetic. Rehearsals never load a company secret.
const CREDS = {
  x: "fake-x-bearer-token",
  nostr: "1".repeat(64) + "|wss://relay.example.invalid",
  signwell: "test:synthetic-only",
  linkedin: "fake-linkedin-token-1234:987654",
  meta: "fake-meta-token:12345",
  facebook: "fake-page-token:page_id",
  instagram: "fake-ig-token:ig_user",
  threads: "fake-threads-token:threads_user",
  bluesky: "handle.invalid:app-password-1234",
  mastodon: "mastodon.invalid:fake-token",
  reddit: "fake-session-cookie:loid1234:testsub",
  pinterest: "fake-pinterest-token:board_id",
  vk: "fake-vk-token:-123456",
  youtube: "fake-youtube-token",
  snapchat: "fake-snap-token:11111111-1111-4111-8111-111111111111",
  tiktok: "fake-tiktok-token",
  gmb: "fake-gmb-token:accounts/1/locations/2",
  discord: "https://discord.invalid/api/webhooks/1/fake-webhook-token",
  slack: "https://hooks.slack.invalid/services/T000/B000/fake-webhook-token",
  telegram: "123456:fake-bot-token:chat_id",
  matrix: "https://matrix.invalid|!room:matrix.invalid|fake-token",
  teams: "https://prod-1.westus.logic.azure.invalid/workflows/fake",
  mattermost: "https://mattermost.invalid/hooks/fake-hook-token",
  zulip: "https://zulip.invalid|bot@zulip.invalid|fake-zulip-key",
  viber: "fake-viber-token",
  line: "fake-line-channel-token",
  devto: "fake-devto-key",
  hashnode: "fake-hashnode-token:publication_id",
  medium: "uid1234|session1234|xsrf1234",
  wordpress: "https://wp.invalid|editor|fake-app-password",
  github: "fake-github-pat",
  gitlab: "fake-gitlab-pat",
  tumblr: "fake-tumblr-token:blogname",
  ghost: "https://ghost.invalid|keyid:0707070707070707070707070707070707070707070707070707070707070707",
  beehiiv: "fake-beehiiv-key:pub_id",
  lemmy: "https://lemmy.invalid|user|fake-password",
  listmonk: "https://listmonk.invalid|user|fake-pass|1",
  webhook: "https://webhook.invalid/abc|fake-bearer",
  ayrshare: "fake-ayrshare-key",
  postiz: "fake-postiz-key|*|https://postiz.invalid/api",
  buffer: "fake-buffer-key:channel_id",
  letmepost: "fake-letmepost-key|acct1234",
  twilio: "ACfake:fake-twilio-token:+15550000000",
  whatsapp: "fake-wa-token:phone_number_id",
  // brevo's dispatch resolves its own credential from KV (`brevoSend` →
  // `brevoCred` → conn:brevo / BREVO_API_KEY), so the route-level cred is only
  // what the caller holds; the preview reads the same KV key a real send does.
  brevo: "support@fake.invalid:fake-brevo-api-key",
};

const PAYLOAD = {
  text: "A short preview payload",
  to: "recipient@example.invalid",
  subject: "Subject line",
  template_id: "tpl_fixture",
  signer_email: "recipient@example.invalid",
  image_url: "https://media.example.invalid/fixture.png",
  media_id: "22222222-2222-4222-8222-222222222222",
  media_url: "https://media.example.invalid/fixture.png",
};

// Ordered requests expected at the isolated receiver. All of these names
// describe the request under test. The bundle has no forwarding transport.
const EXPECTED = {
  x: ["POST api.x.com/2/tweets"],
  linkedin: ["POST api.linkedin.com/rest/posts"],
  meta: ["POST graph.facebook.com/v25.0/act_12345/ads"],
  facebook: ["POST graph.facebook.com/v25.0/page_id/feed"],
  instagram: [
    "POST graph.facebook.com/v25.0/ig_user/media",
    "POST graph.facebook.com/v25.0/ig_user/media_publish",
  ],
  threads: [
    "POST graph.threads.net/v1.0/threads_user/threads",
    "POST graph.threads.net/v1.0/threads_user/threads_publish",
  ],
  bluesky: [
    "POST bsky.social/xrpc/com.atproto.server.createSession",
    "POST bsky.social/xrpc/com.atproto.repo.createRecord",
  ],
  mastodon: ["POST mastodon.invalid/api/v1/statuses"],
  reddit: ["GET www.reddit.com/", "POST oauth.reddit.com/api/submit"],
  pinterest: ["POST api.pinterest.com/v5/pins"],
  vk: ["POST api.vk.com/method/wall.post"],
  youtube: [
    "POST upload.youtube.com/upload/youtube/v3/videos",
    "GET media.example.invalid/fixture.mp4",
    "PUT media.example.invalid/upload/session",
  ],
  tiktok: ["POST open.tiktokapis.com/v2/post/publish/video/init/"],
  gmb: ["POST mybusiness.googleapis.com/v4/accounts/1/locations/2/localPosts"],
  snapchat: ["POST businessapi.snapchat.com/v1/public_profiles/11111111-1111-4111-8111-111111111111/stories"],
  discord: ["POST discord.invalid/api/webhooks/1/fake-webhook-token"],
  slack: ["POST hooks.slack.invalid/services/T000/B000/fake-webhook-token"],
  telegram: ["POST api.telegram.org/bot123456:fake-bot-token/sendMessage"],
  matrix: ["PUT matrix.invalid/_matrix/client/v3/rooms/!room%3Amatrix.invalid/send/m.room.message/:txn"],
  teams: ["POST prod-1.westus.logic.azure.invalid/workflows/fake"],
  mattermost: ["POST mattermost.invalid/hooks/fake-hook-token"],
  zulip: ["POST zulip.invalid/api/v1/messages"],
  viber: ["POST chatapi.viber.com/pa/send_message"],
  line: ["POST api.line.me/v2/bot/message/broadcast"],
  devto: ["POST dev.to/api/articles"],
  hashnode: ["POST hashnode.com/api/drafts", "POST gql-beta.hashnode.com/"],
  medium: ["POST medium.com/new-story", "POST medium.com/p/fixture/deltas", "POST medium.com/_/graphql"],
  wordpress: ["POST wp.invalid/wp-json/wp/v2/posts"],
  github: ["POST api.github.com/gists"],
  gitlab: ["POST gitlab.com/api/v4/snippets"],
  tumblr: ["POST api.tumblr.com/v2/blog/blogname/posts"],
  ghost: ["POST ghost.invalid/ghost/api/admin/posts/"],
  beehiiv: ["POST api.beehiiv.com/v2/publications/pub_id/posts"],
  lemmy: ["POST lemmy.invalid/api/v3/user/login", "POST lemmy.invalid/api/v3/post"],
  listmonk: ["POST listmonk.invalid/api/campaigns"],
  nostr: ["EVENT relay.example.invalid"],
  webhook: ["POST webhook.invalid/abc"],
  ayrshare: ["POST api.ayrshare.com/api/post"],
  postiz: ["GET postiz.invalid/api/public/v1/integrations", "POST postiz.invalid/api/public/v1/posts"],
  buffer: ["POST api.buffer.com/"],
  letmepost: ["POST api.letmepost.dev/v1/posts"],
  twilio: ["POST api.twilio.com/2010-04-01/Accounts/ACfake/Messages.json"],
  whatsapp: ["POST graph.facebook.com/v25.0/phone_number_id/messages"],
  brevo: ["POST api.brevo.com/v3/smtp/email"],
  signwell: [
    "GET www.signwell.com/api/v1/document_templates/tpl_fixture/",
    "POST www.signwell.com/api/v1/document_templates/documents/",
  ],
};

function example(name) {
  const base = { ...PAYLOAD };
  if (["youtube", "tiktok"].includes(name))
    Object.assign(base, { media_url: "https://media.example.invalid/fixture.mp4", privacy: "private" });
  if (name === "meta") Object.assign(base, { adset_id: "1000", creative_id: "2000" });
  if (name === "reddit") base.to = "testsub";
  return base;
}

// Only these receipts count. The receiver is part of the private test Worker.
// It cannot forward messages, even when a provider URL is embedded in the app.
export async function connectors({ store, key, origin, request, state, withReceiver }) {
  const prefix = "/api/v1/connectors";
  const headers = { "content-type": "application/json", "x-api-key": key };
  for (const [id, cred] of Object.entries(CREDS)) await store.put("conn:" + id, cred);
  const listing = await (await request(origin + prefix, { headers })).json();
  if (Object.keys(listing.connectors).length !== 45 || !Object.values(listing.connectors).every(Boolean))
    throw Error("Check fixture coverage");
  state.connectors = {};
  const call = (name, details) =>
    request(origin + prefix + "/" + name, { method: "POST", headers, body: JSON.stringify(details) });
  for (const name of Object.keys(listing.connectors)) {
    state.stage = name + " preview";
    const payload = example(name);
    const expected = EXPECTED[name];
    const r = await call(name, { ...payload, dry_run: true });
    const preview = await r.json();
    if (
      r.status !== 200 ||
      preview.gate !== "skipped_dry_run" ||
      !preview.dry_run ||
      !preview.supported ||
      !preview.preview_ok ||
      !preview.calls?.length
    )
      throw Error("Preview contract");
    const row = (state.connectors[name] = {
      preview: r.status,
      rendered: preview.calls.length,
      accepted: 0,
      steps: 0,
    });
    state.stage = name + " receipt";
    let sawPayload = false;
    const step = (route) => {
      if (expected[row.steps] !== route) {
        state.blocked++;
        throw Error("Unexpected request");
      }
      row.steps++;
    };
    const receive = async (req) => {
      const url = new URL(req.url);
      if (url.protocol !== "https:" || url.username || url.password || url.port)
        throw Error("Expected HTTPS");
      const path = name === "matrix" ? url.pathname.replace(/\/[0-9]{13}$/, "/:txn") : url.pathname;
      step(req.method + " " + url.hostname + path);
      const text = await req.text();
      if (text.includes("dry_run")) throw Error("Leaked dispatch option");
      const body = () => JSON.parse(text);
      if (name === "meta" && body().status !== "PAUSED") throw Error("Active ad");
      if (name === "signwell") {
        if (req.headers.get("x-api-key") !== "synthetic-only") throw Error("SignWell credential");
        if (req.method === "GET") return Response.json({ placeholders: [{ name: "Signer" }] });
        const msg = body();
        sawPayload =
          msg.test_mode === true &&
          msg.template_id === payload.template_id &&
          msg.recipients?.length === 1 &&
          msg.recipients[0].email === payload.signer_email &&
          msg.recipients[0].placeholder_name === "Signer";
      } else if (name === "snapchat") sawPayload = body().media_id === payload.media_id;
      else if (text.includes(payload.text) || text.includes(payload.text.replaceAll(" ", "+")))
        sawPayload = true;
      if (name === "brevo" && body().to?.[0].email !== payload.to) throw Error("Unexpected email");
      if (name === "postiz" && req.method === "POST") {
        const posts = body().posts;
        if (
          posts?.length !== 1 ||
          posts[0].integration.id !== "integration_id" ||
          posts[0].settings.__type !== "twitter"
        )
          throw Error("Unexpected channel");
      }
      if (name === "youtube" && req.method === "PUT" && text !== "video-fixture")
        throw Error("Missing uploaded bytes");
      if (name === "youtube" && req.method === "POST" && body().status.privacyStatus !== "private")
        throw Error("Video visibility");
      if (["instagram", "threads"].includes(name) && row.steps === 2 && !text.includes("fixture"))
        throw Error("Missing creation ID");
      if (row.steps === expected.length && req.method !== "GET" && text && sawPayload) row.accepted++;
      if (name === "youtube" && req.method === "GET")
        return new Response("video-fixture", { headers: { "content-type": "video/mp4" } });
      const headers = { location: "https://media.example.invalid/upload/session" };
      if (name === "reddit") headers["set-cookie"] = "token_v2=fake-session-only";
      if (name === "postiz" && req.method === "GET")
        return Response.json([
          { id: "integration_id", identifier: "twitter", disabled: false },
          { id: "disabled", identifier: "facebook", disabled: true },
          { id: "video", identifier: "youtube", disabled: false },
        ]);
      if (name === "medium" && url.pathname === "/_/graphql")
        return Response.json([{ data: { publishPost: { id: "fixture" } } }]);
      if (name === "buffer") return Response.json({ data: { createPost: { post: { id: "fixture" } } } });
      if (name === "hashnode")
        return Response.json({
          id: "fixture",
          draft: { id: "fixture" },
          post: { id: "fixture", url: "https://example.invalid/post" },
        });
      if (name === "slack") return new Response("ok");
      return Response.json(
        {
          id: "fixture",
          status: 0,
          ok: true,
          success: true,
          request_status: "SUCCESS",
          messageId: "test-mail",
          access_token: "fake-grant",
          accessJwt: "fake-access",
          jwt: "fake-jwt",
          did: "did:plc:fixture",
          response: { post_id: 1 },
          data: { id: "fixture" },
          result: { message_id: 1 },
          post_id: 1,
          uri: "fixture",
          cid: "fixture",
          login: "fixture",
          message_id: "fixture",
          payload: { value: { id: "fixture" } },
        },
        { headers },
      );
    };
    const socket = ([verb, event]) => {
      if (
        name !== "nostr" ||
        verb !== "EVENT" ||
        event.kind !== 1 ||
        event.content !== PAYLOAD.text ||
        !/^[0-9a-f]{128}$/.test(event.sig) ||
        !/^[0-9a-f]{64}$/.test(event.id)
      )
        throw Error("Unexpected relay event");
      step("EVENT relay.example.invalid");
      const hash = createHash("sha256")
        .update(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]))
        .digest("hex");
      if (event.id !== hash || !schnorr.verify(event.sig, hash, event.pubkey))
        throw Error("Invalid test signature");
      row.accepted++;
      return ["OK", event.id, true, "accepted by isolated test relay"];
    };
    const dispatch = () =>
      name === "signwell"
        ? request(origin + "/api/v1/signwell/send", {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
          })
        : call(name, payload);
    const response = await withReceiver(receive, () => withTestRelay(socket, dispatch));
    const result = await response.json();
    row.status = response.status;
    row.ok = response.ok && result.ok === true && row.accepted === 1 && row.steps === expected.length;
    if (!row.ok) row.outcome = result.ok ? "receipt missing" : "handler rejected";
  }
  if (Object.values(state.connectors).some((row) => !row.ok)) throw Error("Missing receipts");
  state.http["POST /api/v1/connectors/{id}"] = 200;
  state.http["POST /api/v1/signwell/send"] = 200;
  state.checks["All 45 dispatch previews use isolated credentials"] = true;
  state.checks["Each adapter completed its ordered requests with one final test receipt"] = true;
  state.checks["Private test relay verified the signed event and content hash"] = true;
}
