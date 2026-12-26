"use client";

import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, ExternalLink, FileDown, LockKeyhole, Play, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { ToolNav, ToolButton, Panel, quiet, tag, saveFile, link, field } from "@/components/OwnerTools";
import {
  actions,
  applyAction,
  expired,
  fmt,
  hasAccess,
  providerBalance,
  net,
  offers,
  options,
  reportCopy,
  runSuite,
  startCopy,
  stateText,
} from "@/lib/checkout-copy";
import type { Action, Copy, TestOffer } from "@/lib/checkout-copy";
import { checkTotal, sandboxAddress, testPlan } from "@/lib/test-checkout";
import { MUTATE_HEADERS } from "@/lib/api";

function DisplayCheck({ plan }: { plan: "Team" | "Scale" }) {
  const [currency, choose] = useState("USD");
  const [values, set] = useState(["", "0", "0", ""]);
  const result = checkTotal(values, plan, currency);
  const show = (n: number) => currency + " " + (n / 100).toFixed(2);
  return (
    <details className="border-t border-border pt-3 space-y-3">
      <summary className="font-semibold cursor-pointer min-h-11 py-2">Check the displayed total</summary>
      <p className={quiet}>
        Dodo may show a local price. Copy only the four amounts in the same currency. Use a decimal point
        without commas. Include only charges added to the price.
      </p>
      <label className="block text-sm">
        Currency on the test page
        <select
          className={field + " mt-1 sm:max-w-48"}
          value={currency}
          onChange={(e) => {
            choose(e.target.value);
            set(["", "0", "0", ""]);
          }}
        >
          {["USD", "INR", "EUR", "GBP"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        {["Original price", "Added fees and tax", "Discount", "Displayed total"].map((label, i) => (
          <label key={label}>
            {label}
            <input
              className={field + " mt-1"}
              value={values[i]}
              maxLength={11}
              autoComplete="off"
              inputMode="decimal"
              onChange={(e) => set(values.map((v, n) => (i === n ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      <p className="text-sm leading-relaxed font-medium" role="status">
        {!result
          ? "Enter all amounts to compare them."
          : (result.difference === 0
              ? "The amounts add up to " + show(result.expected) + ". "
              : "Check the total. Expected " +
                show(result.expected) +
                ". Difference " +
                show(Math.abs(result.difference)) +
                ". ") +
            (result.catalogue === null
              ? "The exchange rate and local price are unverified."
              : result.catalogue
                ? "The base matches the listed test price."
                : "The base differs from the listed test price.")}
      </p>
      <p className={quiet}>This checks the numbers you entered. It doesn’t confirm any payment.</p>
    </details>
  );
}

function Hosted({ plan }: { plan: TestOffer }) {
  const [status, setStatus] = useState("");
  const [address, setAddress] = useState("");
  const [confirm, check] = useState(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  if (!testPlan(plan))
    return (
      <p className={quiet}>
        The proposed review has no Dodo checkout. Choose Team or Scale before opening the company test site.
      </p>
    );

  async function open() {
    if (pending.current || !confirm || address) return;
    pending.current = true;
    setBusy(true);
    setStatus("Checking the test catalog and opening a private session…");
    try {
      const r = await fetch("/api/billing", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: MUTATE_HEADERS,
        body: JSON.stringify({ mode: "test", plan }),
      });
      const data = await r.json();
      if (!r.ok || data.mode !== "test" || !sandboxAddress(data.checkout_url)) throw Error();
      setAddress(data.checkout_url);
      setStatus("Test session created. Check the price and stop before entering any details.");
    } catch {
      setStatus(
        "We couldn’t confirm a Dodo test address. No payment submitted. Check the setup before starting again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
      check(false);
    }
  }
  return (
    <div className="space-y-4">
      <p className={quiet}>
        Optional. This opens the existing provider’s test page for {plan}. It sends the plan to Dodo. The
        local exercise and the provider do not exchange records.
      </p>
      <DisplayCheck plan={plan} />
      {!address && (
        <>
          <label className="flex gap-3 items-start text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              disabled={busy}
              checked={confirm}
              onChange={(e) => check(e.target.checked)}
            />
            I want to create a Dodo test session. I will leave all card and contact fields empty.
          </label>
          <ToolButton disabled={!confirm || busy} onClick={open}>
            Prepare test link
          </ToolButton>
        </>
      )}
      <p role="status" className="text-sm">
        {status}
      </p>
      {address && (
        <div className="flex gap-4 items-center flex-wrap">
          <a
            href={address}
            rel="noopener noreferrer"
            target="_blank"
            className={link + " inline-flex items-center gap-2"}
          >
            Open Dodo test checkout <ExternalLink size={16} aria-hidden />
          </a>
          <ToolButton
            onClick={() => {
              setAddress("");
              setStatus("Link cleared here. An open provider tab stays open.");
            }}
          >
            Clear link
          </ToolButton>
        </div>
      )}
    </div>
  );
}

function Ledger({ copy }: { copy: Copy }) {
  return (
    <Panel title="What the shop received" label="Order 1 · Example buyer">
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        {(["provider", "posted"] as const).map((k) => (
          <div key={k} className="rounded-xl p-3 bg-input border border-border">
            <h3 className="font-semibold mb-2">{k === "provider" ? "Provider events" : "Shop ledger"}</h3>
            {copy[k].length === 0 ? (
              <p className={quiet}>No entries</p>
            ) : (
              <ol
                className="max-h-56 overflow-auto space-y-2"
                tabIndex={0}
                aria-label={k === "provider" ? "Provider events" : "Shop ledger"}
              >
                {copy[k].map((e, i) => (
                  <li key={i}>
                    <span className="font-medium">
                      {e.kind === "charge" ? "+" : "−"}
                      {fmt(e.cents)}
                    </span>
                    <span className="text-muted block text-xs">
                      Order {e.order} · Period {e.cycle} · Event {e.id}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-between items-baseline gap-3">
        <span>Provider total · repeats counted once</span>
        <strong className="text-xl tabular-nums">{providerBalance(copy)}</strong>
      </div>
      <div className="flex justify-between items-baseline gap-3">
        <span>Test balance</span>
        <strong className="text-xl tabular-nums">{fmt(net(copy.posted))}</strong>
      </div>
      <p className={quiet}>
        {copy.attempts} attempts ·{" "}
        {hasAccess(copy) ? "Access granted in this copy only." : "Test access is off."}
      </p>
      <details>
        <summary className="py-2 cursor-pointer text-sm text-accentSoft font-semibold">
          History and receipt
        </summary>
        <ol className="list-decimal ml-6 mb-3 text-sm space-y-1">
          {copy.log.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ol>
        <ToolButton onClick={() => saveFile("Example-checkout.txt", reportCopy(copy))}>
          <FileDown size={16} aria-hidden />
          Save test receipt
        </ToolButton>
      </details>
    </Panel>
  );
}

export default function CheckoutTest() {
  const [plan, setPlan] = useState<TestOffer>("Team");
  const [copy, setCopy] = useState<Copy | null>(null);
  const [results, setResults] = useState<ReturnType<typeof runSuite>>([]);
  const [notice, tell] = useState("");
  const [mins, show] = useState(60);
  const buyer = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const active = copy?.start;
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("plan");
    if (testPlan(p)) setPlan(p);
  }, []);
  useEffect(() => {
    if (active === undefined) return;
    const tick = () => {
      const left = Math.ceil((active + 3600000 - Date.now()) / 60000);
      if (left < 1 || left > 60) {
        setCopy(null);
        tell("The copy expired. Its test order was cleared.");
      } else show(left);
    };
    tick();
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    buyer.current?.focus();
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active]);
  function act(action: Action, now: number) {
    if (!copy) return;
    if (expired(copy, now)) {
      setCopy(null);
      tell("The test copy expired.");
      return;
    }
    setCopy(applyAction(copy, action, now));
    buyer.current?.focus();
  }

  const offer = offers[plan];
  const passed = results.filter((row) => row.passed).length;
  return (
    <div className="max-w-6xl mx-auto text-fg pb-12">
      <ToolNav />
      <PageHeader
        title="Checkout tests"
        subtitle="Try both sides of a purchase without a card, a message or a real order."
      />
      <div className="space-y-5">
        <div className="rounded-2xl bg-accentBg border border-border p-4 sm:p-6 space-y-4">
          <div className="flex gap-2 items-center">
            <LockKeyhole size={16} aria-hidden className="text-accentSoft" />
            <span className={tag}>Private copy · Test only</span>
          </div>
          <p className="text-sm leading-6 max-w-2xl">
            Choose an example, then try buying it. The order exists in this tab for up to one hour. Leaving
            this page clears the copy. No customer data is copied.
          </p>
          <div role="group" aria-label="Example offer" className="grid gap-3 sm:grid-cols-3">
            {(Object.keys(offers) as TestOffer[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={plan === key}
                disabled={!!copy}
                onClick={() => {
                  setPlan(key);
                  setResults([]);
                  tell("");
                }}
                className={`text-left p-4 rounded-xl bg-card border-2 ${plan === key ? "border-accentSoft" : "border-transparent enabled:hover:border-muted"}`}
              >
                <span className="text-sm font-semibold flex items-center gap-2">
                  {key}
                  {key === plan && <Check size={16} className="text-accentSoft" aria-hidden />}
                </span>
                <span className="block text-xl tabular-nums font-semibold mt-2">
                  {fmt(offers[key].cents)}{" "}
                  <span className={quiet}>{offers[key].monthly ? "monthly" : "once"}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="flex gap-3 flex-wrap items-center">
            {!copy ? (
              <button
                ref={start}
                type="button"
                className="rounded-xl bg-[#075bd3] text-white font-semibold text-sm min-h-11 px-4 hover:bg-[#004bb3]"
                onClick={() => {
                  setCopy(startCopy(plan, Date.now()));
                  tell("");
                }}
              >
                Start a private copy
              </button>
            ) : (
              <ToolButton
                onClick={() => {
                  setCopy(null);
                  tell("The order was removed. Any downloaded copies stay on your device.");
                  requestAnimationFrame(() => start.current?.focus());
                }}
              >
                End and clear copy
              </ToolButton>
            )}
            <ToolButton
              onClick={() => {
                setResults(runSuite(plan));
                tell("Ran the local checks on separate orders.");
              }}
            >
              <Play size={15} aria-hidden />
              Run all {plan} checks
            </ToolButton>
            {copy && <span className="text-sm">{mins} min left</span>}
          </div>
          <p className="text-sm" role="status">
            {notice}
          </p>
        </div>
        {copy && (
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <Panel label={`Buyer view · ${plan} · ${fmt(offer.cents)}`} title="Try a purchase">
              <h3 ref={buyer} tabIndex={-1} className="font-semibold">
                {stateText[copy.stage]}
              </h3>
              <p role="status" className="bg-input border border-border rounded-xl p-4 text-sm leading-6">
                {copy.log.at(-1)}
              </p>
              <div className="flex flex-wrap gap-2">
                {options(copy).map((action, i) => (
                  <ToolButton
                    key={action}
                    primary={action === "paid" || action === "deliver"}
                    onClick={() => act(action, Date.now())}
                  >
                    {i === 0 && action === "retry" && <RefreshCw size={16} aria-hidden />}
                    {actions[action]}
                  </ToolButton>
                ))}
              </div>
              {!options(copy).length && <p className={quiet}>End this copy to start another order.</p>}
              <p className={quiet}>
                Buttons simulate payment events. A matching receipt unlocks the example. A late conflict can
                take access away. Test cancellation takes effect immediately.
              </p>
            </Panel>
            <Ledger copy={copy} />
          </div>
        )}
        {!!results.length && (
          <Panel title={`${passed} of ${results.length} checks matched`} label="Local exercise results">
            <p className={quiet}>
              Each case starts with an empty order. These results describe the copy only. Dodo did not process
              the test actions.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {results.map((r) => (
                <details key={r.label} className="p-3 rounded-xl bg-input border border-border min-w-0">
                  <summary className="text-sm font-medium cursor-pointer">
                    {r.passed ? (
                      <Check className="text-ok inline mr-2" aria-label="Passed" size={16} />
                    ) : (
                      <CircleAlert aria-label="Failed" className="text-warn inline mr-2" size={16} />
                    )}
                    {r.label}
                  </summary>
                  <pre className="mt-3 text-xs whitespace-pre-wrap break-words text-muted">{r.details}</pre>
                </details>
              ))}
            </div>
            <ToolButton
              onClick={() =>
                saveFile(
                  "Checkout-checks.txt",
                  results.map((r) => (r.passed ? "PASS " : "CHECK ") + r.label + "\n" + r.details).join("\n"),
                )
              }
            >
              Save all checks
            </ToolButton>
          </Panel>
        )}
        <Panel title="Check the Dodo test page" label="Separate provider test">
          <Hosted key={plan} plan={plan} />
        </Panel>
      </div>
    </div>
  );
}
