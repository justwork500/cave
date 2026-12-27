import { Tooltip } from "@fluentui/react-components";
import { NavLink } from "react-router";
import type { Area } from "../nav";
import { iconFor } from "./icons";

/** The admin center's menu, down the left: each area is a labelled group of pages. On a tablet it folds to icons. */
export function Sidebar({ areas, rail, unread, onGo }: {
  areas: Area[];
  rail: boolean;
  unread: number;
  onGo?: () => void;
}) {
  return (
    <nav aria-label="Main" className="side-nav">
      {areas.map((a) => (
        <div key={a.id} className="side-group">
          {a.items.length > 1 || a.id !== "overview" ? <p className="nav-label">{a.title}</p> : null}
          <ul>
            {a.items.map((i) => {
              const link = (
                <NavLink to={i.path} end={i.path === "/admin"} onClick={onGo} aria-label={rail ? i.title : undefined}>
                  <span className="side-icon" aria-hidden="true">{iconFor(i.path)}</span>
                  {!rail && <span className="side-text">{i.title}</span>}
                  {i.path === "/inbox" && unread > 0 && (
                    <span className="side-count" aria-label={`${unread} unread`}>{unread}</span>
                  )}
                </NavLink>
              );
              return (
                <li key={i.path}>
                  {rail ? <Tooltip content={i.title} relationship="label" positioning="after">{link}</Tooltip> : link}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
