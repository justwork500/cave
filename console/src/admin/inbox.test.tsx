import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { expectAccessible } from "../test/axe";
import { mockApi, renderWith, setNarrow } from "../test/render";
import { Hint } from "../app/shell/Hint";
import { Inbox } from "./Inbox";

const NOTES = [
  { id: 2, title: "Lamps off", message: "Ran at 10:30 pm", source: "automation", created_at: "2026-12-26T22:30:00", read_at: null },
  { id: 1, title: null, message: "UPS back on mains", source: "mqtt", created_at: "2026-12-25T07:37:00", read_at: "2026-12-25T08:00:00" },
];

describe("inbox", () => {
  it("lists notifications, filters to unread, and marks them read", async () => {
    setNarrow(false);
    const calls = mockApi({ "GET /notifications": NOTES, "POST /notifications/read": {} });
    const { container } = renderWith(<Inbox />);
    expect(await screen.findByText("Lamps off")).toBeInTheDocument();
    expect(screen.getByText("1 unread")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Unread 1" }));
    expect(screen.queryByText("UPS back on mains")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await screen.findByText("1 unread");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ ids: [2] });
    await expectAccessible(container);
  });
});

describe("hint", () => {
  it("opens a note beside the setting and closes it again", async () => {
    renderWith(<Hint>Plain words work best.</Hint>);
    const button = screen.getByRole("button", { name: "About this setting" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    await userEvent.click(button);
    expect(screen.getByRole("note")).toHaveTextContent("Plain words work best.");
    expect(button).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(button);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
