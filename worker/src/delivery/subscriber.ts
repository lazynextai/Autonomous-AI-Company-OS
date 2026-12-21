// A small boundary between the approved request and the final test subscriber.
// Only the disposable example uses newsletter(). In an agency preview, supply
// the output of its existing mapping function. Never send it to a real list.
export type FinalSubscriber = { id: string; email: string; destination: string };
export type TestAttempt = { trace: string; release: string };
export type TestRecord = TestAttempt & { mappedEmail: string; id: string; destination: string };

export function recordForInbox(attempt: TestAttempt, subscriber: FinalSubscriber): TestRecord {
  return {
    trace: attempt.trace, release: attempt.release,
    id: subscriber.id, mappedEmail: subscriber.email, destination: subscriber.destination,
  };
}

export function newsletter(email: string, destination: string): FinalSubscriber {
  if (typeof email !== "string" || !/^[a-f0-9]{32}@lazynext\.invalid$/.test(email))
    throw new Error("An invented address is required.");
  return { id: "subscriber-" + email.slice(0, 32), email, destination };
}
