import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../test/axe";
import { Outlet, Route, Routes } from "react-router";
import { ADMIN, mockApi, renderWith } from "../test/render";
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
    "GET /entities/light.living_ceiling/history": [
      { at: "2026-12-14T07:12:00Z", value: "on", cause: "user:1", cause_name: "Alex" },
      { at: "2026-12-13T22:00:00Z", value: "off" },
    ],
    "GET /entities/light.living_ceiling/details": { integration: "kasa", device_id: "AA11BB", host: "10.10.2.5", model: "HS200", name: null },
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

  it("lists the recorded changes on the History tab", async () => {
    await drawer();
    await userEvent.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText("The last 14 days, newest first.")).toBeInTheDocument();
    expect(screen.getByText("on")).toBeInTheDocument();
    expect(screen.getByText("off")).toBeInTheDocument();
    expect(screen.getByText(/by Alex/)).toBeInTheDocument();
    expect(screen.getByText(/by the device or unknown/)).toBeInTheDocument();
  });

  it("shows the network address and hardware id", async () => {
    await drawer();
    expect(await screen.findByText("10.10.2.5")).toBeInTheDocument();
    expect(screen.getByText("AA11BB")).toBeInTheDocument();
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


/** The page inside the admin layout's context, so it knows which console sections you have. */
function asAdmin(me: object = ADMIN) {
  return renderWith(
    <Routes>
      <Route element={<Outlet context={me} />}>
        <Route path="*" element={<Devices />} />
      </Route>
    </Routes>,
  );
}

const KITCHEN = { id: "kitchen", name: "Kitchen", floor: null };
const KETTLE = { entity_id: "switch.kettle", name: "Kettle", area_id: "kitchen", capability: "switch", state: "off",
                 attributes: {}, last_changed: null, integration: "kasa" };

describe("access tab", () => {
  const ACCESS = {
    items: [
      { id: "dashboard:kids", name: "Kids", kind: "dashboard", status: "enabled", visibility: "restrict",
        network: "anywhere", assigned: [{ kind: "group", id: "kids", name: "Kids" }] },
      { id: "dashboard:garage", name: "Garage Door Control", kind: "dashboard", status: "disabled",
        visibility: "restrict", network: "local", assigned: [{ kind: "screen", id: "g", name: "Garage tablet" }] },
    ],
    preview: null,
  };

  function routes(extra: Record<string, unknown> = {}) {
    return mockApi({
      "GET /states": [LAMP],
      "GET /areas": [KITCHEN],
      "GET /entities/light.living_ceiling/used-by": [],
      "GET /entities/light.living_ceiling/access": ACCESS,
      "GET /users": [{ id: "u1", username: "sam", display_name: "Sam", role: "household", enabled: true,
                       expires_at: null }],
      "GET /screens": [{ id: "g", name: "Garage tablet", status: "approved", fingerprint: "", created_at: "" }],
      ...extra,
    });
  }

  it("is only there for people who can see both Devices and Users", async () => {
    routes();
    asAdmin({ ...ADMIN, sections: ["section:devices"] });
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    expect(await screen.findByRole("tab", { name: "Used by" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Access" })).not.toBeInTheDocument();
  });

  it("lists the dashboards and actions that grant control, and who they are for", async () => {
    routes();
    asAdmin();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    await userEvent.click(await screen.findByRole("tab", { name: "Access" }));
    expect(await screen.findByText("Garage Door Control")).toBeInTheDocument();
    expect(screen.getByText("Garage tablet")).toBeInTheDocument();
    expect(screen.getByText("Turned off")).toBeInTheDocument();
    expect(screen.getByText("Home network only")).toBeInTheDocument();
  });

  it("explains that admins can always control it when nothing holds it", async () => {
    routes({ "GET /entities/light.living_ceiling/access": { items: [], preview: null } });
    asAdmin();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    await userEvent.click(await screen.findByRole("tab", { name: "Access" }));
    expect(await screen.findByText(/No dashboard or action includes this device/)).toBeInTheDocument();
  });

  it("previews what a chosen person can do, and why not", async () => {
    const calls = routes();
    asAdmin();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    await userEvent.click(await screen.findByRole("tab", { name: "Access" }));
    await screen.findByText("Garage Door Control");
    const who = await screen.findByRole("combobox", { name: "Check what this person or tablet can do" });
    await screen.findByRole("option", { name: "Sam" });
    routes({ "GET /entities/light.living_ceiling/access": { ...ACCESS, preview: {
      who: "sam", where: "home", can_control: false, via: [],
      blocked: [{ id: "dashboard:kids", name: "Kids", reason: "They aren't assigned to it." }] } } });
    await userEvent.selectOptions(who, "user:u1");
    expect(await screen.findByText("Sam can't control this device.")).toBeInTheDocument();
    expect(screen.getByText(/They aren't assigned to it\./)).toBeInTheDocument();
    expect(calls.length).toBeGreaterThan(0);
  });

  it("previews a tablet away from home", async () => {
    routes();
    asAdmin();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Ceiling light" }));
    await userEvent.click(await screen.findByRole("tab", { name: "Access" }));
    await screen.findByRole("option", { name: "Garage tablet" });
    const calls = routes({ "GET /entities/light.living_ceiling/access": { ...ACCESS, preview: {
      who: "Garage tablet", where: "away", can_control: true, via: ["dashboard:garage"], blocked: [] } } });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Check what this person or tablet can do" }),
                                  "screen:g");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Where" }), "away");
    await waitFor(() => expect(calls.some((c) => c.query.includes("as=screen%3Ag") && c.query.includes("where=away")))
      .toBe(true));
    expect(await screen.findByText("Garage tablet can control this device, through Garage Door Control."))
      .toBeInTheDocument();
  });
});

describe("move to room", () => {
  const ROWS = [LAMP, KETTLE, LOCKED];
  function setup(patch: unknown = () => ({ ok: true })) {
    return mockApi({
      "GET /states": ROWS,
      "GET /areas": [{ id: "living", name: "Living room", floor: null }, KITCHEN],
      "PATCH /entities/light.living_ceiling": patch,
      "PATCH /entities/switch.kettle": patch,
    });
  }

  it("leaves restricted devices out of selection", async () => {
    setup();
    asAdmin();
    await screen.findByText("Garage door");
    expect(screen.getByRole("checkbox", { name: "Select Garage door" })).toBeDisabled();
  });

  it("moves the selected devices and offers to undo", async () => {
    const calls = setup();
    asAdmin();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Ceiling light" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Kettle" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Move to room" }), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText("Moved 2 devices to Kitchen.")).toBeInTheDocument();
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches.map((c) => [c.path, c.body])).toEqual([
      ["/entities/light.living_ceiling", { area_id: "kitchen" }],
      ["/entities/switch.kettle", { area_id: "kitchen" }],
    ]);
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(4));
    const back = calls.filter((c) => c.method === "PATCH").slice(2).map((c) => [c.path, c.body]);
    expect(back).toEqual([
      ["/entities/light.living_ceiling", { area_id: "living" }],
      ["/entities/switch.kettle", { area_id: "kitchen" }],
    ]);
  });

  it("can take devices out of a room", async () => {
    const calls = setup();
    asAdmin();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Kettle" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Move to room" }), "");
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText("Took 1 device out of its room.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ area_id: null });
  });

  it("says which devices couldn't move, and keeps the rest moved", async () => {
    setup((b: unknown) => {
      void b;
      return { ok: true };
    });
    mockApi({
      "GET /states": ROWS,
      "GET /areas": [{ id: "living", name: "Living room", floor: null }, KITCHEN],
      "GET /entities/light.living_ceiling/details": { integration: "kasa", device_id: "AA11BB", host: "10.10.2.5", model: "HS200", name: null },
    "PATCH /entities/light.living_ceiling": { ok: true },
      "PATCH /entities/switch.kettle": [403, { detail: "You can only rename devices you can control." }],
    });
    asAdmin();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Ceiling light" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Kettle" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Move to room" }), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText(/Moved 1 of 2 devices to Kitchen/)).toBeInTheDocument();
    expect(screen.getByText(/Couldn't move Kettle: You can only rename devices you can control\./)).toBeInTheDocument();
  });
});


describe("links from the search palette", () => {
  it("opens a device's drawer for ?open=", async () => {
    open();
    renderWith(<Devices />, "/admin/devices?open=light.living_ceiling");
    expect(await screen.findByRole("heading", { name: "Ceiling light" })).toBeInTheDocument();
  });

  it("opens the add-device panel for ?add=1", async () => {
    mockApi({ "GET /states": [], "GET /areas": [], "GET /integrations": [], "GET /kasa/devices": [] });
    renderWith(<Devices />, "/admin/devices?add=1");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("ignores ?open= for a device that is restricted or missing", async () => {
    open();
    renderWith(<Devices />, "/admin/devices?open=cover.garage_door");
    await screen.findByText("Garage door");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("add to dashboard", () => {
  const YAML = `dashboard:
  title: Kitchen
  views:
    - id: main
      title: Main
      sections:
        - title: Lights
          cards: []
`;

  it("puts the device on the chosen dashboard as a tile", async () => {
    const calls = mockApi({
      "GET /states": [KETTLE],
      "GET /areas": [KITCHEN],
      "GET /dashboards": [{ id: "kitchen", name: "Kitchen", allowed: true }],
      "GET /dashboards/kitchen": { id: "kitchen", name: "Kitchen", yaml: YAML },
      "PUT /dashboards/kitchen": { id: "kitchen", name: "Kitchen" },
      "GET /entities/switch.kettle/details": { integration: "kasa", device_id: "AA" },
    });
    asAdmin();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Kettle" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add to dashboard" }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Dashboard" }), "kitchen");
    expect(await screen.findByRole("option", { name: "Main · Lights" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add tile" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT")!;
    expect((put.body as { yaml: string }).yaml).toContain("entity: switch.kettle");
  });

  it("is hidden without the Dashboards section", async () => {
    mockApi({ "GET /states": [KETTLE], "GET /areas": [KITCHEN], "GET /entities/switch.kettle/details": {} });
    asAdmin({ ...ADMIN, sections: ["section:devices"] });
    await userEvent.click(await screen.findByRole("button", { name: "Edit Kettle" }));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Add to dashboard" })).not.toBeInTheDocument();
  });
});
