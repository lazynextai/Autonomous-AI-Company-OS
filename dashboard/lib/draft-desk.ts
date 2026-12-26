import type { Draft, Enquiry, Inbox } from "./studio";

const day = 86400000;
export const blankInbox = (): Inbox => ({
  keyword: "details",
  greeting: "Thanks for your question.",
  messages: [],
});

// No address or recipient field exists. A rule can only make an editable
// draft for a practice example. Never restore daily operation from a file.
export function sampleInbox(now: number): Inbox {
  const mail: Enquiry = {
    status: "New",
    received: now,
    channel: "Email",
    prompt: "How does this work?",
    reply: "",
  };
  return {
    ...blankInbox(),
    messages: [
      mail,
      { ...mail, prompt: "Details please", channel: "Comment" },
      { ...mail, prompt: "Is this right for my team?", channel: "Direct message" },
      { ...mail, prompt: "I’d like a refund." },
      { ...mail, prompt: "What should I do first?", status: "Already answered" },
      { ...mail, prompt: "Please stop sending updates." },
      { ...mail, prompt: "What does the offer include?", received: now - 15 * day },
    ],
  };
}

const words = (t: string): string[] =>
  t
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{Letter}\p{Number}]+/gu) || [];
export function responseRule(m: Enquiry, box: Inbox, now: number) {
  if (m.status !== "New") return "Skip · " + m.status.toLowerCase();
  if (!Number.isSafeInteger(now) || m.received > now) return "Check date";
  if (now - m.received >= 14 * day) return "Skip · at least 14 days old";
  const normalized = words(m.prompt).join(" ");
  if (
    /\b(unsubscribe|stop|opt out|remove me|don t|do not|spam|no more|optout|quit|never contact)\b/.test(
      normalized,
    )
  )
    return "Skip · contact preference";
  if (
    /\b(dispute|refund\w*|charge\w*|pay\w*|money|bill\w*|cost\w*|invoice\w*|price\w*|discount\w*|cancel\w*|credit|scam|fraud|hate|emergency|private|privacy|safety|security|password\w*|law\w*|legal|account\w*|delet\w*|bank|angry|assistance|sensitive|broken|problem|unhappy|complaint)\b/.test(
      normalized,
    )
  )
    return "Hold · owner decision";
  if (m.channel === "Comment" && !words(m.prompt).includes(box.keyword.toLowerCase()))
    return "Skip · keyword missing";
  if (
    m.channel !== "Comment" &&
    !/\b(how|more|details|right for|what|help|about|explain|tell|for me|interested|who)\b/.test(normalized)
  )
    return "Hold · unclear question";
  if (m.reply) return "Draft saved";
  return "Ready to draft";
}

export function runDesk(box: Inbox, d: Draft, now: number, only?: number) {
  const messages = box.messages.map((m, i) => {
    if ((only !== undefined && i !== only) || responseRule(m, box, now) !== "Ready to draft") return m;
    const first = /\b(who|for me|right for)\b/i.test(m.prompt)
      ? "This example is for " + d.audience + "."
      : d.detail;
    const reply =
      m.channel === "Comment"
        ? d.headline + "\n\n" + d.next
        : [box.greeting, first, d.next, d.brand].join("\n\n");
    return { ...m, reply };
  });
  return { ...box, messages };
}

export function replyFile(box: Inbox, now: number) {
  const replies = box.messages.flatMap((m, n) =>
    responseRule(m, box, now) === "Draft saved"
      ? ["Example " + (n + 1) + " · " + m.channel + "\n" + m.reply]
      : [],
  );
  if (!replies.length) throw Error("No drafts ready for review.");
  return ["PRIVATE PRACTICE · Check each draft. Nothing has been sent.", ...replies].join("\n\n");
}

export function week(d: Draft, email: string, post: string) {
  return [
    ["Monday", "Short post", post],
    ["Tuesday", "LinkedIn", d.headline + "\n\n" + d.detail + "\n\nWhat is the first question you would ask?"],
    [
      "Wednesday",
      "Video script",
      "Show the goal. " +
        d.headline +
        "\nDemonstrate one step. " +
        d.detail +
        "\nClose with a next step. " +
        d.next,
    ],
    ["Thursday", "Image caption", d.headline + "\n\nFor " + d.audience + " · " + d.brand],
    ["Friday", "Weekly newsletter", d.brand + " · This week\n\n" + email + "\n\nNext step\n" + d.next],
    [
      "Saturday",
      "Conversation starter",
      "What do you wish you had known earlier? A question for " + d.audience + ".",
    ],
    [
      "Sunday",
      "Owner review",
      "Check the replies you held. Compare visits, orders and cost by channel before changing the plan.",
    ],
  ];
}
