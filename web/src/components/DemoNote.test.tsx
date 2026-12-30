import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DemoNote } from "./DemoNote";

describe("DemoNote", () => {
  it("shows the fake-data notice and the demo login when on", () => {
    render(<DemoNote show />);
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Demo: all data is fake and resets.");
    expect(note).toHaveTextContent("demo_maya / demo-password-123");
  });

  it("renders nothing when off", () => {
    const { container } = render(<DemoNote show={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is off by default outside a demo build", () => {
    const { container } = render(<DemoNote />);
    expect(container).toBeEmptyDOMElement();
  });
});
