import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, setToken } from "@/lib/auth";
import { router } from "@/test/next-navigation";
import { LoginForm } from "./LoginForm";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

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

async function fill() {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText("Username or email"), " maya@example.com ");
  await u.type(screen.getByLabelText("Password"), "longenough");
  return u;
}

describe("LoginForm", () => {
  it("logs in, stores the token and goes to the feed", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    render(<LoginForm />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/feed"));
    const form = new URLSearchParams(fetchMock.mock.calls[0]![1].body as string);
    expect(form.get("username")).toBe("maya@example.com");
    expect(form.get("password")).toBe("longenough");
    expect(getToken()).toBe("tok");
  });

  it("shows the server's error message and keeps the form usable", async () => {
    fetchMock.mockResolvedValueOnce(json(401, { detail: "Wrong username or password" }));
    render(<LoginForm />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong username or password");
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows a network error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<LoginForm />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach stride/i);
  });

  it("disables the button while pending", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    render(<LoginForm />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    const pending = screen.getByRole("button", { name: "Logging in…" });
    expect(pending).toBeDisabled();
    resolve(json(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/feed"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires both fields before calling the API", async () => {
    const u = userEvent.setup();
    render(<LoginForm />);
    await u.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByText("Enter your username or email.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await u.type(screen.getByLabelText("Username or email"), "m");
    await u.type(screen.getByLabelText("Password"), "p");
    expect(screen.queryByText("Enter your username or email.")).not.toBeInTheDocument();
    expect(screen.queryByText("Enter your password.")).not.toBeInTheDocument();
  });

  it("goes back to the page in ?next= after logging in", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    render(<LoginForm next="/friends" />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/friends"));
  });

  it.each(["//evil.example/x", "https://evil.example", "/\\evil.example"])("ignores an off-site next (%s) and goes to the feed", async (next) => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    render(<LoginForm next={next} />);
    const u = await fill();
    await u.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/feed"));
  });

  it("sends people who are already logged in to the next page", async () => {
    setToken("tok", 3600);
    render(<LoginForm next="/u/sam" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/u/sam"));
    expect(screen.getByRole("status")).toHaveTextContent("Taking you back");
  });

  it("shows a notice when given one", () => {
    render(<LoginForm notice="Your account is ready. Log in to continue." />);
    expect(screen.getByRole("status")).toHaveTextContent("Your account is ready.");
  });

  it("sends people who are already logged in to the feed", async () => {
    setToken("tok", 3600);
    render(<LoginForm />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/feed"));
    expect(screen.getByRole("status")).toHaveTextContent("already logged in");
    expect(screen.queryByRole("button", { name: "Log in" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("focuses the first invalid field and describes it by its error", async () => {
    const u = userEvent.setup();
    render(<LoginForm />);
    await u.type(screen.getByLabelText("Username or email"), "maya");
    await u.click(screen.getByRole("button", { name: "Log in" }));
    const password = screen.getByLabelText("Password");
    expect(password).toHaveFocus();
    expect(password).toHaveAccessibleDescription("Enter your password.");
    await u.clear(screen.getByLabelText("Username or email"));
    await u.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByLabelText("Username or email")).toHaveFocus();
  });
});
