import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderWith, setNarrow } from "../test/render";
import { Audit } from "./Logs";

afterEach(() => vi.unstubAllGlobals());

describe("the audit log", () => {
  it("shows who and what by name, and finds an entry by a person's name", async () => {
    setNarrow(false);
    const id = "a".repeat(32);
    const other = "b".repeat(32);
    mockApi({ "GET /audit": [
      { time: "2026-12-01T10:00:00+00:00", actor: `user:${id}`, actor_name: "ada", action: "user.update",
        target: `user:${other}`, target_name: "sam", old: { role: "guest" }, new: { role: "operator" } },
      { time: "2026-12-01T09:00:00+00:00", actor: "system", actor_name: null, action: "user.create",
        target: `user:${id}`, target_name: "ada", old: null, new: { role: "admin" } },
    ] });
    renderWith(<Audit />);
    expect((await screen.findAllByText(`ada (user:${id})`)).length).toBe(2);  // the actor of one row, the target of the other
    expect(screen.getByText(`sam (user:${other})`)).toBeInTheDocument();
    expect(screen.getByText("system")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Search Audit log" }), "sam");
    expect(screen.queryByText("user.create")).not.toBeInTheDocument();
    expect(screen.getByText("user.update")).toBeInTheDocument();
  });
});
