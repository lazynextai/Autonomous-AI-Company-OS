// Run the reviewed D1 files in order. The three campaign additions can
// already exist on a database that was upgraded by an earlier Worker.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const worker = fileURLToPath(new URL("../", import.meta.url));
const folder = join(worker, "../db/migrations");
const campaignColumns = new Map([
  ["013_campaign_consent.sql", "consent_basis"],
  ["014_campaign_brief.sql", "brief"],
  ["016_campaign_segment.sql", "segment"],
]);

export function applySchema(execute) {
  const files = readdirSync(folder).filter(name => name.endsWith(".sql")).sort();
  const skipped = [];
  let columns;
  for (const name of files) {
    const column = campaignColumns.get(name);
    if (column) {
      if (!columns) {
        const rows = execute("--command", "PRAGMA table_info(email_campaigns)");
        if (!Array.isArray(rows) || !rows.some(row => row.name === "id")) {
          throw Error("Could not read the campaign schema.");
        }
        columns = new Set(rows.map(row => row.name));
      }
      if (columns.has(column)) {
        skipped.push(name);
        continue;
      }
    }
    execute("--file", join(folder, name));
  }
  return { applied: files.length - skipped.length, alreadyPresent: skipped };
}

async function main(args) {
  const remote = args.length === 1 && args[0] === "--remote";
  if (!remote && !(args.length === 3 && args[0] === "--local" && args[1] === "--persist-to" && args[2])) {
    throw Error("Choose --local --persist-to DIRECTORY or --remote.");
  }
  // Wrangler's JSON mode skips its per-file prompt. Confirm the whole
  // remote operation once so a declined import is never counted as applied.
  if (remote && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await prompt.question(
        "Apply the schema to remote ai-company-db? Queries may be unavailable during import. [y/N] ",
      );
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.error("Cancelled before applying any files.");
        process.exitCode = 1;
        return;
      }
    } finally {
      prompt.close();
    }
  }
  const target = remote ? ["--remote"] : ["--local", "--persist-to", resolve(args[2])];
  const result = applySchema((flag, value) => {
    const command = [
      join(worker, "node_modules/wrangler/bin/wrangler.js"),
      "d1", "execute", "ai-company-db", ...target, flag, value,
    ];
    const output = execFileSync(process.execPath, [...command, "--json"], {
      cwd: worker, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8",
    });
    const reply = JSON.parse(output);
    if (!Array.isArray(reply) || !reply.length || reply.some(r => !r.success)) {
      throw Error("D1 did not confirm the schema step.");
    }
    return reply[0].results;
  });
  console.log(JSON.stringify(result));
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
