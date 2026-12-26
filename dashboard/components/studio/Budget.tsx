"use client";

import { useState } from "react";
import type { Edition, Spend } from "@/lib/studio";
import { campaign, briefing, cents, money } from "@/lib/studio";
import { field, Panel, quiet, saveFile, ToolButton } from "@/components/OwnerTools";

const count = (s: FormDataEntryValue | null) =>
  typeof s === "string" && /^(0|[1-9]\d{0,7})$/.test(s) ? Number(s) : -1;

export default function Budget({ value, onRows }: { value: Edition; onRows: (rows: Spend[]) => void }) {
  const [note, say] = useState("");
  const [pause, setPause] = useState(false);
  const { draft: d, rows } = value;
  const info = campaign(d, rows);
  const values = [
    [money(info.total), "Total used"],
    [money(info.remaining), "Still available"],
    [String(info.visits), "Visits"],
    [String(info.orders), "Orders"],
    [info.conversion, "Conversion"],
    [info.cost, "Per order"],
  ];
  return (
    <div className="grid xl:grid-cols-2 gap-5">
      <Panel title="Try an advertising plan" label="Local exercise · USD">
        <p className={quiet}>
          Search and social share {money(d.daily)} a day for {d.days} days. No ads will run. Change the limits
          in your brief.
        </p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (pause) return;
            const fields = new FormData(e.currentTarget);
            const row = {
              channel: fields.get("channel") as Spend["channel"],
              day: count(fields.get("day")),
              amount: cents(String(fields.get("cost"))),
              visits: count(fields.get("visits")),
              orders: count(fields.get("orders")),
            };
            try {
              const next = [...rows, row];
              campaign(d, next);
              onRows(next);
              say("Added to day " + row.day + ".");
            } catch (error) {
              say(error instanceof Error ? error.message : "Check these figures.");
            }
          }}
        >
          <fieldset disabled={pause} className="grid sm:grid-cols-2 gap-3 text-sm">
            <label>
              Channel
              <select className={field} name="channel">
                <option>Search</option>
                <option>Social</option>
              </select>
            </label>
            {[
              ["day", "Day", "1"],
              ["cost", "Spend in dollars", "9.50"],
              ["visits", "Visits", "120"],
              ["orders", "Orders", "4"],
            ].map(([name, label, initial]) => (
              <label key={name}>
                {label}
                <input
                  className={field}
                  required
                  name={name}
                  defaultValue={initial}
                  inputMode={name === "cost" ? "decimal" : "numeric"}
                  maxLength={10}
                />
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2 flex-wrap">
            <ToolButton type="submit" primary disabled={pause}>
              Add result
            </ToolButton>
            <ToolButton
              onClick={() => {
                setPause(!pause);
                say(pause ? "Ready for entries." : "Entries paused until you resume or reopen this view.");
              }}
            >
              {pause ? "Resume entries" : "Pause entries"}
            </ToolButton>
            <ToolButton
              disabled={!rows.length || pause}
              onClick={() => {
                onRows(rows.slice(0, -1));
                say("Last entry removed.");
              }}
            >
              Undo last entry
            </ToolButton>
          </div>
          <p role="status" className={quiet}>
            {note}
          </p>
        </form>
      </Panel>
      <Panel title="Where the money went" label="Example results">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {values.map(([val, label]) => (
            <div key={label} className="p-3 rounded-xl bg-input">
              <div className={quiet}>{label}</div>
              <strong className="tabular-nums text-lg">{val}</strong>
            </div>
          ))}
        </div>
        {(["Search", "Social"] as const).map((key) => {
          const result = campaign(
            d,
            rows.filter((r) => r.channel === key),
          );
          const width = info.total ? (result.total / info.total) * 100 : 0;
          return (
            <div key={key} className="space-y-1">
              <h3 className="text-sm font-semibold">
                {key} · {money(result.total)} · {result.orders} orders
              </h3>
              <div className="h-2 rounded-full bg-input overflow-hidden" aria-hidden>
                <div
                  className={"h-full " + (key === "Search" ? "bg-blue-500" : "bg-teal-500")}
                  style={{ width: width + "%" }}
                />
              </div>
              <p className={quiet}>Cost per order · {result.cost}</p>
            </div>
          );
        })}
        {!!rows.length && (
          <details>
            <summary className="min-h-11 py-2 cursor-pointer font-semibold text-sm">
              See {rows.length} {rows.length === 1 ? "entry" : "entries"}
            </summary>
            <ol className="list-decimal pl-6 space-y-2 text-sm">
              {rows.map((r, i) => (
                <li key={i}>
                  Day {r.day} · {r.channel} · {money(r.amount)} · {r.visits} visits · {r.orders} orders
                </li>
              ))}
            </ol>
          </details>
        )}
        <ToolButton
          onClick={() =>
            saveFile(
              "studio-budget.txt",
              briefing(value) +
                "\n\n" +
                rows
                  .map((r) =>
                    [r.day, r.channel, money(r.amount), r.visits + " visits", r.orders + " orders"].join(
                      " · ",
                    ),
                  )
                  .join("\n"),
            )
          }
        >
          Save cost report
        </ToolButton>
      </Panel>
    </div>
  );
}
