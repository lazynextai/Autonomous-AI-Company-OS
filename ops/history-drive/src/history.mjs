import { assetPath, check, clean, cutoff, idPattern, instant, sha, unique, uuidPattern } from "./safety.mjs";
import { project, snapshot } from "./snapshots.mjs";
import { chatSource, format, library, mediaSource } from "./media.mjs";

const approvedOwner = (address) => /^[^@\s]+@lazynext\.com$/i.test(address ?? "");
const companyName = (v) => /^lazynext(?:\b|[ ._-])/i.test((v ?? "").trim());
const live = (r) => r.deleteat === "0";
const allowed = (id) => {
  check(idPattern.test(id ?? ""), "invalid_identity");
  return id;
};

export class Bundle {
  constructor(now, origin) {
    this.now = now;
    this.origin = origin;
    this.entries = [];
    this.files = new Map();
    this.chatFiles = new Map();
    this.campaignPaths = new Set();
    this.postPaths = new Set();
    this.asOf = {};
    this.missing = new Set();
    this.ids = new Set();
    this.textBytes = 0;
  }
  add(source, kind, id, stamp, status, title, body, channel = "") {
    const uid = source + "/" + allowed(String(id));
    check(!this.ids.has(uid) && this.ids.size < 50_000, "duplicate_item");
    this.ids.add(uid);
    const item = {
      id: uid,
      kind,
      status,
      date: new Date(stamp).toISOString(),
      title: clean(title),
      channel: clean(channel),
      text: "",
      attachments: [],
    };
    const media = new Set();
    item.text = clean(body, kind === "message" ? null : (url) => media.add(url));
    for (const url of media) this.link(item, url, false);
    this.textBytes += item.title.length + item.text.length + item.channel.length;
    check(this.textBytes < 8_000_000, "text_limit");
    this.entries.push(item);
    return item;
  }
  file(item, target) {
    if (!target) return;
    const key = target.key;
    if (!this.files.has(key)) {
      check(this.files.size < 3500, "file_limit");
      this.files.set(key, { ...target, number: this.files.size + 1 });
    }
    const num = this.files.get(key).number;
    if (item && !item.attachments.includes(num)) item.attachments.push(num);
  }
  link(item, href, required = true) {
    if (!href) return;
    const x = mediaSource(href, this.origin);
    // A pasted URL is not proof of ownership. A catalogue record establishes
    // the source for service uploads. Platform objects use their fixed UUID path.
    if (x?.type === "campaign" && !this.campaignPaths.has(x.path)) {
      this.missing.add("unconfirmed_campaign_file");
    } else if (
      x?.type === "bucket" &&
      !/^media\/[0-9a-f-]{36}$/.test(x.path) &&
      !this.postPaths.has(x.path)
    ) {
      this.missing.add("unconfirmed_post_file");
    } else if (x) this.file(item, x);
    else if (required || /^https:\/\/(?:[^/]+\.)?lazynext\.com\/(?:uploads?|media)\//i.test(href)) {
      this.missing.add("unsupported_media");
    }
  }
  get counts() {
    const n = (k) => this.entries.filter((x) => x.kind === k).length;
    return { posts: n("post"), campaigns: n("campaign"), messages: n("message"), media: this.files.size };
  }
}

