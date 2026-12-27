import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeContext } from "./prefs";
import { ADMIN, SAM, mockApi, renderWith, setNarrow } from "../test/render";
import { AppRoutes } from "./routes";

describe("routes", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows No access for an admin page you can't use", async () => {  // Review Focus 3
    setNarrow(false);
    mockApi({ "GET /me": SAM, "GET /items": [], "GET /notifications": [] });
    renderWith(<AppRoutes />, "/admin/users");
    expect(await screen.findByRole("heading", { name: "You don't have access to this" })).toBeInTheDocument();
  });

  it("lets an Admin into the console", async () => {
    setNarrow(false);
    mockApi({ "GET /me": ADMIN, "GET /items": [], "GET /notifications": [], "GET /summary": {} });
    renderWith(<AppRoutes />, "/admin");
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
  });

  it("sends signed-out people to setup or sign in", async () => {
    setNarrow(false);
    mockApi({ "GET /me": [401, { detail: "Sign in to continue." }], "GET /setup": { needed: true } });
    vi.stubGlobal("location", { ...window.location, pathname: "/login", search: "", assign: vi.fn() });
    renderWith(<AppRoutes />, "/");
    expect(await screen.findByRole("heading", { name: "Set up CAVE" })).toBeInTheDocument();
  });

  it("lists every area's pages in the sidebar", async () => {
    setNarrow(false);
    mockApi({ "GET /me": ADMIN, "GET /items": [], "GET /notifications": [], "GET /users": [], "GET /groups": [],
              "GET /screens": [], "GET /tokens": [] });
    renderWith(<AppRoutes />, "/admin/users");
    const side = await screen.findByRole("navigation", { name: "Main" });
    expect(within(side).getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Groups", "Wall tablets", "Who can use what", "API tokens", "All devices", "Inbox"]) {
      expect(within(side).getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("keeps the Home app free of admin navigation", async () => {
    setNarrow(false);
    mockApi({ "GET /me": SAM, "GET /items": [], "GET /notifications": [], "GET /dashboards/default": { slug: null } });
    renderWith(<AppRoutes />, "/");
    expect(await screen.findByRole("heading", { name: "No dashboards for you yet" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Areas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Manage" })).not.toBeInTheDocument();
  });

  it("gives a wall tablet the kiosk look, dark unless a theme was chosen on it", async () => {
    setNarrow(false);
    localStorage.removeItem("cave.theme");
    const tablet = { kind: "screen", id: "s1", username: null, display_name: "Hall", role: null, has_totp: false,
                     sections: [] };
    mockApi({ "GET /me": tablet, "GET /items": [], "GET /notifications": [], "GET /dashboards/default": { slug: null } });
    const setTheme = vi.fn();
    const { container } = renderWith(
      <ThemeContext.Provider value={{ theme: "light", setTheme }}><AppRoutes /></ThemeContext.Provider>, "/");
    await screen.findByRole("heading", { name: "No dashboards for you yet" });
    expect(container.querySelector(".app.kiosk")).not.toBeNull();
    expect(setTheme).toHaveBeenCalledWith("dark");
  });

  it("leaves a signed-in person's shell as it is", async () => {
    setNarrow(false);
    mockApi({ "GET /me": SAM, "GET /items": [], "GET /notifications": [], "GET /dashboards/default": { slug: null } });
    const { container } = renderWith(<AppRoutes />, "/");
    await screen.findByRole("heading", { name: "No dashboards for you yet" });
    expect(container.querySelector(".kiosk")).toBeNull();
  });
});
