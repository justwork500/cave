import { Spinner } from "@fluentui/react-components";
import { type ComponentType, type ReactNode, Suspense, lazy } from "react";
import { NavLink, Outlet, useLocation, useOutletContext } from "react-router";
import { useFolded } from "../app/live";
import { areaOf, areasFor } from "../app/nav";
import type { Me } from "../api/types";
import { NoAccess } from "../pages/NoAccess";

/** Admin pages load on demand, so wall tablets and household members never download them. */
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(async () => ({ default: (await load())[name] }));
}
const Access = page(() => import("./Access"), "Access");
const AutomationEditor = page(() => import("./Automations"), "AutomationEditor");
const Automations = page(() => import("./Automations"), "Automations");
const DashboardEditor = page(() => import("./Dashboards"), "DashboardEditor");
const Dashboards = page(() => import("./Dashboards"), "Dashboards");
const Audit = page(() => import("./Logs"), "Audit");
const SignIns = page(() => import("./Logs"), "SignIns");
const Devices = page(() => import("./Devices"), "Devices");
const Groups = page(() => import("./Groups"), "Groups");
const Home = page(() => import("./Home"), "Home");
const ScriptEditor = page(() => import("./Scripts"), "ScriptEditor");
const Scripts = page(() => import("./Scripts"), "Scripts");
const Screens = page(() => import("./Screens"), "Screens");
const AboutCave = page(() => import("./About"), "AboutCave");
const System = page(() => import("./System"), "System");
const TestCenter = page(() => import("./TestCenter"), "TestCenter");
const Tokens = page(() => import("./Tokens"), "Tokens");
const Users = page(() => import("./Users"), "Users");

/** Every admin page, the section it needs, and what it shows. null means any console section. */
export const ADMIN_PAGES: { path: string; title: string; section: string | null; element: ReactNode; inNav?: false }[] = [
  { path: "", title: "Home", section: null, element: <Home /> },
  { path: "devices", title: "Devices", section: "section:devices", element: <Devices /> },
  { path: "users", title: "Users", section: "section:users", element: <Users /> },
  { path: "groups", title: "Groups", section: "section:users", element: <Groups /> },
  { path: "screens", title: "Screens", section: "section:users", element: <Screens /> },
  { path: "access", title: "Access", section: "section:users", element: <Access /> },
  { path: "tokens", title: "API tokens", section: "section:users", element: <Tokens /> },
  { path: "automations", title: "Automations", section: "section:automations", element: <Automations /> },
  { path: "automations/new", title: "New automation", section: "section:automations", element: <AutomationEditor />,
    inNav: false },
  { path: "automations/:kinds/:id", title: "Automation", section: "section:automations", element: <AutomationEditor />,
    inNav: false },
  { path: "test-center", title: "Test Center", section: "section:automations", element: <TestCenter />, inNav: false },
  { path: "scripts", title: "Scripts", section: "section:scripts", element: <Scripts /> },
  { path: "scripts/:file", title: "Script", section: "section:scripts", element: <ScriptEditor />, inNav: false },
  { path: "dashboards", title: "Dashboards", section: "section:dashboards", element: <Dashboards /> },
  { path: "dashboards/:slug", title: "Dashboard", section: "section:dashboards", element: <DashboardEditor />,
    inNav: false },
  // shortcut: no General page in Phase 1; time zone comes from the host
  { path: "system/about", title: "About", section: "section:system", element: <AboutCave /> },
  { path: "system", title: "System", section: "section:system", element: <System /> },
  { path: "audit", title: "Audit log", section: "section:audit", element: <Audit /> },
  { path: "signins", title: "Sign-in log", section: "section:signin_log", element: <SignIns /> },
];

export const useMe = () => useOutletContext<Me>();

export function Guard({ section, children }: { section: string | null; children: ReactNode }) {
  const me = useMe();
  const ok = section === null ? me.sections.length > 0 : me.sections.includes(section);
  return ok ? children : <NoAccess />;
}

/** The pages of the current area, down the left; an area with one page has none. Phones use the menu sheet instead. */
function SubNav({ me }: { me: Me }) {
  const folded = useFolded();
  const areas = areasFor(me.sections);
  const area = areaOf(areas, useLocation().pathname);
  if (folded || !area || area.items.length < 2) return null;
  return (
    <nav aria-label={area.title} className="subnav">
      <p className="nav-label">{area.title}</p>
      <ul>
        {area.items.map((i) => (
          <li key={i.path}><NavLink to={i.path} end={i.path === "/admin"}>{i.title}</NavLink></li>
        ))}
      </ul>
    </nav>
  );
}

export function AdminLayout() {
  const me = useMe();
  if (me.sections.length === 0) return <NoAccess />;
  return (
    <div className="admin-shell">
      <SubNav me={me} />
      <div className="admin-body">
        <Suspense fallback={<Spinner label="Loading…" />}>
          <Outlet context={me} />
        </Suspense>
      </div>
    </div>
  );  // the top bar (MenuBar) lists the areas and SubNav the pages, from app/nav.ts
}
