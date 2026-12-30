import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { FakeSocket } from "./fake-socket";

// No test may open a real socket: the live feed gets the fake one.
if (typeof window !== "undefined") {
  Object.defineProperty(globalThis, "WebSocket", { value: FakeSocket, writable: true, configurable: true });
}

beforeEach(() => FakeSocket.reset());

afterEach(() => {
  cleanup();
  if (typeof window !== "undefined") window.localStorage.clear();
});
