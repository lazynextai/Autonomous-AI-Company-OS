import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL("../public/" + name, import.meta.url), "utf8");

// All the code and styles that run the desk must travel with its page. Otherwise
// a cached checker and a newer exercise can disagree on the available exports.
// This list is closed and in dependency order. No filesystem discovery or plugins.
const sources = ["outcome-engine", "outcome-examples", "outcome-input", "goals", "rehearsal", "practice"];

export function practiceAssets() {
  const known = new Map();
  const script = sources.map(name => {
    const file = name + ".js";
    const js = read(file).replace(
      /^import \{([\w,\s]+)\} from "\.\/([\w-]+\.js)";$/gm,
      (_, names, source) => {
        const list = names.split(",").map(s => s.trim()).filter(Boolean);
        if (!list.length || list.some(key => !known.get(source)?.has(key))) {
          throw new Error("Unresolved practice import in " + file);
        }
        return "";
      },
    );
    const members = new Set();
    known.set(file, members);
    const body = js.replace(/^export (const|function) (\w+)/gm, (_, type, key) => {
      members.add(key);
      return type + " " + key;
    });
    if (/<\/script|^\s*(import|export)\b|\bimport\s*\(|\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB)\b|document\.cookie/im.test(body)) {
      throw new Error("Unexpected practice dependency in " + file);
    }
    return "// " + file + "\n" + body;
  }).join("\n");
  const css = ["site.css", "practice.css"].map(read).join("\n");
  if (/<\/style|@import|url\s*\(/i.test(css)) throw new Error("Unexpected style dependency");
  return `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'">
<style>
${css}</style>
<script type="module">
${script}</script>`;
}
