import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useActionMenu, type MenuAction } from "./ActionMenu";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

function Harness({ actions }: { actions: MenuAction[] }) {
  const menu = useActionMenu({ label: "Options", actions });
  return (
    <div>
      <button type="button">before</button>
      {menu.trigger}
      {menu.panel}
      <button type="button">after</button>
    </div>
  );
}

const setup = (extra: Partial<Record<"onRename" | "onConfirm", () => void | Promise<void>>> = {}) => {
  const onRename = vi.fn(extra.onRename);
  const onConfirm = vi.fn(extra.onConfirm ?? (async () => {}));
  render(
    <Harness
      actions={[
        { label: "Rename", onSelect: onRename },
        { label: "Profile", href: "/u/sam" },
        { label: "Delete", danger: true, confirm: { question: "Delete it?", confirmLabel: "Yes, delete", onConfirm } },
      ]}
    />,
  );
  return { onRename, onConfirm, trigger: screen.getByRole("button", { name: "Options" }) };
};

describe("useActionMenu", () => {
  it("is a menu button: closed by default, opens on click with the first item focused", async () => {
    const { trigger } = setup();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await userEvent.setup().click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", screen.getByRole("menu", { name: "Options" }).id);
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Rename", "Profile", "Delete"]);
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
    expect(screen.getByRole("menuitem", { name: "Profile" })).toHaveAttribute("href", "/u/sam");
  });

  it("moves with arrows (wrapping), Home and End; Escape closes and returns focus", async () => {
    const { trigger } = setup();
    const u = userEvent.setup();
    trigger.focus();
    await u.keyboard("{ArrowDown}");
    const item = (name: string) => screen.getByRole("menuitem", { name });
    expect(item("Rename")).toHaveFocus();
    await u.keyboard("{ArrowDown}");
    expect(item("Profile")).toHaveFocus();
    await u.keyboard("{End}");
    expect(item("Delete")).toHaveFocus();
    await u.keyboard("{ArrowDown}");
    expect(item("Rename")).toHaveFocus();
    await u.keyboard("{ArrowUp}");
    expect(item("Delete")).toHaveFocus();
    await u.keyboard("{Home}");
    expect(item("Rename")).toHaveFocus();
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("opens on the last item with ArrowUp, and with Enter or Space on the first", async () => {
    const { trigger } = setup();
    const u = userEvent.setup();
    trigger.focus();
    await u.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
    await u.keyboard("{Escape}");
    await u.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
    await u.keyboard("{Escape}");
    await u.keyboard(" ");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
  });

  it("closes on Tab, on a press outside, and when the trigger is pressed again", async () => {
    const { trigger } = setup();
    const u = userEvent.setup();
    await u.click(trigger);
    await u.tab();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await u.click(trigger);
    await u.click(screen.getByRole("button", { name: "before" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await u.click(trigger);
    await u.click(trigger);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("runs a plain action and puts focus back on the trigger", async () => {
    const { trigger, onRename } = setup();
    const u = userEvent.setup();
    await u.click(trigger);
    await u.keyboard("{Enter}");
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("asks before a confirm action: Keep and Escape back out to the trigger, confirm runs it once", async () => {
    let finish!: () => void;
    const { trigger, onConfirm } = setup({ onConfirm: () => new Promise<void>((r) => (finish = r)) });
    const u = userEvent.setup();
    await u.click(trigger);
    await u.click(screen.getByRole("menuitem", { name: "Delete" }));
    const group = screen.getByRole("group", { name: "Delete it?" });
    expect(group).toHaveTextContent("Delete it?");
    expect(screen.getByRole("button", { name: "Yes, delete" })).toHaveFocus();
    await u.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await u.click(trigger);
    await u.click(screen.getByRole("menuitem", { name: "Delete" }));
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await u.click(trigger);
    await u.click(screen.getByRole("menuitem", { name: "Delete" }));
    await u.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(screen.getByRole("button", { name: "Yes, delete" })).toBeDisabled();
    await u.keyboard("{Escape}"); // ignored while busy
    expect(screen.getByRole("group")).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole("group")).not.toBeInTheDocument());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveFocus();
  });

  it("backs out quietly when the confirm action fails", async () => {
    const { onConfirm } = setup({ onConfirm: () => Promise.reject(new Error("nope")) });
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Options" }));
    await u.click(screen.getByRole("menuitem", { name: "Delete" }));
    await u.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(screen.queryByRole("group")).not.toBeInTheDocument());
    expect(onConfirm).toHaveBeenCalled();
  });
});
