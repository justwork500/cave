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
    expect((await screen.findAllByText("ada")).length).toBe(2);  // the actor of one row, the target of the other
    expect(screen.getAllByText("ada")[0]).toHaveAttribute("title", expect.stringContaining("user:"));  // the id is one hover away
    expect(screen.getByText("sam")).toHaveAttribute("title", `user:${other}`);
    expect(screen.getByText("system")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Search Audit log" }), "sam");
    expect(screen.queryByText("user.create")).not.toBeInTheDocument();
    expect(screen.getByText("user.update")).toBeInTheDocument();
  });
});

describe("audit values", () => {
  it("keeps text as text, so a changed file reads as lines, and exports whole values", async () => {
    const { show, toCsv } = await import("./Logs");
    expect(show("a: 1\nb: 2")).toBe("a: 1\nb: 2");
    expect(show({ role: "guest" })).toBe('{\n  "role": "guest"\n}');
    const csv = toCsv([{ time: "t", actor: "user:1", actor_name: "ada", action: "x", target: null, old: "a\nb", new: 'q"' }]);
    expect(csv).toContain('"ada (user:1)"');
    expect(csv).toContain('"q"""');
  });
});

describe("sign-in export", () => {
  it("writes one row per attempt with quoted cells", async () => {
    const { signInsCsv } = await import("./Logs");
    const csv = signInsCsv([{ username: 'a"b', at: "2026-12-17T10:00:00Z", result: "failed", ip: "10.0.0.2" }]);
    expect(csv.split("\r\n")[0]).toBe("When,Username,Result,From");
    expect(csv).toContain('"a""b"');
  });
});
