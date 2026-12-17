// Injected only into the qualification bundle. No transport falls through
// to global fetch, a socket or a real service if a receipt is missing.
import { AsyncLocalStorage } from "node:async_hooks";
const receiver = new AsyncLocalStorage();
export const withReceiver = (handle, run) => receiver.run(handle, run);
async function intercept(input, init) {
  const handle = receiver.getStore();
  if (!handle) throw new Error("No test receiver installed");
  return handle(new Request(input, init));
}
const relay = new AsyncLocalStorage();
export const withTestRelay = (handle, run) => relay.run(handle, run);
class BlockedSocket extends EventTarget {
  constructor(url) {
    super();
    if (url !== "wss://relay.example.invalid" || !relay.getStore())
      throw Error("External WebSocket disabled");
    queueMicrotask(() => this.dispatchEvent(new Event("open")));
  }
  send(frame) {
    const response = relay.getStore()(JSON.parse(frame));
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(response) }));
  }
  close() {}
}
export {
  intercept as fetch,
  intercept as "globalThis.fetch",
  BlockedSocket as WebSocket,
  BlockedSocket as "globalThis.WebSocket",
};
