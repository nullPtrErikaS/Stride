import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "@/lib/auth";
import { JO, SAM, deferred, json, mockApi, streak } from "@/test/api-mock";
import { FriendsView } from "./FriendsView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

beforeEach(() => setToken("tok", 3600));

const NO_REQUESTS = { incoming: [], outgoing: [] };
const AL = { id: 4, username: "alrivera", display_name: "Al Rivera" };
const BO = { id: 5, username: "bobby", display_name: "Bobby" };
const box = () => screen.getByLabelText("Find people");
const row = (name: string) => screen.getByRole("link", { name }).closest("li")!;

function lists(friends: unknown[] = [], requests: unknown = NO_REQUESTS) {
  return { "GET /friends": () => json(200, friends), "GET /friends/requests": () => json(200, requests) };
}

describe("search", () => {
  it("has its own clear button and Escape clears the box", async () => {
    mockApi({ ...lists(), "GET /users/search": () => json(200, [{ ...SAM, relationship: "none" }]) });
    render(<FriendsView />);
    const u = userEvent.setup();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    await u.type(box(), "sam");
    await u.click(screen.getByRole("button", { name: "Clear search" }));
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    await u.type(box(), "sam{Escape}");
    expect(box()).toHaveValue("");
  });

  it("waits 250 ms after typing stops and sends one request", async () => {
    const api = mockApi({ ...lists(), "GET /users/search": () => json(200, [{ ...SAM, relationship: "none" }]) });
    render(<FriendsView />);
    const u = userEvent.setup();
    await u.type(box(), "sa");
    await u.type(box(), "m");
    expect(api.calls("GET /users/search")).toHaveLength(0);
    expect(screen.getByTestId("search-status")).toHaveTextContent("Searching…");
    expect(await screen.findByRole("link", { name: "Sam Lee" })).toHaveAttribute("href", "/u/sam");
    const calls = api.calls("GET /users/search");
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toContain("q=sam");
  });

  it("does not search for blank input and says when no one matches", async () => {
    const api = mockApi({ ...lists(), "GET /users/search": () => json(200, []) });
    render(<FriendsView />);
    const u = userEvent.setup();
    await u.type(box(), "   ");
    await new Promise((r) => setTimeout(r, 320));
    expect(api.calls("GET /users/search")).toHaveLength(0);
    await u.type(box(), "zz");
    expect(await screen.findByText("No one matches “zz”.")).toBeInTheDocument();
  });

  it("announces a short result count, not the whole list", async () => {
    mockApi({ ...lists(), "GET /users/search": () => json(200, [{ ...SAM, relationship: "none" }, { ...AL, relationship: "none" }]) });
    render(<FriendsView />);
    await userEvent.setup().type(box(), "a");
    await screen.findByRole("link", { name: "Sam Lee" });
    expect(screen.getByTestId("search-status")).toHaveTextContent(/^2 people found$/);
    expect(screen.getByTestId("search-status")).toHaveAttribute("role", "status");
    expect(screen.getByRole("list", { name: "Search results" }).closest("[aria-live]")).toBeNull();
  });

  it("shows a search error", async () => {
    mockApi({ ...lists(), "GET /users/search": () => json(500, {}) });
    render(<FriendsView />);
    await userEvent.setup().type(box(), "x");
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong/i);
  });

  it("shows Add / Requested / Accept / Friends and updates after actions", async () => {
    const api = mockApi({
      ...lists(),
      "GET /users/search": () =>
        json(200, [
          { ...AL, relationship: "none" },
          { ...BO, relationship: "outgoing" },
          { ...JO, relationship: "incoming" },
          { ...SAM, relationship: "friends" },
        ]),
      "POST /friends/requests": () => json(201, { user: AL, status: "pending", created_at: "2026-12-30T10:00:00Z" }),
      "POST /friends/requests/joan/accept": () => json(200, { user: JO, since: "2026-12-30T10:00:00Z", friend_streak: streak() }),
    });
    render(<FriendsView />);
    const u = userEvent.setup();
    await u.type(box(), "a");
    await screen.findByRole("link", { name: "Al Rivera" });
    expect(within(row("Bobby")).getByRole("button", { name: "Requested" })).toBeDisabled();
    expect(within(row("Sam Lee")).getByRole("button", { name: "Friends" })).toBeDisabled();

    await u.click(within(row("Al Rivera")).getByRole("button", { name: "Add" }));
    expect(await within(row("Al Rivera")).findByRole("button", { name: "Requested" })).toBeDisabled();
    expect(JSON.parse(api.calls("POST /friends/requests")[0]![1]!.body as string)).toEqual({ username: "alrivera" });

    await u.click(within(row("Joan")).getByRole("button", { name: "Accept" }));
    expect(await within(row("Joan")).findByRole("button", { name: "Friends" })).toBeDisabled();
    await waitFor(() => expect(api.calls("GET /friends").length).toBeGreaterThanOrEqual(3));
  });

  it("an Add that crosses their request becomes Friends; failures are reported", async () => {
    mockApi({
      ...lists(),
      "GET /users/search": () => json(200, [{ ...AL, relationship: "none" }, { ...BO, relationship: "none" }]),
      "POST /friends/requests": [
        () => json(200, { user: AL, status: "accepted", created_at: "2026-12-30T10:00:00Z" }),
        () => json(409, { detail: "Request already sent" }),
      ],
    });
    render(<FriendsView />);
    const u = userEvent.setup();
    await u.type(box(), "a");
    await screen.findByRole("link", { name: "Al Rivera" });
    await u.click(within(row("Al Rivera")).getByRole("button", { name: "Add" }));
    expect(await within(row("Al Rivera")).findByRole("button", { name: "Friends" })).toBeInTheDocument();
    await u.click(within(row("Bobby")).getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add @bobby. Request already sent");
    expect(within(row("Bobby")).getByRole("button", { name: "Add" })).toBeEnabled();
  });
});