// Read only the fields needed to establish a company and a stable ownership chain.
// Message bodies are read in a second pass after those checks succeed.
export function posting(bundle, text) {
  const meta = project(text, "postiz", {
    organization: "id name deletedat",
    user: "id email deletedat activated",
    userorganization: "userid organizationid disabled role",
    post: "id organizationid integrationid state deletedat createdat updatedat publishdate",
    integration: "id organizationid provideridentifier",
    media: "id organizationid deletedat createdat path",
  });
  const owners = new Set(
    meta.user.filter((u) => !u.deletedat && u.activated === "t" && approvedOwner(u.email)).map((u) => u.id),
  );
  const memberships = new Set(
    meta.userorganization
      .filter((m) => m.disabled === "f" && /^(owner|superadmin)$/i.test(m.role) && owners.has(m.userid))
      .map((m) => m.organizationid),
  );
  const orgs = new Set(
    meta.organization
      .filter((o) => !o.deletedat && companyName(o.name) && memberships.has(o.id))
      .map((o) => o.id),
  );
  const integrations = unique(meta.integration);
  const posts = unique(meta.post);
  const files = unique(meta.media);
  if (!orgs.size && !posts.size && !files.size && !meta.organization.length) return;
  check(orgs.size === 1, "posting_owner");
  const wanted = new Map();
  for (const [id, p] of posts) {
    const state = (p.state ?? "").toLowerCase();
    if (
      p.deletedat ||
      !orgs.has(p.organizationid) ||
      !["draft", "queue", "queued", "published", "scheduled", "pending"].includes(state)
    )
      continue;
    const stamp = instant(p.createdat),
      modified = instant(p.updatedat ?? p.createdat);
    if (state === "published" && Math.max(modified, stamp, instant(p.publishdate ?? p.createdat)) < cutoff)
      continue;
    const integration = integrations.get(p.integrationid);
    check(!p.integrationid || integration?.organizationid === p.organizationid, "posting_channel");
    wanted.set(id, {
      stamp,
      state: state === "published" ? "published" : "draft",
      channel: integration?.provideridentifier ?? "Postiz",
    });
  }
  const ready = new Set(
    [...files].filter(([, m]) => !m.deletedat && orgs.has(m.organizationid)).map(([id]) => id),
  );
  const content = project(text, "postiz", { post: "id content title image" }, (_, get) =>
    wanted.has(get("id")),
  );
  // Some Postiz uploads are attached to a post before they get a library
  // entry. Exclude any path known to belong to a deleted item or another
  // organization, even when the post attachment omits its library ID.
  const blocked = new Set();
  for (const [id, file] of files) {
    if (ready.has(id) || typeof file.path !== "string") continue;
    try {
      const url = new URL(file.path);
      if (url.hostname === bundle.origin) blocked.add(decodeURIComponent(url.pathname.slice(1)));
    } catch {
      // A malformed path cannot qualify as an attachment.
    }
  }
  const assets = new Map([...files].filter(([id]) => ready.has(id)));
  for (const a of assets.values()) {
    const target = mediaSource(a.path, bundle.origin);
    if (target?.type === "bucket" && !blocked.has(target.path)) bundle.postPaths.add(target.path);
  }
  for (const { id, content: textBody, title, image } of content.post) {
    const p = wanted.get(id);
    const row = bundle.add("postiz", "post", id, p.stamp, p.state, title, textBody, p.channel);
    if (!image) continue;
    const refs = JSON.parse(image) ?? [];
    check(Array.isArray(refs) && refs.length <= 200, "post_media");
    for (const ref of refs) {
      const info = typeof ref === "string" ? { path: ref } : ref;
      check(info && typeof info === "object", "media_ref");
      if (info.id && files.has(info.id) && !ready.has(info.id)) continue;
      const url = assets.get(info.id)?.path || info.path || info.url;
      if (!url) {
        bundle.missing.add("post_attachment");
        continue;
      }
      const target = mediaSource(url, bundle.origin);
      if (target?.type === "bucket" && blocked.has(target.path)) continue;
      if (
        meta.organization.length === 1 &&
        target?.type === "bucket" &&
        /^[a-zA-Z0-9_-]{10}\.[a-zA-Z0-9]{2,6}$/.test(target.path) &&
        url === "https://" + bundle.origin + "/" + target.path
      ) {
        // Only a structured attachment on an eligible post can establish
        // this reference. Pasted HTML and arbitrary folder names cannot.
        bundle.file(row, target);
      } else bundle.link(row, url);
    }
  }
  for (const a of assets.values()) {
    if (instant(files.get(a.id).createdat) >= cutoff) bundle.link(null, a.path);
  }
}

