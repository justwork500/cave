import { LockClosedRegular, WarningRegular } from "@fluentui/react-icons";
import { useMutation } from "@tanstack/react-query";
import { api, message } from "../api/client";
import type { EntityView } from "../api/types";
import { Controls } from "./controls";
import { isFull, isMissing, roomText, stateText, useLiveState } from "./entity";
import { CardIcon } from "./look";

/** One device: the state in big type. Locked devices show only that they exist. */
const ACTIVE = new Set(["on", "open", "opening", "unlocked"]);

export function Tile({ entity, label, icon, tapAction = "none", row = false, section }: {
  entity: EntityView;
  /** Shown instead of the device's name, on this tile only. */
  label?: string | null;
  icon?: string | null;
  tapAction?: "toggle" | "none";
  row?: boolean;
  /** The section it sits in: its room isn't repeated when the section is that room. */
  section?: string;
}) {
  const { state, attributes } = useLiveState(entity);
  const toggle = useMutation({
    mutationFn: () => api.post(`/entities/${encodeURIComponent(entity.entity_id)}/commands/toggle`),
  });
  const cls = `tile${row ? " row" : ""}`;
  const roomName = roomText(entity.area_id);
  const room = section && roomName.toLowerCase() === section.toLowerCase() ? "" : roomName;
  const name = <span className="tile-name"><CardIcon name={icon} />{label || entity.name}</span>;

  if (isMissing(entity)) {
    return (
      <div className={`${cls} locked`}>
        {name}
        <span className="tile-state">
          <WarningRegular aria-hidden /> Device not found
        </span>
      </div>
    );
  }

  if (!isFull(entity)) {
    return (
      <div className={`${cls} locked`}>
        {name}
        {room && <span className="tile-room">{room}</span>}
        <span className="tile-state">
          <LockClosedRegular aria-hidden /> Restricted
        </span>
      </div>
    );
  }

  const body = (
    <>
      {name}
      {room && <span className="tile-room">{room}</span>}
      <span className="tile-state">{stateText(state, attributes)}</span>
      {toggle.isError && (
        <span className="tile-error" role="alert">
          {message(toggle.error)}
        </span>
      )}
    </>
  );
  const withControls = ["media_player", "number", "select"].includes(entity.capability);
  const dimmable = entity.capability === "light" && typeof attributes.brightness === "number";
  const on = ACTIVE.has(state ?? "");
  const look = `${cls}${on ? " on" : ""}${state === "unavailable" ? " unavailable" : ""}`;
  if (tapAction !== "toggle" || withControls) {
    return (
      <div className={look}>
        {body}
        {withControls && <Controls entity={entity} />}
      </div>
    );
  }
  const button = (
    <button
      type="button"
      className={look}
      aria-pressed={on}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate()}
    >
      {body}
      <span className="switch" aria-hidden="true" />
    </button>
  );
  // A slider never sits inside the toggle button: it goes beneath it.
  if (dimmable) return <div className="tile-stack">{button}<Controls entity={entity} /></div>;
  return button;
}

export function Entities({ entities, label, icon }: {
  entities: EntityView[];
  label?: string | null;
  icon?: string | null;
}) {
  return (
    <ul className="entities" aria-label={label || undefined}>
      {(label || icon) && <li className="entities-title" aria-hidden="true"><CardIcon name={icon} />{label}</li>}
      {entities.map((e) => (
        <li key={e.entity_id}>
          <Tile entity={e} row />
        </li>
      ))}
    </ul>
  );
}
