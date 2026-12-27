/** Where things are: the top bar's areas, each with the admin pages it holds and the section each page needs. Routes live in AdminLayout. */

export interface NavItem {
  path: string;
  title: string;
  /** The console section it needs; null means any section. */
  section: string | null;
}

export interface Area {
  id: string;
  title: string;
  items: NavItem[];
}

export const AREAS: Area[] = [
  {
    id: "overview",
    title: "Overview",
    items: [
      { path: "/admin", title: "Overview", section: null },
      { path: "/inbox", title: "Inbox", section: null },
    ],
  },
  {
    id: "devices",
    title: "Devices",
    items: [{ path: "/admin/devices", title: "All devices", section: "section:devices" }],
  },
  {
    id: "dashboards",
    title: "Dashboards",
    items: [{ path: "/admin/dashboards", title: "All dashboards", section: "section:dashboards" }],
  },
  {
    id: "automations",
    title: "Automations",
    items: [
      { path: "/admin/automations", title: "Automations", section: "section:automations" },
      { path: "/admin/scripts", title: "Scripts", section: "section:scripts" },
      { path: "/admin/test-center", title: "Test Center", section: "section:automations" },
    ],
  },
  {
    id: "access",
    title: "Access",
    items: [
      { path: "/admin/users", title: "People", section: "section:users" },
      { path: "/admin/groups", title: "Groups", section: "section:users" },
      { path: "/admin/screens", title: "Wall tablets", section: "section:users" },
      { path: "/admin/access", title: "Who can use what", section: "section:users" },
      { path: "/admin/tokens", title: "API tokens", section: "section:users" },
    ],
  },
  {
    id: "system",
    title: "System",
    items: [
      { path: "/admin/system", title: "Network and certificate", section: "section:system" },
      { path: "/admin/system/about", title: "About this CAVE", section: "section:system" },
      { path: "/admin/audit", title: "Audit log", section: "section:audit" },
      { path: "/admin/signins", title: "Sign-in log", section: "section:signin_log" },
    ],
  },
];

/** The areas and pages this person can open. An area with no page they can open is left out. */
export function areasFor(sections: string[]): Area[] {
  return AREAS.map((a) => ({
    ...a,
    items: a.items.filter((i) => (i.section === null ? sections.length > 0 : sections.includes(i.section))),
  })).filter((a) => a.items.length > 0);
}

/** The area a path belongs to: the page with the longest matching path, so editors stay in their area. */
export function areaOf(areas: Area[], pathname: string): Area | undefined {
  let best: { area: Area; len: number } | undefined;
  for (const area of areas) {
    for (const i of area.items) {
      const hit = i.path === "/admin" ? pathname === "/admin" : pathname === i.path || pathname.startsWith(`${i.path}/`);
      if (hit && (!best || i.path.length > best.len)) best = { area, len: i.path.length };
    }
  }
  return best?.area;
}

export const dashboardPath = (id: string) => (id === "dashboard:home" ? "/" : `/d/${id.replace(/^dashboard:/, "")}`);