export function mailing(bundle, text, pin) {
  const meta = project(text, "listmonk", {
    users: "username type status",
    campaigns: "id uuid status created_at updated_at",
    media: "id filename created_at",
    campaign_media: "campaign_id media_id filename",
  });
  const admins = meta.users.filter(
    (u) => u.type === "user" && u.status === "enabled" && sha(u.username) === pin,
  );
  check(admins.length === 1, "mailing_owner");
  const candidates = unique(
    meta.campaigns.filter(
      (c) =>
        ["draft", "scheduled", "paused", "running", "finished"].includes(c.status) &&
        (c.status !== "finished" || instant(c.updated_at ?? c.created_at) >= cutoff),
    ),
  );
  const media = unique(meta.media);
  const urlFor = (file) =>
    "https://listmonk.lazynext.com/uploads/" + encodeURIComponent(assetPath(file.filename));
  for (const file of media.values()) {
    if (!file.filename || !format(file.filename, "")) continue;
    const url = urlFor(file);
    const target = mediaSource(url, bundle.origin);
    if (target?.type === "campaign") bundle.campaignPaths.add(target.path);
    if (instant(file.created_at) >= cutoff) bundle.link(null, url);
  }
  const { campaigns } = project(text, "listmonk", { campaigns: "id name subject body" }, (_, get) =>
    candidates.has(get("id")),
  );
  for (const c of campaigns) {
    const base = candidates.get(c.id);
    check(uuidPattern.test(base.uuid), "campaign_id");
    const item = bundle.add(
      "listmonk",
      "campaign",
      base.uuid,
      instant(base.created_at),
      base.status === "finished" ? "finished" : "draft",
      c.subject || c.name,
      c.body,
    );
    for (const link of meta.campaign_media.filter((m) => m.campaign_id === c.id)) {
      const file = media.get(link.media_id);
      if (!file) {
        bundle.missing.add("campaign_attachment");
        continue;
      }
      if (file.filename && format(file.filename, "")) bundle.link(item, urlFor(file));
    }
  }
}

