import { createHash } from "node:crypto";
import { check, Stop, company, folder, chunks, bounded, decode } from "./safety.mjs";

const api = "https://www.googleapis.com/drive/v3/";
const startUpload = "https://www.googleapis.com/upload/drive/v3/files";
const fileFields =
  "id,name,createdTime,mimeType,owners(emailAddress,permissionId),ownedByMe,shared,trashed,driveId,parents,sha256Checksum,size,appProperties";
const onlyScope = "https://www.googleapis.com/auth/drive.file";
const id = (v) => {
  check(/^[a-zA-Z0-9_-]{10,120}$/.test(v ?? ""), "drive_id");
  return v;
};
const piece = 4 * 1024 * 1024;
const textHeader = "age-encryption.org/v1\n";
function record(value) {
  check(value && typeof value === "object" && !Array.isArray(value), "drive_response");
  return value;
}
async function responseJSON(res, tag) {
  check(res.ok && res.body, tag);
  return record(JSON.parse(decode(await bounded(res.body, 262144))));
}
function resumable(location) {
  const u = new URL(location);
  check(
    u.origin === "https://www.googleapis.com" &&
      u.pathname === "/upload/drive/v3/files" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      u.searchParams.has("upload_id"),
    "session_origin",
  );
  return u.toString();
}
export async function* blocks(stream, total) {
  let n = 0,
    filled = 0,
    buf = new Uint8Array(Math.min(piece, total));
  for await (const part of chunks(stream)) {
    let p = 0;
    while (p < part.length) {
      check(n + filled < total, "encrypted_size");
      const use = Math.min(buf.length - filled, part.length - p);
      buf.set(part.subarray(p, p + use), filled);
      filled += use;
      p += use;
      if (filled === buf.length && n + filled < total) {
        yield buf;
        n += filled;
        filled = 0;
        buf = new Uint8Array(Math.min(piece, total - n));
      }
    }
  }
  check(filled > 0 && filled === buf.length && n + filled === total, "encrypted_size");
  yield buf;
}

