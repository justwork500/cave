import {
  Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger,
  OverlayDrawer,
} from "@fluentui/react-components";
import { DismissRegular, LockClosedRegular, NavigationRegular, PersonRegular } from "@fluentui/react-icons";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { api } from "../../api/client";
import type { Item, Me } from "../../api/types";
import { useFolded, useLive } from "../live";
import { save as savePref, useTheme } from "../prefs";
import { type Area, areaOf, areasFor, dashboardPath } from "../nav";
import { Bell } from "./Bell";
import { CommandPalette } from "./CommandPalette";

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

/** The links in the middle of the bar: the six areas in the admin center, the dashboards in the Home app. */
function BarLinks({ areas, current, admin }: { areas: Area[]; current: Area | undefined; admin: boolean }) {
  if (admin) {
    return (
      <nav aria-label="Areas" className="bar-nav">
        {areas.map((a) => (
          <Link key={a.id} to={a.items[0]?.path ?? "/admin"} aria-current={a === current ? "page" : undefined}
                className={a === current ? "active" : undefined}>
            {a.title}
          </Link>
        ))}
      </nav>
    );
  }
  return <nav aria-label="Dashboards" className="bar-nav"><DashboardLinks /></nav>;
}

/** The top bar. In the admin center: areas, Home switch. In the Home app: dashboards, and Manage if you have a console section. */
export function MenuBar({ me }: { me: Me }) {
  const narrow = useFolded();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const areas = areasFor(me.sections);
  const admin = areas.length > 0 && (pathname === "/admin" || pathname.startsWith("/admin/"));
  const current = areaOf(areas, pathname);
  const home = (
    <Link to="/" className="brand" aria-label="CAVE home">
      <Mark />
      <span>CAVE</span>
    </Link>
  );
  const mode = areas.length > 0 && (
    <Link className="mode-link" to={admin ? "/" : "/admin"}>{admin ? "Home" : "Manage"}</Link>
  );

  if (narrow) {
    return (
      <header className="topbar">
        {home}
        <CommandPalette me={me} compact />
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
            <nav aria-label="Main" className="nav">
              {admin ? (
                areas.map((a) => (
                  <div key={a.id} className="nav-group">
                    <p className="nav-label">{a.title}</p>
                    <ul>
                      {a.items.map((i) => (
                        <li key={i.path}>
                          <NavLink to={i.path} end={i.path === "/admin"} onClick={() => setOpen(false)}>{i.title}</NavLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              ) : (
                <div className="nav-group"><p className="nav-label">Dashboards</p><div className="nav-list"><DashboardLinks onGo={() => setOpen(false)} /></div></div>
              )}
              {mode && <div className="nav-group" onClick={() => setOpen(false)}>{mode}</div>}
            </nav>
            {me.kind !== "screen" && <div className="sidebar-foot"><UserMenu me={me} /></div>}
          </DrawerBody>
        </OverlayDrawer>
      </header>
    );
  }

  return (
    <header className="topbar wide">
      {home}
      <BarLinks areas={areas} current={current} admin={admin} />
      <div className="bar-end">
        <CommandPalette me={me} />
        {mode}
        <Bell />
        {me.kind !== "screen" && <UserMenu me={me} />}
      </div>
    </header>
  );
}
