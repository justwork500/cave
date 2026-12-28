import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderWith } from "../test/render";
import { AboutCave, uptimeText } from "./About";
import { Dashboards, withTitle } from "./Dashboards";
import { Groups } from "./Groups";

vi.mock("../editor/monaco", () => ({ loadMonaco: () => new Promise(() => undefined) }));

describe("renaming", () => {
  it("changes only the dashboard title and keeps comments", () => {
    const out = withTitle("# mine\ndashboard:\n  title: Gate\n  views: []\n", "Front gate");
    expect(out).toContain("# mine");
    expect(out).toContain("title: Front gate");
  });

  it("renames a dashboard from the list through its saved file", async () => {
    const calls = mockApi({
      "GET /dashboards": [{ id: "gate", name: "Gate", allowed: true }],
      "GET /dashboards/gate": { name: "Gate", yaml: "dashboard:\n  title: Gate\n" },
      "PUT /dashboards/gate": {},
    });
    renderWith(<Routes><Route path="/admin/dashboards" element={<Dashboards />} /></Routes>, "/admin/dashboards");
    await userEvent.click(await screen.findByRole("button", { name: "Rename Gate" }));
    const box = await screen.findByRole("textbox", { name: "Name" });
    await userEvent.clear(box);
    await userEvent.type(box, "Front gate");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual(
      { yaml: "dashboard:\n  title: Front gate\n" }));
  });

  it("renames a group", async () => {
    const calls = mockApi({
      "GET /groups": [{ id: "g1", name: "Kids", members: [] }], "GET /users": [], "PATCH /groups/g1": {},
    });
    renderWith(<Routes><Route path="/admin/groups" element={<Groups />} /></Routes>, "/admin/groups");
    await userEvent.click(await screen.findByRole("button", { name: "Rename Kids" }));
    const box = await screen.findByRole("textbox", { name: "Name" });
    await userEvent.clear(box);
    await userEvent.type(box, "Children");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Children" }));
  });
});

describe("about", () => {
  it("shows what is running and how to back up", async () => {
    mockApi({ "GET /system/mqtt": { status: "connected", broker: "mqtt:1883", last_error: null, entities: 7 }, "GET /system/about": { version: "0.1.0", build: "7a0f6e9 (2026-12-27)", started_at: "2026-12-14T08:00:00Z", timezone: "America/Los_Angeles",
                                     server_time: "2026-12-14T15:00:00-08:00", uptime_seconds: 90000,
                                     database_bytes: 2_500_000, devices: 12, people: 3, groups: 1, wall_tablets: 2,
                                     config_errors: 0 } });
    renderWith(<AboutCave />, "/admin/system/about");
    expect(await screen.findByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText("7a0f6e9 (2026-12-27)")).toBeInTheDocument();
    expect(screen.getByText("2.4 MB")).toBeInTheDocument();
    expect(screen.getByText(/America\/Los_Angeles/)).toBeInTheDocument();
    expect(screen.getByText(/deploy\/backup.sh/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download backup" })).toHaveAttribute("href", "/api/v1/system/backup");
    expect(await screen.findByText(/Connected \(mqtt:1883, 7 devices\)/)).toBeInTheDocument();
    expect(uptimeText(90000)).toBe("1 day, 1 h");
  });
});
