import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, setToken } from "@/lib/auth";
import { router } from "@/test/next-navigation";
import { SignupForm, browserTimeZone, validateSignup } from "./SignupForm";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

const user = {
  id: 1, username: "maya", display_name: "Maya", email: "maya@example.com", tz: "America/Chicago",
  created_at: "2026-12-30T12:00:00Z", streak: { current: 0, longest: 0, alive: false, last_date: null },
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  router.push.mockReset();
  router.replace.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

async function fillValid(u = userEvent.setup()) {
  await u.type(screen.getByLabelText("Username"), "Maya");
  await u.type(screen.getByLabelText("Email"), "maya@example.com");
  await u.type(screen.getByLabelText("Password"), "longenough");
  await u.type(screen.getByLabelText("Display name (optional)"), "Maya R");
  return u;
}

describe("SignupForm", () => {
  it("defaults the time zone select to the browser's, among grouped options", () => {
    render(<SignupForm />);
    const select = screen.getByLabelText("Time zone");
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveValue(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(within(select).getByRole("option", { name: /^Chicago · GMT/ })).toHaveValue("America/Chicago");
    expect(within(select).getAllByRole("group").map((g) => g.getAttribute("label"))).toContain("Europe");
  });

  it("preselects a detected zone the list doesn't have, and sends it", async () => {
    const real = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(((...args: ConstructorParameters<typeof real>) => {
      const fmt = new real(...args);
      const ro = fmt.resolvedOptions();
      fmt.resolvedOptions = () => ({ ...ro, timeZone: "Asia/Kathmandu" });
      return fmt;
    }) as unknown as typeof Intl.DateTimeFormat);
    render(<SignupForm />);
    expect(screen.getByLabelText("Time zone")).toHaveValue("Asia/Kathmandu");
  });

  it("registers, logs in, stores the token and goes to the feed", async () => {
    fetchMock
      .mockResolvedValueOnce(json(201, user))
      .mockResolvedValueOnce(json(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    render(<SignupForm />);
    const u = await fillValid();
    await u.selectOptions(screen.getByLabelText("Time zone"), "America/Chicago");
    await u.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/feed"));
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(body).toEqual({ username: "maya", email: "maya@example.com", password: "longenough", display_name: "Maya R", tz: "America/Chicago" });
    expect(String(fetchMock.mock.calls[1]![0])).toMatch(/\/auth\/login$/);
    expect(getToken()).toBe("tok");
  });

  it("shows client-side errors inline without calling the API", async () => {
    const u = userEvent.setup();
    render(<SignupForm />);
    await u.type(screen.getByLabelText("Username"), "a!");
    await u.type(screen.getByLabelText("Password"), "short");
    await u.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByLabelText("Username")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Use 3 to 20 letters, numbers or underscores.")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await u.type(screen.getByLabelText("Username"), "bc");
    expect(screen.queryByText("Use 3 to 20 letters, numbers or underscores.")).not.toBeInTheDocument();
  });

  it("shows the server's error message", async () => {
    fetchMock.mockResolvedValueOnce(json(409, { detail: "Username or email already in use" }));
    render(<SignupForm />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Username or email already in use");
    expect(screen.getByRole("button", { name: "Create account" })).toBeEnabled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("maps a 422 onto the matching fields", async () => {
    fetchMock.mockResolvedValueOnce(
      json(422, { detail: [{ type: "value_error", loc: ["body", "tz"], msg: "Value error, unknown time zone" }] }),
    );
    render(<SignupForm />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("unknown time zone")).toBeInTheDocument();
    expect(screen.getByLabelText("Time zone")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Please fix the highlighted fields.");
  });

  it("disables the button while the request is pending", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    render(<SignupForm />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Create account" }));
    const pending = screen.getByRole("button", { name: "Creating your account…" });
    expect(pending).toBeDisabled();
    await u.click(pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(json(409, { detail: "Username or email already in use" }));
    expect(await screen.findByRole("button", { name: "Create account" })).toBeEnabled();
  });

  it("sends people to log in if sign-up worked but the follow-up login failed", async () => {
    fetchMock.mockResolvedValueOnce(json(201, user)).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<SignupForm />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/login?created=1"));
    expect(getToken()).toBeNull();
  });
});

describe("SignupForm focus and redirect", () => {
  it("focuses the first invalid field; errors replace hints in the description", async () => {
    const u = userEvent.setup();
    render(<SignupForm />);
    const username = screen.getByLabelText("Username");
    expect(username).toHaveAccessibleDescription("3–20 letters, numbers or underscores.");
    await u.type(username, "maya");
    await u.click(screen.getByRole("button", { name: "Create account" }));
    const email = screen.getByLabelText("Email");
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Use at least 8 characters.");
  });

  it("focuses the field a 422 points at", async () => {
    fetchMock.mockResolvedValueOnce(json(422, { detail: [{ loc: ["body", "tz"], msg: "Value error, unknown time zone" }] }));
    render(<SignupForm />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(screen.getByLabelText("Time zone")).toHaveFocus());
  });

  it("sends people who are already logged in to the feed", async () => {
    setToken("tok", 3600);
    render(<SignupForm />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/feed"));
    expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
  });
});

describe("signup helpers", () => {
  it("validateSignup accepts good input and checks lengths", () => {
    const ok = { username: " Maya_1 ", email: "a@b.co", password: "12345678", display_name: "", tz: "UTC" };
    expect(validateSignup(ok)).toEqual({});
    expect(validateSignup({ ...ok, password: "x".repeat(129), display_name: "y".repeat(51), tz: " " })).toEqual({
      password: "Use 128 characters or fewer.",
      display_name: "Use 50 characters or fewer.",
      tz: "Choose your time zone.",
    });
  });

  it("browserTimeZone falls back to UTC", () => {
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new Error("no Intl");
    });
    expect(browserTimeZone()).toBe("UTC");
  });
});
