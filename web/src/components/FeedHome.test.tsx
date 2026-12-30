import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "@/app/page";
import { getToken, setToken } from "@/lib/auth";
import { router } from "@/test/next-navigation";
import { FeedHome } from "./FeedHome";

vi.mock("next/navigation", async () => {
  const nav = await import("@/test/next-navigation");
  return { useRouter: () => nav.router };
});

const user = {
  id: 1, username: "maya", display_name: "Maya", email: "maya@example.com", tz: "UTC",
  created_at: "2026-12-30T12:00:00Z", streak: { current: 3, longest: 5, alive: true, last_date: "2026-12-30" },
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  router.replace.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("FeedHome", () => {
  it("redirects to /login without a token", async () => {
    render(<FeedHome />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("greets the signed-in user and logs out", async () => {
    setToken("tok", 3600);
    fetchMock.mockResolvedValueOnce(json(200, user));
    render(<FeedHome />);
    expect(await screen.findByRole("heading", { name: "Hi, Maya" })).toBeInTheDocument();
    expect(screen.getByText("3-day streak")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Log out" }));
    expect(getToken()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/login");
  });

  it("redirects when the token is rejected", async () => {
    setToken("stale", 3600);
    fetchMock.mockResolvedValueOnce(json(401, { detail: "Not authenticated" }));
    render(<FeedHome />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
    expect(getToken()).toBeNull();
  });

  it("shows an error when the API is down", async () => {
    setToken("tok", 3600);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<FeedHome />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach stride/i);
  });

  it("follows sign-out from another tab", async () => {
    setToken("tok", 3600);
    fetchMock.mockResolvedValueOnce(json(200, user));
    render(<FeedHome />);
    await screen.findByRole("heading", { name: "Hi, Maya" });
    act(() => {
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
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
