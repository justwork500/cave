import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectAccessible } from "../../test/axe";
import { ADMIN, SAM, mockApi, renderWith, setNarrow } from "../../test/render";
import { MenuBar } from "./MenuBar";
import { LiveContext } from "../live";
import type { NotificationEvent } from "../../api/ws";

function fakeLive() {
  let push: ((e: NotificationEvent) => void) | undefined;
  return {
    feed: { onState: () => () => undefined, stop: vi.fn(), onNotification: (cb: (e: NotificationEvent) => void) => {
      push = cb;
      return () => undefined;
    } },
    push: (e: NotificationEvent) => push?.(e),
  };
}

function bar(me: object, path = "/") {
  const live = fakeLive();
  const calls = mockApi({
    "GET /items": [{ id: "dashboard:home", kind: "dashboard", name: "Home", allowed: true },
                 { id: "dashboard:lab", kind: "dashboard", name: "Lab", allowed: false },
                 { id: "dashboard:gate", kind: "dashboard", name: "Gate", allowed: true, missing: true }],
    "GET /notifications": [],
    "POST /auth/logout": [204, undefined],
  });
  const view = renderWith(
    <LiveContext.Provider value={live.feed as never}>
      <MenuBar me={me as never} />
    </LiveContext.Provider>,
    path,
  );
  return { ...view, live, calls };
}

describe("top bar", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("has no Manage link or admin areas for a household member", async () => {  // Review Focus 3
    setNarrow(false);
    const { container } = bar(SAM);
    expect(await screen.findByRole("link", { name: "CAVE home" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Manage" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
    await expectAccessible(container);
  });

  it("hides the account menu on a wall tablet", async () => {
    setNarrow(false);
    bar({ ...SAM, kind: "screen", display_name: "Hall iPad" });
    expect(await screen.findByRole("link", { name: "CAVE home" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hall iPad" })).not.toBeInTheDocument();
  });

  it("shows dashboards in the Home app, with a Manage link for admins", async () => {
    setNarrow(false);
    bar(ADMIN);
    expect(await screen.findByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/admin");
    expect(screen.queryByRole("link", { name: "Devices" })).not.toBeInTheDocument();
  });

  it("shows every page in a sidebar and a Home link in the admin center", async () => {
    setNarrow(false);
    bar(ADMIN, "/admin/users");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const names = Array.from(nav.querySelectorAll("a")).map((a) => a.textContent);
    expect(names.slice(0, 4)).toEqual(["Overview", "Inbox", "All devices", "All dashboards"]);
    expect(names).toContain("Who can use what");
    expect(screen.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "People" })).toHaveAttribute("href", "/admin/users");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
  });

  it("leaves out dashboards whose file was deleted, and marks restricted ones", async () => {
    setNarrow(false);
    bar(ADMIN);
    expect(await screen.findByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(screen.queryByText("Gate")).not.toBeInTheDocument();
    expect(screen.getByText("Lab")).toHaveAttribute("title", "You don't have access to this dashboard");
  });

  it("lists dashboards and the Inbox down the left in the Home app", async () => {
    setNarrow(false);
    bar(SAM);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(await within(nav).findByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(within(nav).getByRole("link", { name: "Inbox" })).toHaveAttribute("href", "/inbox");
  });

  it("keeps a wall tablet's top bar, with no sidebar", async () => {
    setNarrow(false);
    bar({ ...SAM, kind: "screen" });
    expect(await screen.findByRole("navigation", { name: "Dashboards" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });

  it("counts new notifications live", async () => {
    setNarrow(false);
    const { live } = bar(SAM);
    const bell = await screen.findByRole("button", { name: "Notifications" });
    act(() => live.push({ id: 1, title: "Power", message: "UPS on battery" }));
    expect(await screen.findByRole("button", { name: "Notifications, 1 unread" })).toBeInTheDocument();
    expect(bell).toBeInTheDocument();
  });

  it("folds into one menu button on a phone, listing every area and page", async () => {  // Review Focus 5
    setNarrow(true);
    bar(ADMIN, "/admin");
    const menu = await screen.findByRole("button", { name: "Menu" });
    expect(screen.queryByRole("link", { name: "People" })).not.toBeInTheDocument();
    await userEvent.click(menu);
    expect(await screen.findByRole("link", { name: "People" })).toHaveAttribute("href", "/admin/users");
    expect(screen.getByRole("link", { name: "Test Center" })).toBeInTheDocument();
  });

  it("stops the live feed before signing out, so its closing socket can't redirect mid-sign-in", async () => {
    setNarrow(false);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const { live, calls } = bar(SAM);
    await userEvent.click(await screen.findByRole("button", { name: "Sam" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/login"));
    expect(live.feed.stop).toHaveBeenCalled();
    expect(calls.some((c) => c.path === "/auth/logout")).toBe(true);
  });
});
