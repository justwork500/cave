import {
  Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger,
  OverlayDrawer, Tooltip,
} from "@fluentui/react-components";
import {
  BoardRegular, DismissRegular, LockClosedRegular, MailInboxRegular, MoreHorizontalRegular, NavigationRegular, PersonRegular,
  QuestionCircleRegular,
} from "@fluentui/react-icons";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { api } from "../../api/client";
import type { Item, Me } from "../../api/types";
import { useFolded, useLive, useNarrow } from "../live";
import { save as savePref, useTheme } from "../prefs";
import { type Area, areasFor, dashboardPath } from "../nav";
import { Bell, useUnread } from "./Bell";
import { CommandPalette } from "./CommandPalette";
import { HelpCenter } from "./HelpCenter";
import { iconFor } from "./icons";
import { Sidebar } from "./Sidebar";

export { dashboardPath } from "../nav";

async function signOut(live: ReturnType<typeof useLive>) {
  live?.stop(); // otherwise the server closing its socket redirects too, racing this one
  await api.post("/auth/logout").catch(() => undefined);
  location.assign("/login");
}

/** CAVE's mark: the mouth of a cave, an arch on its ground line. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="mark">
      <path d="M5 20V12.5a7 7 0 0 1 14 0V20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M2.5 20.5h19" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** Dashboards this person can see in the list: deleted files are left out, restricted ones show a lock. */
function useDashboards() {
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.get<Item[]>("/items") });
  return (items.data ?? []).filter((i) => i.kind === "dashboard" && !i.missing);
}

function DashboardLinks({ onGo }: { onGo?: () => void }) {
  return useDashboards().map((d) =>
    d.allowed ? (
      <NavLink key={d.id} to={dashboardPath(d.id)} end onClick={onGo}>{d.name}</NavLink>
    ) : (
      <span key={d.id} className="nav-locked" title="You don't have access to this dashboard">
        {d.name} <LockClosedRegular aria-label="restricted" />
      </span>
    ),
  );
}

