/**
 * A fake WebSocket for tests: no network. Every instance is recorded in FakeSocket.instances;
 * drive it with open(), serverSend(), and serverClose().
 */
export class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeSocket[] = [];

  static reset() {
    FakeSocket.instances = [];
  }

  static last(): FakeSocket {
    const ws = FakeSocket.instances[FakeSocket.instances.length - 1];
    if (!ws) throw new Error("no FakeSocket was created");
    return ws;
  }

  readonly url: string;
  readyState = FakeSocket.CONNECTING;
  sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  /** Messages the client sent, parsed. */
  get messages(): unknown[] {
    return this.sent.map((s) => JSON.parse(s));
  }

  send(data: string) {
    if (this.readyState !== FakeSocket.OPEN) throw new Error("send on a socket that isn't open");
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    this.readyState = FakeSocket.CLOSED;
  }

  // ---- server side ----

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  serverSend(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) }));
  }

  /** The server (or network) closes the socket. */
  serverClose(code = 1006, reason = "") {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }

  error() {
    this.onerror?.(new Event("error"));
  }
}
