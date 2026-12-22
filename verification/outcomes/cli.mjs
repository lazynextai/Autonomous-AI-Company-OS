// A read-only local check. This never opens a website or controls a service.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { read, source } from "./readings.mjs";
import {
  makeExamples,
  inspect,
  allowed,
  requireExtension,
  nextDeadline,
  snapshot,
  compareSummary,
  checkBaseline,
} from "./pack.mjs";
import { variations } from "./examples.mjs";
import { handoverText } from "./summary.mjs";
const clock = () => Math.floor(Date.now() / 1000);
function output(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
const [command, first, second, third, ...extra] = process.argv.slice(2);
try {
  if (
    command === "examples" &&
    first &&
    !third &&
    !extra.length &&
    Object.hasOwn(variations, second || "problem")
  ) {
    const { plan, log } = makeExamples(second || "problem", clock());
    mkdirSync(first, { mode: 0o700 });
    output(join(first, "Plan.json"), plan);
    output(join(first, "Readings.json"), log);
    console.log("Invented plan and observations saved. No action was run.");
  } else if (
    first &&
    second &&
    ((["check", "handover"].includes(command) && !extra.length) ||
      (command === "guard" && third && extra.length <= 1))
  ) {
    const plan = read(first);
    const log = source(second)(plan, clock);
    const basis = command === "guard" ? await checkBaseline(plan, log, read(third), clock()) : null;
    const result = await snapshot(plan, log, clock());
    if (command !== "check") {
      const file = command === "guard" ? extra[0] : third;
      const text = handoverText(result, basis) + "\n";
      if (file) writeFileSync(file, text, { flag: "wx", mode: 0o600 });
      else process.stdout.write(text);
    } else if (third) output(third, result);
    else process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    if (result.tally.unknown + result.tally.stop) process.exitCode = 1;
  } else if (command === "verify" && first && second && third && !extra.length) {
    const plan = read(first);
    const state = await compareSummary(plan, source(second)(plan, clock), read(third), clock());
    console.log(
      "Saved summary · " + state + ". This comparison cannot establish source identity or grant approval.",
    );
    if (state !== "matches") process.exitCode = 1;
  } else if (command === "follow" && first && second && !extra.length) {
    // Opt-in foreground mode only. Freeze the original plan. Keep the last
    // accepted input in memory to detect replacement and truncation.
    const plan = read(first);
    const period = Number(third || 60);
    if (!Number.isSafeInteger(period) || period < 1 || period > 3600) throw Error();
    const collect = source(second);
    let history = [],
      last = "";
    function refresh() {
      const now = clock();
      if (!history.length)
        inspect(plan, { format: "ln-observations/1", scope: plan.scope, readings: [] }, now);
      if (plan.plans.some((p) => p.until <= now)) {
        process.stderr.write("Hold. The permission window ended. Monitoring stopped.\n");
        process.exitCode = 1;
        return;
      }
      allowed(plan, now);
      const log = collect(plan, clock);
      requireExtension(history, log);
      const report = inspect(plan, log, clock());
      const pattern = JSON.stringify(report.rows);
      if (pattern !== last) process.stdout.write(JSON.stringify(report) + "\n");
      history = log.readings;
      last = pattern;
      if (report.rows.some((r) => r.code === "closed")) {
        process.exitCode = 1;
        return;
      }
      const deadline = nextDeadline(plan, report, now);
      setTimeout(
        () => {
          try {
            refresh();
          } catch {
            fail();
          }
        },
        Math.max(100, Math.min(period * 1000, deadline * 1000 - Date.now())),
      );
    }
    refresh();
  } else {
    process.stderr.write(
      "Use examples FOLDER [MODE], check PLAN SOURCE [OUTPUT], handover PLAN SOURCE [OUTPUT], guard PLAN SOURCE ORIGINAL [OUTPUT], verify PLAN SOURCE REPORT or follow PLAN SOURCE [SECONDS].\n",
    );
    process.exitCode = 2;
  }
} catch {
  fail();
}
function fail() {
  // Never include paths, raw input, values or parser excerpts in errors.
  process.stderr.write(
    "Hold. The local check could not finish. Check file access, history, format and limits. Use a new output name.\n",
  );
  process.exitCode = 2;
}
