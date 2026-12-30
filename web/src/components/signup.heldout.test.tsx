// Held-out: the time zone field must default to the BROWSER's zone after hydrating the
// statically prerendered /signup page (built on a UTC machine), not the build machine's.
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignupForm } from "@/components/SignupForm";

vi.mock("next/navigation", async () => {
  const nav = await import("@/test/next-navigation");
  return { useRouter: () => nav.router };
});

function fakeZone(zone: string) {
  const real = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(((...args: ConstructorParameters<typeof real>) => {
    const fmt = new real(...args);
    const ro = fmt.resolvedOptions();
    fmt.resolvedOptions = () => ({ ...ro, timeZone: zone });
    return fmt;
  }) as unknown as typeof Intl.DateTimeFormat);
}

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("held-out: signup time zone after hydration", () => {
  it("uses the browser's zone, not the server's", async () => {
    fakeZone("UTC");
    const html = renderToString(<SignupForm />);
    vi.restoreAllMocks();
    fakeZone("America/Chicago");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: unknown[] = [];
    await act(async () => {
      hydrateRoot(container, <SignupForm />, { onRecoverableError: (e) => errors.push(e) });
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const tz = container.querySelector<HTMLInputElement>('input[name="tz"]')!;
    expect(tz.value).toBe("America/Chicago");
  });
});
