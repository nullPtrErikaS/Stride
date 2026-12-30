import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "@/app/page";
import { getToken, setToken } from "@/lib/auth";
import { deferred, json, makeUser, mockApi } from "@/test/api-mock";
import { location, router } from "@/test/next-navigation";
import { AppShell, useSession } from "./AppShell";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

beforeEach(() => {
  router.replace.mockReset();
  location.pathname = "/feed";
});

function Hello() {
  const { user, setUser, refreshUser } = useSession();
  return (
    <div>
      <p>Hello {user.display_name}</p>
      <button onClick={() => setUser((u) => ({ ...u, display_name: "Changed" }))}>change</button>
      <button onClick={() => void refreshUser()}>refresh</button>
    </div>
  );
}

const shell = () =>
  render(
    <AppShell>
      <Hello />
    </AppShell>,
  );

describe("AppShell", () => {
  it("redirects to /login without a token, remembering the page", async () => {
    location.pathname = "/friends";
    const api = mockApi();
    shell();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=%2Ffriends"));
    expect(api.fetchMock).not.toHaveBeenCalled();
  });

  it("shows a status while loading, then the shell with nav", async () => {
    setToken("tok", 3600);
    const me = deferred<Response>();
    mockApi({ "GET /me": () => me.promise });
    shell();
    expect(screen.getByRole("status")).toHaveTextContent("Loading your Stride…");
    me.resolve(json(200, makeUser()));
    expect(await screen.findByText("Hello Maya")).toBeInTheDocument();
    const feedLinks = screen.getAllByRole("link", { name: /Feed/ });
    expect(feedLinks.every((l) => l.getAttribute("aria-current") === "page")).toBe(true);
    expect(screen.getAllByRole("link", { name: /Profile/ })[0]).toHaveAttribute("href", "/u/maya");
    expect(screen.getAllByRole("link", { name: /Friends/ })[0]).not.toHaveAttribute("aria-current");
  });

  it("lets children update and refresh the user", async () => {
    setToken("tok", 3600);
    mockApi({ "GET /me": [() => json(200, makeUser()), () => json(200, makeUser({ display_name: "Fresh" }))] });
    shell();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "change" }));
    expect(screen.getByText("Hello Changed")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "refresh" }));
    expect(await screen.findByText("Hello Fresh")).toBeInTheDocument();
  });

  it("logs out", async () => {
    setToken("tok", 3600);
    mockApi({ "GET /me": () => json(200, makeUser()) });
    shell();
    await screen.findByText("Hello Maya");
    // Log out lives in the account menu behind the avatar.
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByRole("menuitem", { name: "Your profile" })).toHaveAttribute("href", "/u/maya");
    await u.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(getToken()).toBeNull();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it("redirects when the token is rejected, keeping the page", async () => {
    location.pathname = "/u/sam";
    setToken("stale", 3600);
    mockApi({ "GET /me": () => json(401, { detail: "Not authenticated" }) });
    shell();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=%2Fu%2Fsam"));
    expect(getToken()).toBeNull();
  });

  it("offers Retry and Log out when the API is down", async () => {
    setToken("tok", 3600);
    mockApi({ "GET /me": [() => Promise.reject(new TypeError("Failed to fetch")), () => json(200, makeUser())] });
    shell();
    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach stride/i);
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Hello Maya")).toBeInTheDocument();
  });

  it("follows sign-out from another tab", async () => {
    setToken("tok", 3600);
    mockApi({ "GET /me": () => json(200, makeUser()) });
    shell();
    await screen.findByText("Hello Maya");
    act(() => {
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=%2Ffeed"));
  });

  it("useSession outside the shell throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Hello />)).toThrow(/inside <AppShell>/);
  });
});

describe("Landing", () => {
  it("shows the headline and both calls to action", () => {
    render(<Landing />);
    expect(screen.getByTestId("landing")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Turn your to-do list into a social experience");
    expect(screen.getByRole("link", { name: /sign up/i })).toHaveAttribute("href", "/signup");
    expect(screen.getAllByRole("link", { name: "Log in" })[0]).toHaveAttribute("href", "/login");
  });
});