describe("requests and friends", () => {
  it("accepts, declines and cancels requests", async () => {
    const api = mockApi({
      "GET /friends": () => json(200, []),
      "GET /friends/requests": () =>
        json(200, { incoming: [{ user: SAM, created_at: "2026-12-30T10:00:00Z" }, { user: JO, created_at: "2026-12-30T10:00:00Z" }], outgoing: [{ user: AL, created_at: "2026-12-30T10:00:00Z" }] }),
      "POST /friends/requests/sam/accept": () => json(200, { user: SAM, since: "2026-12-30T10:00:00Z", friend_streak: streak() }),
      "POST /friends/requests/joan/decline": () => json(204),
      "DELETE /friends/requests/alrivera": () => json(204),
    });
    render(<FriendsView />);
    const u = userEvent.setup();
    const incoming = await screen.findByRole("listitem", { name: "Request from Sam Lee" });
    expect(within(incoming).getByText(/wants to be friends/)).toBeInTheDocument();
    await u.click(within(incoming).getByRole("button", { name: "Accept" }));
    await u.click(within(screen.getByRole("listitem", { name: "Request from Joan" })).getByRole("button", { name: "Decline" }));
    await u.click(within(screen.getByRole("listitem", { name: "Request to Al Rivera" })).getByRole("button", { name: "Cancel" }));
    expect(api.calls("POST /friends/requests/sam/accept")).toHaveLength(1);
    expect(api.calls("POST /friends/requests/joan/decline")).toHaveLength(1);
    expect(api.calls("DELETE /friends/requests/alrivera")).toHaveLength(1);
    await waitFor(() => expect(api.calls("GET /friends/requests")).toHaveLength(4));
  });

  it("keeps a request row busy until the lists have reloaded, so Accept can't be sent twice", async () => {
    const reload = deferred<Response>();
    const api = mockApi({
      "GET /friends": () => json(200, []),
      "GET /friends/requests": [() => json(200, { incoming: [{ user: SAM, created_at: "2026-12-30T10:00:00Z" }], outgoing: [] }), () => reload.promise],
      "POST /friends/requests/sam/accept": () => json(200, { user: SAM, since: "2026-12-30T10:00:00Z", friend_streak: streak() }),
    });
    render(<FriendsView />);
    const u = userEvent.setup();
    const accept = within(await screen.findByRole("listitem", { name: "Request from Sam Lee" })).getByRole("button", { name: "Accept" });
    await u.click(accept);
    await waitFor(() => expect(api.calls("GET /friends/requests")).toHaveLength(2));
    expect(accept).toBeDisabled();
    await u.click(accept);
    expect(api.calls("POST /friends/requests/sam/accept")).toHaveLength(1);
    reload.resolve(json(200, { incoming: [], outgoing: [] }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Request from Sam Lee" })).not.toBeInTheDocument());
  });

  it("lists friends with their friend streak and removes after confirming", async () => {
    const api = mockApi({
      "GET /friends": [
        () => json(200, [{ user: SAM, since: "2026-12-01T10:00:00Z", friend_streak: streak(5, 8, true, "2026-12-30") }, { user: JO, since: "2026-12-01T10:00:00Z", friend_streak: streak(0, 2, false, "2026-12-01") }]),
        () => json(200, [{ user: JO, since: "2026-12-01T10:00:00Z", friend_streak: streak(0, 2, false, "2026-12-01") }]),
      ],
      "GET /friends/requests": () => json(200, NO_REQUESTS),
      "DELETE /friends/sam": () => json(204),
    });
    render(<FriendsView />);
    const u = userEvent.setup();
    const sam = await screen.findByRole("listitem", { name: "Sam Lee" });
    expect(screen.getByRole("heading", { name: "Your friends · 2" })).toBeInTheDocument();
    expect(within(sam).getByText("5 day friend streak")).toBeInTheDocument();
    expect(within(sam).getByText("Best 8")).toBeInTheDocument();
    expect(within(screen.getByRole("listitem", { name: "Joan" })).getByText("Start a streak together")).toBeInTheDocument();
    // Remove sits behind the row's ⋯ menu, then asks inline.
    await u.click(within(sam).getByRole("button", { name: "Options for @sam" }));
    await u.click(within(sam).getByRole("menuitem", { name: "Remove friend" }));
    expect(within(sam).getByRole("group", { name: "Remove @sam?" })).toBeInTheDocument();
    await u.click(within(sam).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Sam Lee" })).not.toBeInTheDocument());
    expect(api.calls("DELETE /friends/sam")).toHaveLength(1);
  });

  it("shows an empty state, and Retry when the lists fail", async () => {
    mockApi({
      "GET /friends": [() => json(500, {}), () => json(200, [])],
      "GET /friends/requests": () => json(200, NO_REQUESTS),
    });
    render(<FriendsView />);
    expect(screen.getByText("Loading your friends…").closest("[role=status]")).not.toBeNull();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No friends yet")).toBeInTheDocument();
  });
});
