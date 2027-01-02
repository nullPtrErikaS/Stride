import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Profile } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { SAM, json, makePost, makeUser, mockApi, streak } from "@/test/api-mock";
import { TestSession } from "@/test/session";
import { ProfileView } from "./ProfileView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

beforeEach(() => setToken("tok", 3600));

const profile = (extra: Partial<Profile> = {}): Profile => ({ ...SAM, relationship: "friends", streak: streak(6, 10, true), friend_streak: streak(3, 4, true), ...extra });

describe("profile layout", () => {
  it("lists one author's posts without repeating their name, with the day in each stamp", async () => {
    // The stamp drops the year only for this year's posts, so pin the clock to the fixture's year.
    vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z"), shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    mockApi({
      "GET /users/sam": () => json(200, profile()),
      "GET /users/sam/posts": () => json(200, { items: [makePost({ id: 1, text: "Old win", created_at: "2026-12-01T15:30:00Z" })], next_cursor: null }),
    });
    render(<TestSession user={makeUser()}><ProfileView username="sam" /></TestSession>);
    const post = (await screen.findByText("Old win")).closest("article")!;
    expect(within(post).queryByRole("link", { name: "Sam Lee" })).not.toBeInTheDocument();
    expect(within(post).getByText("Dec 1 · 3:30 PM")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
  });

  it("leads with the streak together on a friend's profile, and invites one when there is none", async () => {
    mockApi({ "GET /users/sam": () => json(200, profile({ friend_streak: streak(0, 4, false) })), "GET /users/sam/posts": () => json(200, { items: [], next_cursor: null }) });
    render(<TestSession user={makeUser()}><ProfileView username="sam" /></TestSession>);
    await screen.findByText("Sam Lee hasn't posted yet.");
    const tiles = screen.getAllByText(/^(Together|Their streak)$/).map((t) => t.textContent);
    expect(tiles).toEqual(["Together", "Their streak"]);
    expect(screen.getByText("Start a streak together")).toBeInTheDocument();
    // Both tiles share one scale: same number size, so the Best lines line up.
    const cards = screen.getAllByTestId("streak-tile");
    expect(cards.map((t) => t.querySelector(".font-display")?.className.includes("text-3xl"))).toEqual([true, true]);
    expect(screen.getByText("Best 10")).toBeInTheDocument();
  });

  it("offers Log out behind ⋯ on my own profile, with my streak hero", async () => {
    const logOut = vi.fn();
    mockApi({
      "GET /users/maya": () => json(200, { id: 1, username: "maya", display_name: "Maya", relationship: "self", streak: streak(2, 3, true), friend_streak: null }),
      "GET /users/maya/posts": () => json(200, { items: [], next_cursor: null }),
    });
    render(<TestSession user={makeUser()} logOut={logOut}><ProfileView username="maya" /></TestSession>);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Profile options" }));
    await u.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(logOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("week-strip")).toBeInTheDocument();
    expect(screen.getByText("Longest 3")).toBeInTheDocument();
  });
});
