// Only Status and Changelog load the public commit feed. Their static content
// and status checks remain usable when the feed is unavailable.
(() => {
  const repository = "lazynextai/Autonomous-AI-Company-OS";
  const statusList = document.getElementById("history");
  const list = statusList || document.getElementById("live");
  if (!list) return;
  const limit = statusList ? 5 : 15;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function row(item) {
    const {sha, commit} = item || {};
    const author = commit?.author;
    if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha) ||
        typeof commit?.message !== "string" || typeof author?.date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T/.test(author.date) || !Number.isFinite(Date.parse(author.date))) return;
    const title = commit.message.split(/\r?\n/, 1)[0].trim();
    if (!title) return;
    const link = element("a", "commit-link", "View commit " + sha.slice(0, 7));
    link.href = "https://github.com/" + repository + "/commit/" + sha;
    const stamp = element("time", statusList ? "desc" : "date", author.date.slice(0, 10));
    stamp.dateTime = author.date;
    const block = element("div", statusList ? "svc" : "entry");
    if (statusList) {
      const info = element("div");
      info.append(element("div", "name", title), stamp);
      block.append(info, link);
    } else {
      const body = element("div", "body");
      const fix = /fix|bug|patch/i.test(title);
      const tag = element("span", fix ? "tag fix" : "tag new", fix ? "Fix" : "New");
      const meta = element("p");
      meta.append(link);
      if (typeof author.name === "string" && author.name.trim()) meta.append(" by " + author.name);
      body.append(tag, element("h2", "commit-title", title), meta);
      block.append(stamp, body);
    }
    return block;
  }

  fetch("https://api.github.com/repos/" + repository + "/commits?per_page=" + limit,
        {credentials: "omit", referrerPolicy: "no-referrer", redirect: "error"})
    .then(response => response.ok ? response.json() : [])
    .then(items => {
      if (!Array.isArray(items)) return;
      const nodes = items.slice(0, limit).map(row).filter(Boolean);
      if (!nodes.length) return;
      list.replaceChildren(...nodes);
      document.getElementById("history-note")?.remove();
    })
    .catch(() => { /* Keep the fallback text and static milestones. */ });
})();