export class Destination {
  #token;
  #fetch;
  #folder;
  #owner;
  constructor(folderId, transport = fetch) {
    this.#folder = id(folderId);
    // Workers' native fetch rejects a Destination instance as its receiver.
    // Call the supplied transport as a function, never as an object method.
    this.#fetch = (url, init) => transport(url, init);
  }
  async connect(auth) {
    check(
      /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(auth.client_id) &&
        auth.client_secret &&
        auth.refresh_token &&
        auth.scope === onlyScope,
      "drive_configuration",
    );
    const form = new URLSearchParams({
      client_id: auth.client_id,
      client_secret: auth.client_secret,
      refresh_token: auth.refresh_token,
      grant_type: "refresh_token",
    });
    const token = await responseJSON(
      await this.#fetch("https://oauth2.googleapis.com/token", {
        body: form,
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(30000),
      }),
      "drive_authorization",
    );
    check(
      token.token_type === "Bearer" &&
        typeof token.access_token === "string" &&
        token.access_token.length > 12 &&
        token.scope === onlyScope &&
        token.refresh_token_expires_in == null &&
        token.expires_in > 120,
      "drive_scope",
    );
    this.#token = token.access_token;
    const about = await this.json("about", {
      fields: "user(emailAddress,permissionId),storageQuota(limit,usage)",
    });
    check(about.user?.emailAddress === company && about.user.permissionId, "wrong_company");
    this.#owner = about.user.permissionId;
    await this.lockedFolder();
    const quota = about.storageQuota;
    if (quota?.limit != null) {
      this.left = Number(quota.limit) - Number(quota.usage);
      check(Number.isFinite(this.left) && this.left >= 0, "drive_space");
    }
    return this;
  }
  async request(url, init = {}) {
    check(this.#token && new URL(url).origin === "https://www.googleapis.com", "google_origin");
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + this.#token);
    return this.#fetch(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(100000) });
  }
  async json(path, params, init = {}) {
    return responseJSON(
      await this.request(api + path + "?" + new URLSearchParams(params), init),
      "drive_metadata",
    );
  }
  async privateItem(fileId, isFolder = false) {
    const ref = "files/" + id(fileId);
    const f = await this.json(ref, { fields: fileFields });
    const owner = (p) => p?.emailAddress === company && p.permissionId === this.#owner;
    check(
      f.id === fileId &&
        f.ownedByMe === true &&
        f.trashed === false &&
        f.shared === false &&
        !f.driveId &&
        f.owners?.length === 1 &&
        owner(f.owners[0]),
      "drive_access",
    );
    if (isFolder) {
      check(
        f.mimeType === "application/vnd.google-apps.folder" &&
          f.name === folder &&
          f.id === this.#folder &&
          f.parents?.length === 1 &&
          f.appProperties?.use === "lazynext-private-history-v1",
        "drive_folder",
      );
    } else {
      check(
        f.mimeType === "application/octet-stream" && f.parents?.length === 1 && f.parents[0] === this.#folder,
        "wrong_destination",
      );
    }
    const list = await this.json(ref + "/permissions", {
      fields: "nextPageToken,permissions(id,type,role,emailAddress,deleted,pendingOwner)",
      pageSize: "100",
    });
    const p = list.permissions?.[0];
    check(
      !list.nextPageToken &&
        list.permissions?.length === 1 &&
        p.type === "user" &&
        p.role === "owner" &&
        !p.deleted &&
        !p.pendingOwner &&
        p.emailAddress === company &&
        p.id === this.#owner,
      "drive_sharing",
    );
    return f;
  }
  async lockedFolder() {
    return this.privateItem(this.#folder, true);
  }
  async previous(batch) {
    check(/^[a-z0-9-]{1,75}$/.test(batch), "drive_batch");
    const result = await this.json("files", {
      q:
        "'" +
        this.#folder +
        "' in parents and trashed = false and appProperties has { key='lazynextBatch' and value='" +
        batch +
        "' }",
      spaces: "drive",
      pageSize: "2",
      fields: "nextPageToken,incompleteSearch,files(id)",
    });
    check(
      !result.incompleteSearch &&
        !result.nextPageToken &&
        Array.isArray(result.files) &&
        result.files.length <= 1,
      "duplicate_backup",
    );
    if (!result.files.length) return null;
    return this.readBack(result.files[0].id, batch);
  }
  async readBack(fileId, batch, expected = null) {
    const f = await this.privateItem(fileId);
    check(
      f.appProperties?.lazynextBatch === batch &&
        f.appProperties?.format === "tar-age-v1" &&
        (f.appProperties?.complete === "yes" || f.appProperties?.complete === "no") &&
        f.name.startsWith("Lazynext history ") &&
        f.name.endsWith(
          " " + batch + (f.appProperties.complete === "yes" ? "" : " incomplete") + ".tar.age",
        ) &&
        /^[a-f0-9]{64}$/.test(f.sha256Checksum) &&
        Number.isSafeInteger(+f.size) &&
        +f.size > 1024 &&
        +f.size < 3 * 2 ** 30,
      "invalid_copy",
    );
    if (expected) check(f.sha256Checksum === expected.sha256 && +f.size === expected.bytes, "drive_checksum");
    const res = await this.request(api + "files/" + id(fileId) + "?alt=media");
    check(res.status === 200 && res.body, "drive_download");
    let count = 0;
    const digest = createHash("sha256");
    for await (const part of blocks(res.body, +f.size)) {
      if (!count) check(decode(part.subarray(0, textHeader.length)) === textHeader, "wrong_format");
      digest.update(part);
      count += part.length;
    }
    check(count === +f.size && digest.digest("hex") === f.sha256Checksum, "readback_failed");
    const after = await this.privateItem(fileId);
    check(
      after.sha256Checksum === f.sha256Checksum &&
        after.size === f.size &&
        after.name === f.name &&
        after.appProperties?.lazynextBatch === batch &&
        after.appProperties?.complete === f.appProperties.complete,
      "copy_changed",
    );
    await this.lockedFolder();
    return {
      id: fileId,
      bytes: count,
      sha256: f.sha256Checksum,
      complete: f.appProperties.complete === "yes",
    };
  }
  async save({ stream, size, complete }, batch, date) {
    check(/^[a-z0-9-]{1,75}$/.test(batch) && /^\d{4}-\d\d-\d\d$/.test(date), "batch_input");
    check(
      Number.isSafeInteger(size) && size > 1024 && (this.left === undefined || size + piece < this.left),
      "drive_space",
    );
    await this.lockedFolder();
    const meta = {
      name: "Lazynext history " + date + " " + batch + (complete ? "" : " incomplete") + ".tar.age",
      mimeType: "application/octet-stream",
      parents: [this.#folder],
      appProperties: { lazynextBatch: batch, format: "tar-age-v1", complete: complete ? "yes" : "no" },
    };
    const initial = await this.request(
      startUpload + "?uploadType=resumable&ignoreDefaultVisibility=true&fields=id",
      {
        method: "POST",
        body: JSON.stringify(meta),
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": meta.mimeType,
          "X-Upload-Content-Length": String(size),
        },
      },
    );
    check(initial.status === 200 && initial.headers.get("Location"), "drive_upload_start");
    const url = resumable(initial.headers.get("Location"));
    await initial.body?.cancel();
    let offset = 0,
      done;
    const digest = createHash("sha256");
    for await (const part of blocks(stream, size)) {
      if (!offset) check(decode(part.subarray(0, textHeader.length)) === textHeader, "unencrypted_data");
      const end = offset + part.length;
      if (end === size) await this.lockedFolder();
      const result = await this.request(url, {
        method: "PUT",
        body: part,
        headers: {
          "Content-Type": meta.mimeType,
          "Content-Range": "bytes " + offset + "-" + (end - 1) + "/" + size,
        },
      });
      if (end !== size) {
        check(
          result.status === 308 && result.headers.get("Range") === "bytes=0-" + (end - 1),
          "chunk_not_saved",
        );
        await result.body?.cancel();
      } else {
        done = await responseJSON(result, "drive_upload_end");
      }
      digest.update(part);
      offset = end;
    }
    check(done && done.id && offset === size, "short_write");
    return this.readBack(done.id, batch, { bytes: size, sha256: digest.digest("hex") });
  }
}