function messageFiles(encoded) {
  if (encoded == null || encoded === "" || encoded === "null" || encoded === "{}") return new Set();
  const ids = /^\{[A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*\}$/.test(encoded)
    ? encoded.slice(1, -1).split(",")
    : JSON.parse(encoded);
  check(
    Array.isArray(ids) && ids.length <= 500 && ids.every((v) => typeof v === "string" && idPattern.test(v)),
    "chat_file_list",
  );
  return new Set(ids);
}

export function chat(bundle, text, pin) {
  const data = project(text, "mattermost", {
    teams: "id name deleteat",
    channels: "id teamid type deleteat shared name",
    users: "id deleteat remoteid",
    teammembers: "teamid userid deleteat",
    channelmembers: "channelid userid",
    posts: "id channelid userid deleteat type rootid remoteid createat updateat",
    fileinfo: "id postid deleteat channelid remoteid archived mimetype size",
  });
  const team = data.teams.filter((t) => live(t) && t.name === "lazynext" && sha(t.id) === pin);
  check(team.length === 1, "chat_owner");
  const local = new Set(data.users.filter((u) => live(u) && !u.remoteid).map((u) => u.id));
  const teamUsers = new Set(
    data.teammembers
      .filter((t) => live(t) && t.teamid === team[0].id && local.has(t.userid))
      .map((t) => t.userid),
  );
  const channels = unique(
    data.channels.filter(
      (c) => live(c) && c.type === "O" && [null, "f", ""].includes(c.shared) && c.teamid === team[0].id,
    ),
  );
  const membership = new Set(
    data.channelmembers
      .filter((m) => channels.has(m.channelid) && teamUsers.has(m.userid))
      .map((m) => allowed(m.channelid) + "/" + allowed(m.userid)),
  );
  const permitted = unique(
    data.posts.filter(
      (p) =>
        live(p) &&
        !p.remoteid &&
        !p.type &&
        channels.has(p.channelid) &&
        membership.has(p.channelid + "/" + p.userid),
    ),
  );
  const eligible = new Map(
    [...permitted].filter(([, p]) => {
      if (p.rootid && permitted.get(p.rootid)?.channelid !== p.channelid) return false;
      return Math.max(instant(p.createat, true), instant(p.updateat || p.createat, true)) >= cutoff;
    }),
  );
  const fileMeta = unique(data.fileinfo);
  const { posts } = project(text, "mattermost", { posts: "id message fileids" }, (_, get) =>
    eligible.has(get("id")),
  );
  const rows = new Map();
  const approvedFiles = new Map();
  for (const p of posts) {
    const record = eligible.get(p.id);
    const item = bundle.add(
      "mattermost",
      "message",
      p.id,
      instant(record.createat, true),
      "saved",
      "",
      p.message,
      channels.get(record.channelid).name,
    );
    // A typed URL in a chat is never a command to fetch another file.
    rows.set(p.id, item);
    if (record.rootid && eligible.has(record.rootid)) item.thread = "mattermost/" + allowed(record.rootid);
    for (const fid of messageFiles(p.fileids)) {
      const f = fileMeta.get(fid);
      if (!f || f.postid !== p.id || (f.channelid && f.channelid !== record.channelid)) {
        bundle.missing.add("chat_attachment_reference");
        continue;
      }
      if (!live(f) || f.remoteid || f.archived === "t") continue;
      if (/^(image|video)\//i.test(f.mimetype ?? "")) approvedFiles.set(fid, f);
    }
  }
  if (!approvedFiles.size) return;
  const { fileinfo } = project(text, "mattermost", { fileinfo: "id path" }, (_, get) =>
    approvedFiles.has(get("id")),
  );
  for (const f of fileinfo) {
    const info = approvedFiles.get(f.id);
    const item = rows.get(info.postid);
    check(item, "chat_reference");
    const target = chatSource(f.path, info);
    check(!bundle.chatFiles.has(target.path), "ambiguous_attachment");
    bundle.file(item, target);
    bundle.chatFiles.set(target.path, target);
  }
}

async function platform(env, bundle) {
  const postQuery = `SELECT id, connector, status, created_at,
    json_extract(payload,'$.text') AS content,
    json_extract(payload,'$.body') AS body,
    json_extract(payload,'$.image_url') AS image,
    json_extract(payload,'$.title') AS title
    FROM social_posts WHERE id>? AND status IN ('posted','queued','posting','draft')
    AND (created_at>=? OR posted_at>=? OR status!='posted')
    AND connector IN ('x','linkedin','meta','facebook','instagram','threads','bluesky','mastodon',
      'reddit','pinterest','vk','youtube','tiktok','gmb','snapchat','devto','hashnode','medium',
      'wordpress','tumblr','ghost','beehiiv','lemmy','listmonk','nostr','ayrshare','postiz','buffer','letmepost')
    AND json_extract(payload,'$.to') IS NULL
    AND json_extract(payload,'$.recipient') IS NULL
    AND json_extract(payload,'$.recipients') IS NULL
    AND json_extract(payload,'$.deleted_at') IS NULL
    AND coalesce(json_extract(payload,'$.private'),0)=0
    AND lower(trim(coalesce(json_extract(payload,'$.visibility'),'public'))) IN ('public','everyone','anyone','public_to_everyone')
    ORDER BY id LIMIT 100`;
  const mailQuery = `SELECT id, subject, name, html, status, created_at
    FROM email_campaigns WHERE id>? AND status IN ('sent','scheduled','sending','draft','paused')
    AND (created_at>=? OR updated_at>=? OR sent_at>=? OR status!='sent') ORDER BY id LIMIT 100`;
  for (const type of ["post", "campaign"]) {
    const post = type === "post";
    const start = new Date(cutoff).toISOString();
    const statement = env.DB.prepare(post ? postQuery : mailQuery);
    let last = 0;
    for (;;) {
      const response = await (
        post ? statement.bind(last, cutoff, cutoff) : statement.bind(last, start, start, start)
      ).all();
      check(
        response.success && Array.isArray(response.results) && !response.meta?.rows_written,
        "company_read",
      );
      for (const row of response.results) {
        check(Number.isSafeInteger(row.id) && row.id > last, "company_order");
        last = row.id;
        const title = post ? row.title : row.subject || row.name;
        const body = post ? row.content || row.body : row.html;
        const state =
          post && row.status === "posted"
            ? "published"
            : !post && row.status === "sent"
              ? "finished"
              : "draft";
        const record = bundle.add(
          "lazynext-" + type,
          type,
          last,
          instant(row.created_at, post),
          state,
          title,
          body,
          post ? row.connector : "",
        );
        if (post) bundle.link(record, row.image);
      }
      if (response.results.length < 100) break;
    }
  }
}

export async function collect(env, now) {
  check(/^pub-[a-f0-9]{32}\.r2\.dev$/.test(env.MEDIA_ORIGIN), "media_owner");
  const history = new Bundle(now, env.MEDIA_ORIGIN);
  for (const [name, read, pin] of [
    ["postiz", posting, null],
    ["listmonk", mailing, env.MAIL_OWNER],
    ["mattermost", chat, env.CHAT_TEAM],
  ]) {
    const source = await snapshot(env.MEDIA, name, now);
    history.asOf[name] = source.date;
    read(history, source.text, pin);
  }
  await platform(env, history);
  await library(env.MEDIA, history);
  return history;
}
