// Keep design handoffs tied to the styles that actually ship.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const file = name => new URL(name, import.meta.url);
const read = name => readFileSync(file(name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const styles = {
  website: read("../marketing/public/site.css"),
  workspace: read("../workspace/public/style.css"),
  dashboard: read("../dashboard/app/globals.css"),
};

function palette(css, selector, fallback = {}) {
  const block = css.match(selector)?.[1];
  if (!block) throw Error("No matching theme in release CSS");
  const values = Object.fromEntries(
    [...block.matchAll(/--([\w-]+)\s*:\s*(#[\da-f]{3,8})\b/gi)]
      .map(([, name, color]) => [name, { type: "color", value: color.toLowerCase() }])
  );
  if (!Object.keys(values).length) throw Error("Empty theme in release CSS");
  return { ...fallback, ...values };
}

export function currentThemes() {
  const root = /:root\s*\{([^}]+)}/;
  const website = palette(styles.website, root);
  const dashboard = palette(styles.dashboard, root);
  return {
    website: {
      light: website,
      dark: palette(styles.website, /prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]+)}/, website),
    },
    workspace: { light: palette(styles.workspace, root) },
    dashboard: {
      dark: dashboard,
      light: palette(styles.dashboard, /\[data-theme="light"\]\s*\{([^}]+)}/, dashboard),
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  writeFileSync(file("tokens.json"), JSON.stringify(currentThemes(), null, 2) + "\n");
