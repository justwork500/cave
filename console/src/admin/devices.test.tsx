import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../test/axe";
import { mockApi, renderWith } from "../test/render";
import { Devices } from "./Devices";

afterEach(() => vi.unstubAllGlobals());

const LAMP = { entity_id: "light.living_ceiling", name: "Ceiling light", area_id: "living", capability: "light",
               state: "on", attributes: {}, last_changed: "2026-12-14T07:12:00Z", integration: "kasa" };
const SENSOR = { entity_id: "sensor.ups_runtime", name: "UPS runtime", area_id: null, capability: "sensor",
                 state: "46", attributes: { unit: "min" }, last_changed: null, integration: "mqtt" };
const LOCKED = { entity_id: "cover.garage_door", name: "Garage door", area_id: null, restricted: true };

function open(used: unknown = []) {
  return mockApi({
    "GET /states": [LAMP, SENSOR, LOCKED],
    "GET /areas": [{ id: "living", name: "Living room", floor: null }],
    "GET /entities/light.living_ceiling/used-by": used,
    "PATCH /entities/light.living_ceiling": { ok: true },
  });
}

describe("devices list", () => {
  it("shows the entity ID and integration for admins", async () => {
    open();
    renderWith(<Devices />);
    await screen.findByText("UPS runtime");
    const table = screen.getByRole("table", { name: "Devices" });
    expect(within(table).getByText("light.living_ceiling")).toBeInTheDocument();
    expect(within(table).getByText("Kasa")).toBeInTheDocument();
    expect(within(table).getByText("MQTT")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Entity ID" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Integration" })).toBeInTheDocument();
  });

  it("has a column picker and a saved-view button", async () => {
    open();
    renderWith(<Devices />);
    expect(await screen.findByRole("button", { name: "Columns" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save view" })).toBeInTheDocument();
  });

  it("filters by integration", async () => {
    open();
    renderWith(<Devices />);
    await userEvent.click(await screen.findByRole("button", { name: "Kasa" }));
    expect(screen.queryByText("UPS runtime")).not.toBeInTheDocument();
    expect(screen.getByText("Ceiling light")).toBeInTheDocument();
  });

  it("opens the drawer with Enter on a row", async () => {
    open();
    renderWith(<Devices />);
    const row = (await screen.findByText("Ceiling light")).closest("tr") as HTMLElement;
    row.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Ceiling light" })).toBeInTheDocument();
  });
});

describe("device drawer", () => {
  async function drawer(used: unknown = []) {
    open(used);
    const view = renderWith(<Devices />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    return view;
  }

  it("shows the details on the first tab", async () => {
    await drawer();
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("light.living_ceiling")).toBeInTheDocument();
    expect(within(panel).getByText("Kasa")).toBeInTheDocument();
    expect(within(panel).getByRole("tab", { name: "Details", selected: true })).toBeInTheDocument();
  });

  it("saves a new name and room", async () => {
    const calls = open();
    renderWith(<Devices />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    const name = await screen.findByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Main light");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual(
      { name: "Main light", area_id: "living" }));
  });

  it("lists what uses the device, with links to each", async () => {
    await drawer([
      { kind: "automation", id: "porch-at-dusk", name: "Porch light at dusk" },
      { kind: "sequence", id: "good_night", name: "Good night" },
      { kind: "dashboard", id: "home", name: "Home" },
    ]);
    await userEvent.click(await screen.findByRole("tab", { name: "Used by" }));
    expect(await screen.findByRole("link", { name: "Porch light at dusk" }))
      .toHaveAttribute("href", "/admin/automations/automations/porch-at-dusk");
    expect(screen.getByRole("link", { name: "Good night" })).toHaveAttribute("href", "/admin/automations/sequences/good_night");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/admin/dashboards/home");
  });

  it("says so when nothing uses the device", async () => {
    await drawer([]);
    await userEvent.click(await screen.findByRole("tab", { name: "Used by" }));
    expect(await screen.findByText("No automations, routines or dashboards use this device yet.")).toBeInTheDocument();
  });

  it("is accessible", async () => {
    await drawer();
    await expectAccessible(await screen.findByRole("dialog"));
  });
});
