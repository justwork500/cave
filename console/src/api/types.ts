/** The API shapes the console uses. Mirrors core/cave/api. */

export type Role = "admin" | "operator" | "household" | "guest" | "auditor";

export interface Me {
  kind: "user" | "token" | "screen";
  id: string;
  username: string | null;
  display_name: string;
  role: Role | null;
  has_totp: boolean;
  sections: string[];
  features?: string[];
}

export interface FullEntity {
  entity_id: string;
  name: string;
  area_id: string | null;
  capability: string;
  state: string | null;
  attributes: Record<string, unknown>;
  last_changed: string | null;
  /** Which integration owns it, such as "kasa". Sent only to people with the Devices section. */
  integration?: string | null;
  restricted?: undefined;
}

export interface RestrictedEntity {
  entity_id: string;
  name: string;
  area_id: string | null;
  restricted: true;
}

/** A device a dashboard names that CAVE no longer knows (removed, or its integration isn't set up). */
export interface MissingEntity {
  entity_id: string;
  name: string;
  area_id: string | null;
  missing: true;
  restricted?: undefined;
}

export type EntityView = FullEntity | RestrictedEntity | MissingEntity;

interface CardBase {
  w: number;
  h: number;
  icon?: string | null;
  color?: string | null;
}
export interface TileCard extends CardBase {
  type: "tile";
  entity: EntityView;
  label?: string | null;
  tap_action: "toggle" | "none";
  locked: boolean;
}
export interface GaugeCard extends CardBase {
  type: "gauge";
  entity: EntityView;
  label?: string | null;
  min: number;
  max: number;
  severity: Record<string, number> | null;
  locked: boolean;
}
export interface EntitiesCard extends CardBase {
  type: "entities";
  entities: EntityView[];
  label?: string | null;
}
export interface ButtonCard extends CardBase {
  type: "button";
  name: string;
  action: string | null;
  entity: string | null;
  command: string | null;
  confirm: boolean | null;
  allowed: boolean;
}
export interface MarkdownCard extends CardBase {
  type: "markdown";
  text: string;
}
export type Card = TileCard | GaugeCard | EntitiesCard | ButtonCard | MarkdownCard;

export interface DashboardView {
  slug: string;
  title: string;
  icon: string | null;
  views: { id: string; title: string; sections: { title: string; cards: Card[] }[] }[];
}

export interface Listed {
  id: string;
  name: string;
  allowed: boolean;
  /** Automations only, and only when you may open them. */
  enabled?: boolean;
  when?: string;
  next_run?: string | null;
}

export interface Item {
  id: string;
  kind: "dashboard" | "section" | "action" | "feature";
  name: string;
  allowed: boolean;
  /** Dashboards only: the file was deleted, but the item and its access settings remain. */
  missing?: boolean;
  status?: "enabled" | "disabled";
  visibility?: "show" | "hide" | "restrict";
  others_see?: "locked" | "none";
  network?: "anywhere" | "local";
  builtin?: boolean;
}

export interface Assignment {
  kind: "user" | "group" | "role" | "screen";
  id: string;
}

export interface Notification {
  id: number;
  title: string | null;
  message: string;
  source: string;
  created_at: string;
  read_at: string | null;
}

export interface Step {
  path: string;
  type: string;
  detail: string;
  started_at: string;
  result: "ok" | "skipped" | "failed" | "stopped" | "what_if";
  data: Record<string, unknown>;
}

export interface Trace {
  steps: Step[];
  outcome: "finished" | "stopped" | "failed" | "cancelled" | "conditions_not_met";
  variables: Record<string, unknown>;
  error: string | null;
}

export interface Summary {
  mqtt?: { status: string; entities: number };
  unavailable?: number;
  failures_24h?: number;
  screens_pending?: number;
}

export interface IntegrationInfo {
  domain: string;
  title: string;
  pairing: "none" | "password" | "key" | "pin" | "button";
  pairing_hint: string;
  devices: { device_id: string; host: string; model: string; name: string }[];
}

/** An automation, routine or dashboard that reads or controls a device (GET /entities/{id}/used-by). */
export interface UsedBy {
  kind: "automation" | "sequence" | "dashboard";
  id: string;
  name: string;
}

/** One recorded value change of a device (GET /entities/{id}/history). */
export interface HistoryRow {
  at: string;
  value: string;
  cause?: string | null;
  cause_name?: string | null;
}

export interface DeviceDetails {
  integration: string;
  device_id: string;
  host: string | null;
  model: string | null;
  name: string | null;
}

/** Who can control a device, and an optional preview as one person or tablet (GET /entities/{id}/access). */
export interface AccessInfo {
  items: {
    id: string;
    name: string;
    kind: "dashboard" | "section" | "action" | "feature";
    status: "enabled" | "disabled";
    visibility: "show" | "hide" | "restrict";
    network: "anywhere" | "local";
    assigned: { kind: "user" | "group" | "role" | "screen"; id: string; name: string }[];
  }[];
  preview: null | {
    who: string;
    where: "home" | "away";
    can_control: boolean;
    via: string[];
    blocked: { id: string; name: string; reason: string }[];
  };
}