function UserMenu({ me }: { me: Me }) {
  const live = useLive();
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Button className="user-button" appearance="subtle" icon={<PersonRegular />}>{me.display_name}</Button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem onClick={() => {
            setTheme(next);
            savePref("theme", next);
          }}>
            Switch to {next} theme
          </MenuItem>
          <MenuItem onClick={() => navigate("/profile")}>Profile and theme</MenuItem>
          <MenuItem onClick={() => void signOut(live)}>Sign out</MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** The Home app's menu, down the left: the dashboards this person can see, then the Inbox. */
function HomeSidebar({ rail, unread, onGo }: { rail: boolean; unread: number; onGo?: () => void }) {
  const dashboards = useDashboards();
  const entry = (key: string, link: ReactNode, name: string) => (
    <li key={key}>{rail ? <Tooltip content={name} relationship="label" positioning="after">{link as never}</Tooltip> : link}</li>
  );
  return (
    <nav aria-label="Main" className="side-nav">
      <div className="side-group">
        <p className="nav-label">Dashboards</p>
        <ul>
          {dashboards.map((d) =>
            d.allowed ? entry(d.id, (
              <NavLink to={dashboardPath(d.id)} end onClick={onGo} aria-label={rail ? d.name : undefined}>
                <span className="side-icon" aria-hidden="true"><BoardRegular /></span>
                {!rail && <span className="side-text">{d.name}</span>}
              </NavLink>
            ), d.name) : (
              <li key={d.id}>
                <span className="nav-locked side-locked" title="You don't have access to this dashboard">
                  <span className="side-icon" aria-hidden="true"><LockClosedRegular /></span>
                  {!rail && <span className="side-text" title="You don't have access to this dashboard">{d.name}</span>}
                  <span className="sr-only">{rail ? `${d.name}, restricted` : "restricted"}</span>
                </span>
              </li>
            ))}
        </ul>
      </div>
      <div className="side-group">
        <ul>
          {entry("inbox", (
            <NavLink to="/inbox" onClick={onGo} aria-label={rail ? "Inbox" : undefined}>
              <span className="side-icon" aria-hidden="true"><MailInboxRegular /></span>
              {!rail && <span className="side-text">Inbox</span>}
              {unread > 0 && <span className="side-count" aria-label={`${unread} unread`}>{unread}</span>}
            </NavLink>
          ), "Inbox")}
        </ul>
      </div>
    </nav>
  );
}

/** The four places an admin goes most, in a bar along the bottom of a phone; everything else is under More. */
const TABS = ["/admin", "/admin/devices", "/admin/automations", "/inbox"];
const TAB_LABEL: Record<string, string> = { "/admin/devices": "Devices", "/admin/automations": "Automate" };

function TabBar({ areas, onMore, unread }: { areas: Area[]; onMore: () => void; unread: number }) {
  const items = areas.flatMap((a) => a.items).filter((i) => TABS.includes(i.path));
  return (
    <nav aria-label="Quick links" className="tabbar">
      {items.map((i) => (
        <NavLink key={i.path} to={i.path} end={i.path === "/admin"}>
          <span className="side-icon" aria-hidden="true">{i.path === "/inbox" ? <MailInboxRegular /> : iconFor(i.path)}</span>
          <span>{TAB_LABEL[i.path] ?? i.title}</span>
          {i.path === "/inbox" && unread > 0 && <span className="side-count" aria-label={`${unread} unread`}>{unread}</span>}
        </NavLink>
      ))}
      <button type="button" onClick={onMore}>
        <span className="side-icon" aria-hidden="true"><MoreHorizontalRegular /></span>
        <span>More</span>
      </button>
    </nav>
  );
}

/** The top bar of the Home app: the household's dashboards in the middle, Manage for people with a console section. */
export function MenuBar({ me }: { me: Me }) {
  const phone = useNarrow();
  const rail = useFolded();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const { pathname } = useLocation();
  const unread = useUnread();
  const areas = areasFor(me.sections);
  const admin = areas.length > 0 && (pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/inbox");
  const home = (
    <Link to="/" className="brand" aria-label="CAVE home">
      <Mark />
      <span>CAVE</span>
    </Link>
  );
  const mode = areas.length > 0 && (
    <Link className="mode-link" to={admin ? "/" : "/admin"}>{admin ? "Home" : "Manage"}</Link>
  );
  const helpButton = (
    <Button appearance="subtle" icon={<QuestionCircleRegular />} aria-label="Help Center" onClick={() => setHelp(true)} />
  );

  if (phone) {
    return (
      <>
        <header className="topbar">
          {home}
          <CommandPalette me={me} compact />
          {helpButton}
          <Bell />
          <Button appearance="subtle" icon={<NavigationRegular />} aria-label="Menu" onClick={() => setOpen(true)} />
          <OverlayDrawer position="start" open={open} onOpenChange={(_, d) => setOpen(d.open)}>
            <DrawerHeader>
              <DrawerHeaderTitle action={<Button appearance="subtle" icon={<DismissRegular />} aria-label="Close menu"
                                                 onClick={() => setOpen(false)} />}>
                Menu
              </DrawerHeaderTitle>
            </DrawerHeader>
            <DrawerBody>
              {admin ? (
                <Sidebar areas={areas} rail={false} unread={unread} onGo={() => setOpen(false)} />
              ) : (
                <HomeSidebar rail={false} unread={unread} onGo={() => setOpen(false)} />
              )}
              {mode && <div className="nav-group" onClick={() => setOpen(false)}>{mode}</div>}
              {me.kind !== "screen" && <div className="sidebar-foot"><UserMenu me={me} /></div>}
            </DrawerBody>
          </OverlayDrawer>
        </header>
        {admin && <TabBar areas={areas} unread={unread} onMore={() => setOpen(true)} />}
        <HelpCenter open={help} onClose={() => setHelp(false)} />
      </>
    );
  }

  const end = (
    <div className="bar-end">
      <CommandPalette me={me} />
      {mode}
      {helpButton}
      <Bell />
      {me.kind !== "screen" && <UserMenu me={me} />}
    </div>
  );
  if (admin) {
    return (
      <>
        <aside className={rail ? "sidebar rail" : "sidebar"}>
          {home}
          <Sidebar areas={areas} rail={rail} unread={unread} />
        </aside>
        <header className="topbar wide admin-top">{end}</header>
        <HelpCenter open={help} onClose={() => setHelp(false)} />
      </>
    );
  }
  if (me.kind === "screen") {
    // a wall tablet shows one dashboard: no sidebar, big targets
    return (
      <>
        <header className="topbar wide">
          {home}
          <nav aria-label="Dashboards" className="bar-nav"><DashboardLinks /></nav>
          {end}
        </header>
        <HelpCenter open={help} onClose={() => setHelp(false)} />
      </>
    );
  }
  return (
    <>
      <aside className={rail ? "sidebar rail" : "sidebar"}>
        {home}
        <HomeSidebar rail={rail} unread={unread} />
      </aside>
      <header className="topbar wide admin-top">{end}</header>
      <HelpCenter open={help} onClose={() => setHelp(false)} />
    </>
  );
}
