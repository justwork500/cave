import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router";
import { describe, expect, it } from "vitest";
import { renderWith } from "../test/render";
import { useLeaveGuard } from "./LeaveGuard";

function Editor({ dirty }: { dirty: boolean }) {
  const guard = useLeaveGuard(dirty);
  return (
    <>
      {guard.dialog}
      <Link to="/elsewhere">Away</Link>
    </>
  );
}

describe("leave guard", () => {
  it("asks before leaving with unsaved changes, and Stay keeps the page", async () => {
    renderWith(<Editor dirty />);
    await userEvent.click(screen.getByText("Away"));
    expect(await screen.findByText("Leave without saving?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(screen.getByText("Away")).toBeTruthy();
  });

  it("lets you leave when nothing is unsaved", async () => {
    renderWith(<Editor dirty={false} />);
    await userEvent.click(screen.getByText("Away"));
    expect(screen.queryByText("Leave without saving?")).toBeNull();
  });
});
