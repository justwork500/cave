import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, Route, Routes } from "react-router";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../test/axe";
import { ADMIN, mockApi, renderWith } from "../test/render";
import { Home } from "./Home";

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const device = (id: string, state: string) => ({ entity_id: id, name: id, area_id: "living", capability: "light", state,
                                                  attributes: {}, last_changed: null });

function page(extra: Record<string, unknown> = {}, done = true) {
  mockApi({
    "GET /summary": { mqtt: { status: "connected", entities: 12 }, unavailable: 1, failures_24h: 0 },
    "GET /states": [device("light.a", "on"), device("light.b", "off"), device("light.c", "unavailable")],
    "GET /areas": [{ id: "living" }],
    "GET /dashboards": done ? [{ id: "home" }, { id: "kids" }] : [{ id: "home" }],
    "GET /automations": [{ id: "a" }],
    "GET /users": done ? [{ id: "1" }, { id: "2" }] : [{ id: "1" }],
    "GET /screens": [{ id: "s", name: "Hall iPad", status: "approved", fingerprint: "AB" }],
    "GET /notifications": [],
    ...extra,
  });
  return renderWith(
    <Routes>
      <Route element={<Outlet context={ADMIN} />}>
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>,
  );
}

describe("overview", () => {
  it("shows the state of the house before anything else", async () => {
    page();
    const status = await screen.findByRole("region", { name: "Status" });
    expect(await within(status).findByText("MQTT broker")).toBeInTheDocument();
    expect(within(status).getByText("Connected")).toBeInTheDocument();
    expect(await within(status).findByText("2 of 3")).toBeInTheDocument();
    expect(within(status).getByText("0")).toBeInTheDocument();
  });

  it("flags a broker that isn't connected", async () => {
    page({ "GET /summary": { mqtt: { status: "disconnected", entities: 0 }, unavailable: 0, failures_24h: 2 } });
    const status = await screen.findByRole("region", { name: "Status" });
    expect(await within(status).findByText("Disconnected")).toBeInTheDocument();
    expect(within(status).getByText("2")).toBeInTheDocument();
  });

  it("collapses the setup steps once they are all done", async () => {
    page();
    expect(await screen.findByText(/Setup complete/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Setup steps" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show steps" }));
    expect(screen.getByRole("list", { name: "Setup steps" })).toBeInTheDocument();
    expect(localStorage.getItem("cave.overview.setup")).toBe("open");
    await userEvent.click(screen.getByRole("button", { name: "Hide steps" }));
    expect(screen.queryByRole("list", { name: "Setup steps" })).not.toBeInTheDocument();
    expect(localStorage.getItem("cave.overview.setup")).toBe("closed");
  });

  it("remembers that you opened them", async () => {
    localStorage.setItem("cave.overview.setup", "open");
    page();
    expect(await screen.findByRole("list", { name: "Setup steps" })).toBeInTheDocument();
  });

  it("keeps the steps open while some are still to do", async () => {
    page({}, false);
    expect(await screen.findByRole("list", { name: "Setup steps" })).toBeInTheDocument();
    expect(screen.queryByText(/Setup complete/)).not.toBeInTheDocument();
  });

  it("is accessible", async () => {
    const { container } = page();
    await screen.findByRole("region", { name: "Status" });
    await expectAccessible(container);
  });
});
