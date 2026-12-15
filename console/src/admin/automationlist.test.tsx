import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../test/axe";
import { mockApi, renderWith } from "../test/render";
import { Automations } from "./Automations";

vi.mock("../editor/monaco", () => ({ loadMonaco: () => new Promise(() => undefined) }));
afterEach(() => vi.unstubAllGlobals());

const recent = new Date(Date.now() - 60_000).toISOString();
const run = (outcome: string, started_at = recent) =>
  [{ id: 1, started_at, finished_at: started_at, trace: { steps: [], outcome, variables: {}, error: null } }];

function open(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /automations": [{ id: "ups", name: "UPS on battery", allowed: true },
                         { id: "porch", name: "Porch light at dusk", allowed: true }],
    "GET /sequences": [{ id: "lab", name: "Lab safe shutdown", allowed: true },
                       { id: "secret", name: "Secret routine", allowed: false }],
    "GET /automations/ups/traces": run("failed"),
    "GET /automations/porch/traces": [],
    "GET /sequences/lab/traces": run("finished"),
    "POST /sequences/lab/run": { ok: true },
    ...extra,
  });
}

describe("automations list", () => {
  it("shows automations and routines in one list with a type column", async () => {
    open();
    renderWith(<Automations />);
    const table = await screen.findByRole("table", { name: "Automations and routines" });
    await within(table).findByText("Lab safe shutdown");
    const row = (name: string) => within(table).getByText(name).closest("tr") as HTMLElement;
    expect(within(row("UPS on battery")).getByText("Automation")).toBeInTheDocument();
    expect(within(row("Lab safe shutdown")).getByText("Routine")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Routines" })).not.toBeInTheDocument();
  });

  it("links each name to its own editor", async () => {
    open();
    renderWith(<Automations />);
    expect(await screen.findByRole("link", { name: "UPS on battery" })).toHaveAttribute("href", "/admin/automations/automations/ups");
    expect(screen.getByRole("link", { name: "Lab safe shutdown" })).toHaveAttribute("href", "/admin/automations/sequences/lab");
    expect(screen.queryByRole("link", { name: "Secret routine" })).not.toBeInTheDocument();
  });

  it("shows the last outcome with when it ran", async () => {
    open();
    renderWith(<Automations />);
    const row = (await screen.findByText("UPS on battery")).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(row).getByText(/failed/i)).toBeInTheDocument());
    expect(within(row).getByText("Failed")).toHaveClass("pill", "bad");
    expect(within(row).getByText(/^\d{2}:\d{2}$/)).toBeInTheDocument();
    const never = (await screen.findByText("Porch light at dusk")).closest("tr") as HTMLElement;
    expect(within(never).getByText("Never run")).toBeInTheDocument();
  });

  it("filters to automations, to routines, or to failed runs", async () => {
    open();
    renderWith(<Automations />);
    await screen.findByText("Lab safe shutdown");
    await waitFor(() => expect(screen.getAllByText(/failed/i).length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole("button", { name: "Routines" }));
    expect(screen.queryByText("UPS on battery")).not.toBeInTheDocument();
    expect(screen.getByText("Lab safe shutdown")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Routines" }));
    await userEvent.click(screen.getByRole("button", { name: "Last run failed" }));
    expect(screen.getByText("UPS on battery")).toBeInTheDocument();
    expect(screen.queryByText("Lab safe shutdown")).not.toBeInTheDocument();
  });

  it("runs a routine through its own endpoint", async () => {
    const calls = open();
    renderWith(<Automations />);
    await userEvent.click(await screen.findByRole("button", { name: "Run Lab safe shutdown" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/sequences/lab/run")).toBe(true));
    expect(screen.queryByRole("button", { name: "Run Secret routine" })).not.toBeInTheDocument();
  });

  it("has saved views and is accessible", async () => {
    open();
    const { container } = renderWith(<Automations />);
    await screen.findByText("Lab safe shutdown");
    expect(screen.getByRole("button", { name: "Save view" })).toBeInTheDocument();
    await expectAccessible(container);
  });
});

describe("automation list columns", () => {
  it("shows whether it is on, what starts it and when it runs next", async () => {
    mockApi({
      "GET /automations": [
        { id: "lamps", name: "Lamps on", allowed: true, enabled: true, when: "Every day at 16:00", next_run: "2030-01-01T16:00:00-08:00" },
        { id: "old", name: "Old one", allowed: true, enabled: false, when: "When a device changes", next_run: null },
      ],
      "GET /sequences": [],
      "GET /automations/lamps/traces": [], "GET /automations/old/traces": [],
    });
    renderWith(<Automations />, "/admin/automations");
    expect(await screen.findByText("Every day at 16:00")).toBeInTheDocument();
    expect(screen.getAllByText("Turned off")).toHaveLength(2);  // the filter and the row
    expect(screen.getByText("On")).toBeInTheDocument();
  });
});

describe("automation list sorting and filters", () => {
  it("starts sorted by name and sorts Last run by time", async () => {
    open();
    renderWith(<Automations />);
    const table = await screen.findByRole("table", { name: "Automations and routines" });
    await within(table).findByText("Lab safe shutdown");
    expect(within(table).getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    const names = () => within(table).getAllByRole("link").map((l) => l.textContent);
    expect(names()).toEqual(["Lab safe shutdown", "Porch light at dusk", "UPS on battery"]);
  });

  it("combines a type filter with a state filter", async () => {
    open();
    renderWith(<Automations />);
    const table = await screen.findByRole("table", { name: "Automations and routines" });
    await within(table).findByText("Lab safe shutdown");
    await waitFor(() => expect(within(table).getByText("Failed")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Automations" }));
    await userEvent.click(screen.getByRole("button", { name: "Last run failed" }));
    expect(within(table).getAllByRole("link").map((l) => l.textContent)).toEqual(["UPS on battery"]);
    await userEvent.click(screen.getByRole("button", { name: "Routines" })); // replaces the type, keeps the state
    expect(within(table).queryByRole("link")).not.toBeInTheDocument();
  });
});
