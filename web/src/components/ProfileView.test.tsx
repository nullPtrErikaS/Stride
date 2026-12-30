import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage, { generateMetadata } from "@/app/(app)/u/[username]/page";
import type { Profile } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { SAM, json, makePost, makeUser, mockApi, streak } from "@/test/api-mock";
import { TestSession } from "@/test/session";
import { ProfileView } from "./ProfileView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

beforeEach(() => setToken("tok", 3600));

const profile = (extra: Partial<Profile> = {}): Profile => ({ ...SAM, relationship: "none", streak: null, friend_streak: null, ...extra });

function renderProfile(username = "sam") {
  return render(
    <TestSession user={makeUser()}>
      <ProfileView username={username} />
    </TestSession>,
  );
}

describe("ProfileView", () => {
  it("shows a stranger's locked state without asking for their posts", async () => {
    const api = mockApi({ "GET /users/sam": () => json(200, profile()) });
    renderProfile();
    expect(screen.getByRole("status")).toHaveTextContent("Loading profile…");
    expect(await screen.findByRole("heading", { name: "Sam Lee" })).toBeInTheDocument();
    expect(screen.getByText("@sam")).toBeInTheDocument();
    expect(screen.getByText("Become friends to see their streak")).toBeInTheDocument();
    expect(screen.getByTestId("posts-locked")).toHaveTextContent("Posts are just for friends");
    expect(screen.getByRole("button", { name: "Add friend" })).toBeEnabled();
    expect(api.calls("GET /users/sam/posts")).toHaveLength(0);
  });

  it("shows the locked state when the posts call answers 404", async () => {
    mockApi({
      "GET /users/sam": () => json(200, profile({ relationship: "friends", streak: streak(2, 2, true), friend_streak: streak(1, 1, true) })),
      "GET /users/sam/posts": () => json(404, { detail: "User not found" }),
    });
    renderProfile();
    expect(await screen.findByTestId("posts-locked")).toBeInTheDocument();
  });

  it("shows a friend's streaks and posts, with Load more", async () => {
    const api = mockApi({
      "GET /users/sam": () => json(200, profile({ relationship: "friends", streak: streak(6, 10, true), friend_streak: streak(3, 4, true) })),
      "GET /users/sam/posts": [
        () => json(200, { items: [makePost({ id: 2, text: "Wrote tests", created_at: "2026-12-30T10:00:00Z" })], next_cursor: "n" }),
        () => json(200, { items: [makePost({ id: 1, text: "Earlier win", created_at: "2026-12-29T10:00:00Z" })], next_cursor: null }),
      ],
    });
    renderProfile();
    expect(await screen.findByText("Wrote tests")).toBeInTheDocument();
    expect(screen.getByText("6 day streak")).toBeInTheDocument();
    expect(screen.getByText("3 day friend streak")).toBeInTheDocument();
    expect(screen.getByText("Friends")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Earlier win")).toBeInTheDocument();
    expect(api.calls("GET /users/sam/posts")[1]![0]).toContain("cursor=n");
  });

  it("puts the actions on their own line below sm so the name keeps its width, and tints the avatar", async () => {
    mockApi({ "GET /users/sam": () => json(200, profile()) });
    const { container } = renderProfile();
    await screen.findByRole("button", { name: "Add friend" });
    expect(screen.getByTestId("profile-actions")).toHaveClass("basis-full", "sm:basis-auto");
    expect(container.querySelector('[aria-hidden="true"].rounded-full')?.className).toMatch(/bg-avatar-[0-5]/);
  });

  it("sends a request, then shows Requested and Cancel request", async () => {
    const api = mockApi({
      "GET /users/sam": [() => json(200, profile()), () => json(200, profile({ relationship: "outgoing" }))],
      "POST /friends/requests": () => json(201, { user: SAM, status: "pending", created_at: "2026-12-30T10:00:00Z" }),
      "DELETE /friends/requests/sam": () => json(204),
    });
    renderProfile();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Add friend" }));
    expect(await screen.findByRole("button", { name: "Requested" })).toBeDisabled();
    await u.click(screen.getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(api.calls("DELETE /friends/requests/sam")).toHaveLength(1));
  });

  it("accepts or declines an incoming request and reports errors", async () => {
    const api = mockApi({
      "GET /users/sam": () => json(200, profile({ relationship: "incoming" })),
      "POST /friends/requests/sam/accept": () => json(404, { detail: "No pending request from that user" }),
      "POST /friends/requests/sam/decline": () => json(204),
    });
    renderProfile();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No pending request from that user");
    await u.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(api.calls("POST /friends/requests/sam/decline")).toHaveLength(1));
  });

  it("removes a friend after confirming", async () => {
    const api = mockApi({
      "GET /users/sam": [() => json(200, profile({ relationship: "friends", streak: streak(1), friend_streak: streak(0) })), () => json(200, profile())],
      "GET /users/sam/posts": () => json(200, { items: [], next_cursor: null }),
      "DELETE /friends/sam": () => json(204),
    });
    renderProfile();
    const u = userEvent.setup();
    expect(await screen.findByText("Sam Lee hasn't posted yet.")).toBeInTheDocument();
    // Remove friend sits behind the ⋯ menu next to "Friends".
    await u.click(screen.getByRole("button", { name: "Options for @sam" }));
    await u.click(screen.getByRole("menuitem", { name: "Remove friend" }));
    await u.click(within(screen.getByRole("group", { name: "Remove @sam?" })).getByRole("button", { name: "Remove" }));
    expect(await screen.findByTestId("posts-locked")).toBeInTheDocument();
    expect(api.calls("DELETE /friends/sam")).toHaveLength(1);
  });

  it("shows my own profile without actions", async () => {
    mockApi({
      "GET /users/maya": () => json(200, { id: 1, username: "maya", display_name: "Maya", relationship: "self", streak: streak(2, 3, true), friend_streak: null }),
      "GET /users/maya/posts": () => json(200, { items: [], next_cursor: null }),
    });
    renderProfile("maya");
    expect(await screen.findByText("You haven't posted yet. Your wins will show up here.")).toBeInTheDocument();
    expect(screen.getByText("Your streak")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /friend/i })).not.toBeInTheDocument();
  });

  it("re-reads my streak and profile after I delete my own post", async () => {
    const self = (current: number) => ({ id: 1, username: "maya", display_name: "Maya", relationship: "self", streak: streak(current, 3, current > 0), friend_streak: null });
    const api = mockApi({
      "GET /users/maya": [() => json(200, self(2)), () => json(200, self(0))],
      "GET /users/maya/posts": () => json(200, { items: [makePost({ id: 6, text: "Mine", author: { id: 1, username: "maya", display_name: "Maya" } })], next_cursor: null }),
      "DELETE /posts/6": () => json(204),
      "GET /me": () => json(200, makeUser()),
    });
    renderProfile("maya");
    const u = userEvent.setup();
    expect(await screen.findByText("Mine")).toBeInTheDocument();
    expect(screen.getByText("2 day streak")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Post options" }));
    await u.click(screen.getByRole("menuitem", { name: "Delete post" }));
    await u.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("0 day streak")).toBeInTheDocument();
    expect(api.calls("GET /me")).toHaveLength(1);
    expect(api.calls("GET /users/maya")).toHaveLength(2);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your posts" })).toHaveFocus());
  });

  it("says when no one has that username, and offers Retry on other errors", async () => {
    mockApi({ "GET /users/ghost": () => json(404, { detail: "User not found" }) });
    renderProfile("ghost");
    expect(await screen.findByRole("heading", { name: "No one goes by @ghost" })).toBeInTheDocument();
  });

  it("retries after an error", async () => {
    mockApi({ "GET /users/sam": [() => json(500, {}), () => json(200, profile())] });
    renderProfile();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Sam Lee" })).toBeInTheDocument();
  });
});

describe("profile page", () => {
  it("decodes the username for the view and the title", async () => {
    const params = Promise.resolve({ username: "sam%5F1" });
    expect(await generateMetadata({ params })).toEqual({ title: "@sam_1" });
    const element = await ProfilePage({ params: Promise.resolve({ username: "%E0%A4%A" }) });
    expect(element.props.username).toBe("%E0%A4%A");
  });
});
