import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../test/axe";
import { mockApi, renderWith } from "../test/render";
import { Screens } from "./Screens";
import { Users } from "./Users";

afterEach(() => vi.unstubAllGlobals());

const SAM = { id: "u2", username: "sam", display_name: "Sam", role: "household", enabled: true, expires_at: null };

function people() {
  return mockApi({
    "GET /users": [SAM],
    "GET /groups": [{ id: "g1", name: "Family", members: ["u2"] }, { id: "g2", name: "Guests", members: [] }],
    "DELETE /users/u2": undefined,
  });
}

describe("people drawer", () => {
  it("shows the person's details and groups", async () => {
    people();
    const { container } = renderWith(<Users />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Sam" }));
    expect(await screen.findByText("Household", { selector: "dd" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Groups" }));
    expect(await screen.findByText("Family")).toBeInTheDocument();
    expect(screen.queryByText("Guests")).not.toBeInTheDocument();
    await expectAccessible(container);
  });

  it("shows what the person can use and why not", async () => {
    mockApi({
      "GET /users": [SAM], "GET /groups": [],
      "GET /users/u2/access": {
        who: "sam", where: "home", devices: { controllable: 3, total: 9 },
        items: [
          { id: "dashboard:kids", name: "Kids", kind: "dashboard", allowed: true },
          { id: "dashboard:garage", name: "Garage Door Control", kind: "dashboard", allowed: false,
            reason: "They aren't assigned to it." },
        ],
      },
    });
    renderWith(<Users />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Sam" }));
    await userEvent.click(await screen.findByRole("tab", { name: "Access" }));
    expect(await screen.findByText("Can control 3 of 9 devices.")).toBeInTheDocument();
    expect(screen.getByText("Can use")).toBeInTheDocument();
    expect(screen.getByText(/Can't use\. They aren't assigned to it\./)).toBeInTheDocument();
  });

  it("deletes only after a confirmation that says what happens", async () => {
    const calls = people();
    renderWith(<Users />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Sam" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/can't sign in again/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Delete user" }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/users/u2")).toBe(true));
  });

  it("shows the server's reason when a delete is refused", async () => {
    mockApi({
      "GET /users": [SAM], "GET /groups": [],
      "DELETE /users/u2": [409, { detail: "CAVE needs at least one enabled Admin." }],
    });
    renderWith(<Users />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Sam" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete user" }));
    expect(await screen.findByText("CAVE needs at least one enabled Admin.")).toBeInTheDocument();
  });
});

describe("wall tablet drawer", () => {
  it("shows the tablet and hands approval to the fingerprint check", async () => {
    mockApi({
      "GET /screens": [{ id: "s1", name: "Garage tablet", status: "pending", fingerprint: "AB:CD:EF", created_at: "" }],
    });
    renderWith(<Screens />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Garage tablet" }));
    expect(await screen.findByText("Waiting for approval", { selector: "dd" })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    expect(await screen.findByText("Approve Garage tablet?")).toBeInTheDocument();
  });
});
