import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../../test/axe";
import { ADMIN, SAM, mockApi, renderWith, setNarrow } from "../../test/render";
import { CommandPalette } from "./CommandPalette";

afterEach(() => vi.unstubAllGlobals());

function Where() {
  const l = useLocation();
  return <output aria-label="Location">{l.pathname + l.search}</output>;
}

const DATA = {
  "GET /states": [
    { entity_id: "light.living_ceiling", name: "Ceiling light", area_id: null, capability: "light", state: "on",
      attributes: {}, last_changed: null, integration: "kasa" },
    { entity_id: "cover.garage_door", name: "Garage door", area_id: null, restricted: true },
  ],
  "GET /automations": [{ id: "porch-at-dusk", name: "Porch light at dusk", allowed: true }],
  "GET /sequences": [{ id: "lab_safe_shutdown", name: "Lab safe shutdown", allowed: true }],
  "GET /dashboards": [{ id: "garage", name: "Garage door control", allowed: true }],
  "GET /scripts": [{ file: "Stop-LabHosts.ps1", name: "Stop lab hosts", language: "ps1", last_outcome: null }],
  "GET /users": [{ id: "u1", username: "sam", display_name: "Sam Rivera", role: "household", enabled: true,
                   expires_at: null }],
  "GET /screens": [{ id: "s1", name: "Hall iPad", status: "approved", fingerprint: "", created_at: "" }],
};

function setup(me: object = ADMIN) {
  setNarrow(false);
  const calls = mockApi(DATA);
  const view = renderWith(<><CommandPalette me={me as never} /><Where /></>);
  return { calls, ...view };
}

const open = async () => {
  await userEvent.keyboard("{Control>}k{/Control}");
  // hidden: true skips the per-element style checks of a role query, which on a loaded CI runner took longer
  // than the wait on the first open in this file (the dialog was already on the page, only the query timed out)
  return screen.findByRole("combobox", { name: "Search CAVE", hidden: true }, { timeout: 5000 });
};
/** The dialog fades out first; opening again before it is gone finds the old one. */
const closed = () => waitFor(() => expect(screen.queryByRole("combobox", { name: "Search CAVE", hidden: true })).toBeNull());
const where = () => screen.getByRole("status", { name: "Location", hidden: true }).textContent;

describe("command palette", () => {
  it("opens with Ctrl K and closes with Escape", async () => {
    setup();
    await open();
    await userEvent.keyboard("{Escape}");
    await closed();
  });

  it("opens from the search button", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("combobox", { name: "Search CAVE" })).toBeInTheDocument();
  });

  it("opens with Cmd K too", async () => {
    setup();
    await userEvent.keyboard("{Meta>}k{/Meta}");
    expect(await screen.findByRole("combobox", { name: "Search CAVE" })).toBeInTheDocument();
  });

  it("offers pages and actions before you type", async () => {
    setup();
    await open();
    const list = screen.getByRole("listbox");
    expect(within(list).getByRole("option", { name: /Inbox/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Add device/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /New automation/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Open Test Center/ })).toBeInTheDocument();
  });

  it("finds a device by name and opens it in the Devices drawer", async () => {
    setup();
    const box = await open();
    await userEvent.type(box, "ceil");
    expect(await screen.findByRole("option", { name: /Ceiling light/ })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe("/admin/devices?open=light.living_ceiling");
    expect(screen.queryByRole("combobox", { name: "Search CAVE" })).not.toBeInTheDocument();
  });

  it("finds a device by its entity ID", async () => {
    setup();
    await userEvent.type(await open(), "living_ceiling");
    expect(await screen.findByRole("option", { name: /Ceiling light/ })).toBeInTheDocument();
  });

  it("leaves restricted devices out", async () => {
    setup();
    await userEvent.type(await open(), "garage");
    await screen.findByRole("option", { name: /Garage door control/ });
    expect(screen.queryByRole("option", { name: /^Garage door\b.*Device/ })).not.toBeInTheDocument();
  });

  it.each([
    ["automation", "dusk", "/admin/automations/automations/porch-at-dusk"],
    ["routine", "lab safe", "/admin/automations/sequences/lab_safe_shutdown"],
    ["dashboard", "garage door c", "/admin/dashboards/garage"],
    ["script", "lab hosts", "/admin/scripts/Stop-LabHosts.ps1"],
    ["person", "rivera", "/admin/users"],
    ["wall tablet", "hall", "/admin/screens"],
  ])("finds a %s and links to it", async (_kind, text, link) => {
    setup();
    await userEvent.type(await open(), text);
    await userEvent.click(await screen.findByRole("option", { name: new RegExp(text, "i") }));
    expect(where()).toBe(link);
  });

  it("moves with the arrow keys", async () => {
    setup();
    const box = await open();
    await userEvent.type(box, "o");
    const first = (await screen.findAllByRole("option"))[0] as HTMLElement;
    expect(box).toHaveAttribute("aria-activedescendant", first.id);
    await userEvent.keyboard("{ArrowDown}");
    const second = screen.getAllByRole("option")[1] as HTMLElement;
    expect(box).toHaveAttribute("aria-activedescendant", second.id);
    expect(second).toHaveAttribute("aria-selected", "true");
  });

  it("runs actions", async () => {
    setup();
    const box = await open();
    await userEvent.type(box, "add dev");
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe("/admin/devices?add=1");
  });

  it("says when nothing matches", async () => {
    setup();
    await userEvent.type(await open(), "zzzz");
    expect(await screen.findByText("Nothing matches “zzzz”.")).toBeInTheDocument();
  });

  it("only searches what your sections cover", async () => {
    const operator = { ...ADMIN, sections: ["section:devices"] };
    const { calls } = setup(operator);
    await userEvent.type(await open(), "o");
    await screen.findAllByRole("option");
    const paths = calls.map((c) => c.path);
    expect(paths).toContain("/states");
    for (const none of ["/users", "/screens", "/scripts", "/automations", "/sequences", "/dashboards"]) {
      expect(paths).not.toContain(none);
    }
    expect(screen.queryByRole("option", { name: /New automation/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /People/ })).not.toBeInTheDocument();
  });

  it("fetches nothing until it is opened", () => {
    const { calls } = setup();
    expect(calls).toEqual([]);
  });

  it("is absent for someone with no console section", async () => {
    setup(SAM);
    expect(screen.queryByRole("button", { name: "Search" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(screen.queryByRole("combobox", { name: "Search CAVE" })).not.toBeInTheDocument();
  });

  it("is accessible", async () => {
    setup();
    await userEvent.type(await open(), "o");
    await screen.findAllByRole("option");
    await expectAccessible(screen.getByRole("dialog"));
  });
});
