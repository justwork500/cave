import { Hint } from "../app/shell/Hint";
import {
  Button, DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle, Field, Input, MessageBar, MessageBarActions,
  MessageBarBody, OverlayDrawer, Select, Spinner, Switch, Tab, TabList,
} from "@fluentui/react-components";
import { DeleteRegular, EditRegular, LockClosedRegular } from "@fluentui/react-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router";
import { api, message } from "../api/client";
import type { AccessInfo, DeviceDetails, EntityView, FullEntity, HistoryRow, Me, UsedBy } from "../api/types";
import { SWITCHABLE, isFull, stateText, useLiveState } from "../cards/entity";
import { AddDevice } from "./AddDevice";
import { AddToDashboard } from "./AddToDashboard";
import { DataTable, ErrorBar, Page, RenameDialog, when } from "./Page";

interface Area {
  id: string;
  name: string;
  floor: string | null;
}

/** The device's live state, with an on/off switch when it's a device that has one and is answering. */
function DeviceState({ entity }: { entity: FullEntity }) {
  const { state, attributes } = useLiveState(entity);
  const power = useMutation({
    mutationFn: (command: string) => api.post(`/entities/${encodeURIComponent(entity.entity_id)}/commands/${command}`),
  });
  const text = stateText(state, attributes);
  if (!SWITCHABLE.has(entity.capability) || (state !== "on" && state !== "off")) return text;
  return (
    <>
      <Switch
        className="device-switch"
        label={text}
        aria-label={`${entity.name} power`}
        checked={state === "on"}
        disabled={power.isPending}
        onChange={(_, d) => power.mutate(d.checked ? "turn_on" : "turn_off")}
      />
      {power.isError && <span className="tile-error" role="alert">{message(power.error)}</span>}
    </>
  );
}

const INTEGRATIONS: Record<string, string> = {
  kasa: "Kasa", mqtt: "MQTT", shelly: "Shelly", wled: "WLED", hue: "Hue", fully: "Fully Kiosk",
};
const integrationName = (id: string | null | undefined) => (id ? (INTEGRATIONS[id] ?? id) : "");

const USED_PATH: Record<UsedBy["kind"], (id: string) => string> = {
  automation: (id) => `/admin/automations/automations/${encodeURIComponent(id)}`,
  sequence: (id) => `/admin/automations/sequences/${encodeURIComponent(id)}`,
  dashboard: (id) => `/admin/dashboards/${encodeURIComponent(id)}`,
};
const USED_KIND: Record<UsedBy["kind"], string> = { automation: "Automation", sequence: "Routine", dashboard: "Dashboard" };

function UsedByList({ entity }: { entity: FullEntity }) {
  const used = useQuery({
    queryKey: ["used-by", entity.entity_id],
    queryFn: () => api.get<UsedBy[]>(`/entities/${encodeURIComponent(entity.entity_id)}/used-by`),
  });
  if (used.isPending) return <Spinner label="Loading…" />;
  if (used.isError) return <ErrorBar error={used.error} />;
  if (used.data.length === 0) return <p className="muted">No automations, routines or dashboards use this device yet.</p>;
  return (
    <ul className="found">
      {used.data.map((u) => (
        <li key={`${u.kind}:${u.id}`}>
          <Link to={USED_PATH[u.kind](u.id)}>{u.name}</Link>
          <span className="muted">{USED_KIND[u.kind]}</span>
        </li>
      ))}
    </ul>
  );
}

function Network({ entity }: { entity: FullEntity }) {
  const d = useQuery({
    queryKey: ["details", entity.entity_id],
    queryFn: () => api.get<DeviceDetails>(`/entities/${encodeURIComponent(entity.entity_id)}/details`),
    retry: false,
  });
  if (!d.data) return null;
  return (
    <dl className="facts">
      {d.data.host && (<><dt>Address</dt><dd>{d.data.host}</dd></>)}
      <dt>Hardware id</dt><dd className="mono">{d.data.device_id}</dd>
      {d.data.model && (<><dt>Model</dt><dd>{d.data.model}</dd></>)}
    </dl>
  );
}

function HistoryList({ entity }: { entity: FullEntity }) {
  const hist = useQuery({
    queryKey: ["history", entity.entity_id],
    queryFn: () => api.get<HistoryRow[]>(`/entities/${encodeURIComponent(entity.entity_id)}/history?limit=100`),
  });
  if (hist.isPending) return <Spinner label="Loading…" />;
  if (hist.isError) return <ErrorBar error={hist.error} />;
  if (hist.data.length === 0) return <p className="muted">No changes recorded yet. CAVE keeps the last 14 days.</p>;
  return (
    <>
      <ul className="found">
        {hist.data.map((h) => (
          <li key={h.at}>
            <strong>{h.value}</strong>
            <span className="muted">
              {when(h.at)} · {h.cause_name ? `by ${h.cause_name}` : "by the device or unknown"}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted">The last 14 days, newest first.</p>
    </>
  );
}

const ITEM_KIND: Record<AccessInfo["items"][number]["kind"], string> = {
  dashboard: "Dashboard", action: "Action", section: "Console section", feature: "Feature",
};

function whoFor(i: AccessInfo["items"][number]): string {
  if (i.assigned.length > 0) return i.assigned.map((a) => a.name).join(", ");
  return i.visibility === "show" ? "Everyone" : i.visibility === "hide" ? "Hidden from everyone" : "Only admins";
}

interface Person { id: string; username: string; display_name: string }
interface Tablet { id: string; name: string }

/** Which dashboards and actions give control of the device, and a check of what one person or tablet could do. */
function AccessTab({ entity }: { entity: FullEntity }) {
  const [who, setWho] = useState("");
  const [where, setWhere] = useState<"home" | "away">("home");
  const people = useQuery({ queryKey: ["users"], queryFn: () => api.get<Person[]>("/users") });
  const tablets = useQuery({ queryKey: ["screens"], queryFn: () => api.get<Tablet[]>("/screens") });
  const access = useQuery({
    queryKey: ["entity-access", entity.entity_id, who, where],
    queryFn: () => {
      const q = new URLSearchParams(who ? { as: who, where } : {});
      return api.get<AccessInfo>(`/entities/${encodeURIComponent(entity.entity_id)}/access?${q}`);
    },
    placeholderData: (previous) => previous,
  });
  if (access.isPending) return <Spinner label="Loading…" />;
  if (access.isError) return <ErrorBar error={access.error} />;
  const { items, preview } = access.data;
  const label = (who.startsWith("user:") ? people.data?.find((p) => `user:${p.id}` === who)?.display_name
                 : tablets.data?.find((t) => `screen:${t.id}` === who)?.name) ?? preview?.who ?? "";
  const names = (ids: string[]) => ids.map((id) => items.find((i) => i.id === id)?.name ?? id).join(", ");
  return (
    <>
      <p className="muted">
        Control of a device comes through the dashboards and actions that include it. Admins can always control every device.
      </p>
      {items.length === 0 ? (
        <p>No dashboard or action includes this device, so only Admins can control it.</p>
      ) : (
        <ul className="found">
          {items.map((i) => (
            <li key={i.id}>
              <span>
                <b>{i.name}</b>
                <span className="muted">
                  {ITEM_KIND[i.kind]} · {whoFor(i)}
                </span>
              </span>
              <span className="muted">
                {i.status === "disabled" && <span className="chip">Turned off</span>}
                {i.network === "local" && <span className="chip">Home network only</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Field label="Check what this person or tablet can do">
        <Select value={who} onChange={(_, d) => setWho(d.value)}>
          <option value="">Choose…</option>
          {(people.data ?? []).map((p) => <option key={p.id} value={`user:${p.id}`}>{p.display_name}</option>)}
          {(tablets.data ?? []).map((t) => <option key={t.id} value={`screen:${t.id}`}>{t.name}</option>)}
        </Select>
      </Field>
      {who && (
        <Field label="Where">
          <Select value={where} onChange={(_, d) => setWhere(d.value as "home" | "away")}>
            <option value="home">On the home network</option>
            <option value="away">Away from home</option>
          </Select>
        </Field>
      )}
      {who && preview && (
        <div role="status">
          {preview.can_control ? (
            <p>
              {label} can control this device{preview.via.length > 0 ? `, through ${names(preview.via)}` : ""}.
            </p>
          ) : (
            <>
              <p>{label} can&apos;t control this device.</p>
              <ul className="found">
                {preview.blocked.map((b) => <li key={b.id}>{b.name}: {b.reason}</li>)}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}

/** One device in a drawer beside the list: its details to edit, and what uses it. */
function DeviceDrawer({ entity, areas, onClose, canSeeAccess, canAddToDashboard }: {
  entity: FullEntity; areas: Area[]; onClose: () => void; canSeeAccess: boolean; canAddToDashboard: boolean;
}) {
  const client = useQueryClient();
  const [tab, setTab] = useState<"details" | "used-by" | "history" | "access">("details");
  const [placing, setPlacing] = useState(false);
  const [name, setName] = useState(entity.name);
  const [area, setArea] = useState(entity.area_id ?? "");
  const save = useMutation({
    mutationFn: () => api.patch(`/entities/${encodeURIComponent(entity.entity_id)}`, { name, area_id: area || null }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["states"] });
      onClose();
    },
  });
  const room = areas.find((a) => a.id === entity.area_id)?.name;
  return (
    <OverlayDrawer position="end" open onOpenChange={(_, d) => !d.open && onClose()}>
      <DrawerHeader>
        <DrawerHeaderTitle>{entity.name}</DrawerHeaderTitle>
        <p className="muted mono">{entity.entity_id}</p>
        <TabList selectedValue={tab} onTabSelect={(_, t) => setTab(t.value as typeof tab)}>
          <Tab value="details">Details</Tab>
          <Tab value="used-by">Used by</Tab>
          <Tab value="history">History</Tab>
          {canSeeAccess && <Tab value="access">Access</Tab>}
        </TabList>
      </DrawerHeader>
      <DrawerBody className="stack">
        {tab === "details" ? (
          <>
            <Field label="Name">
              <Input value={name} onChange={(_, d) => setName(d.value)} />
            </Field>
            <Field label="Room" hint={<Hint>Rooms group devices on dashboards and in the house at a glance. A device can be in one room.</Hint>}>
              <Select value={area} onChange={(_, d) => setArea(d.value)}>
                <option value="">No room</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <dl className="facts">
              <dt>Integration</dt><dd>{integrationName(entity.integration) || "Unknown"}</dd>
              <dt>Type</dt><dd>{entity.capability.replace(/_/g, " ")}</dd>
              <dt>State</dt><dd>{stateText(entity.state, entity.attributes)}</dd>
              <dt>Last change</dt><dd>{when(entity.last_changed) || "Not yet"}</dd>
              <dt>Room now</dt><dd>{room ?? "No room"}</dd>
            </dl>
            <Network entity={entity} />
            <ErrorBar error={save.error} />
          </>
        ) : tab === "access" ? (
          <AccessTab entity={entity} />
        ) : tab === "history" ? (
          <HistoryList entity={entity} />
        ) : (
          <UsedByList entity={entity} />
        )}
      </DrawerBody>
      <DrawerFooter>
        {tab === "details" && (
          <Button appearance="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        )}
        {canAddToDashboard && <Button onClick={() => setPlacing(true)}>Add to dashboard</Button>}
        <Button onClick={onClose}>{tab === "details" ? "Cancel" : "Close"}</Button>
      </DrawerFooter>
      {placing && <AddToDashboard entity={entity} onClose={() => setPlacing(false)} />}
    </OverlayDrawer>
  );
}

function Rooms({ areas }: { areas: Area[] }) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const done = () => void client.invalidateQueries({ queryKey: ["areas"] });
  const add = useMutation({ mutationFn: () => api.post("/areas", { name: name.trim() }), onSuccess: () => {
    setName("");
    done();
  } });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/areas/${encodeURIComponent(id)}`),
                               onSuccess: done });
  const [renaming, setRenaming] = useState<Area | null>(null);
  const rename = useMutation({
    mutationFn: ({ id, name: next }: { id: string; name: string }) => api.patch(`/areas/${encodeURIComponent(id)}`, { name: next }),
    onSuccess: () => {
      setRenaming(null);
      done();
    },
  });
  return (
    <section className="stack">
      <h2>Rooms</h2>
      <ul className="chips">
        {areas.map((a) => (
          <li key={a.id} className="chip">
            {a.name}
            <Button size="small" appearance="transparent" icon={<EditRegular />}
                    aria-label={`Rename room ${a.name}`} onClick={() => setRenaming(a)} />
            <Button
              size="small"
              appearance="transparent"
              icon={<DeleteRegular />}
              aria-label={`Delete room ${a.name}`}
              onClick={() => remove.mutate(a.id)}
            />
          </li>
        ))}
      </ul>
      <form
        className="row start"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Input aria-label="New room name" placeholder="New room" value={name} onChange={(_, d) => setName(d.value)} />
        <Button type="submit" disabled={!name.trim() || add.isPending}>
          Add room
        </Button>
      </form>
      <ErrorBar error={add.error ?? remove.error} />
      {renaming && (
        <RenameDialog what="room" current={renaming.name} pending={rename.isPending} error={rename.error}
                      onSave={(n) => rename.mutate({ id: renaming.id, name: n })} onClose={() => setRenaming(null)} />
      )}
    </section>
  );
}

interface Moved { text: string; failures: string[]; undo: { id: string; area: string | null }[] }

/** The bulk bar's action: put the selected devices in one room, or in none. */
function MoveToRoom({ rows, areas, onDone }: {
  rows: FullEntity[]; areas: Area[]; onDone: (result: Moved) => void;
}) {
  const client = useQueryClient();
  const [target, setTarget] = useState("choose");
  const move = useMutation({
    mutationFn: async () => {
      const area = target || null;
      const moved: Moved["undo"] = [];
      const failures: string[] = [];
      for (const e of rows) {  // one request each, so every change is checked and audited on its own
        try {
          await api.patch(`/entities/${encodeURIComponent(e.entity_id)}`, { area_id: area });
          moved.push({ id: e.entity_id, area: e.area_id });
        } catch (err) {
          failures.push(`Couldn't move ${e.name}: ${message(err)}`);
        }
      }
      return { moved, failures, area };
    },
    onSuccess: ({ moved, failures, area }) => {
      void client.invalidateQueries({ queryKey: ["states"] });
      const room = areas.find((a) => a.id === area)?.name ?? "";
      const n = moved.length;
      const devices = (k: number) => `${k} ${k === 1 ? "device" : "devices"}`;
      const text = area === null
        ? `Took ${devices(n)} out of ${n === 1 ? "its" : "their"} room.`
        : failures.length > 0 ? `Moved ${n} of ${devices(rows.length)} to ${room}.` : `Moved ${devices(n)} to ${room}.`;
      onDone({ text, failures, undo: moved });
    },
  });
  return (
    <>
      <Select size="small" aria-label="Move to room" value={target} onChange={(_, d) => setTarget(d.value)}>
        <option value="choose" disabled>Move to room…</option>
        <option value="">No room</option>
        {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </Select>
      <Button size="small" appearance="primary" disabled={target === "choose" || move.isPending}
              onClick={() => move.mutate()}>
        Move
      </Button>
    </>
  );
}

export function Devices() {
  const [params] = useSearchParams();
  const me = useOutletContext<Me | undefined>();
  const client = useQueryClient();
  const [moved, setMoved] = useState<Moved | null>(null);
  const undo = useMutation({
    mutationFn: async (list: Moved["undo"]) => {
      for (const u of list) await api.patch(`/entities/${encodeURIComponent(u.id)}`, { area_id: u.area });
    },
    onSuccess: () => {
      setMoved(null);
      void client.invalidateQueries({ queryKey: ["states"] });
    },
  });
  const states = useQuery({ queryKey: ["states"], queryFn: () => api.get<EntityView[]>("/states") });
  const areas = useQuery({ queryKey: ["areas"], queryFn: () => api.get<Area[]>("/areas") });
  const [editing, setEditing] = useState<FullEntity | null>(null);
  const [adding, setAdding] = useState(params.get("add") === "1");
  // a link such as /admin/devices?open=light.porch (from the search palette) opens that device's drawer once
  const openId = params.get("open");
  const [opened, setOpened] = useState<string | null>(null);
  const wanted = openId && openId !== opened ? (states.data ?? []).find((e) => e.entity_id === openId) : undefined;
  if (wanted && isFull(wanted)) {
    setOpened(openId);
    setEditing(wanted);
  }
  const roomName = (id: string | null) => areas.data?.find((a) => a.id === id)?.name ?? "";
  const rows = states.data ?? [];
  const integrations = [...new Set(rows.flatMap((e) => (isFull(e) && e.integration ? [e.integration] : [])))].sort();

  return (
    <Page
      title="Devices"
      tip="Add device scans your network for Kasa plugs and switches. Zigbee2MQTT, Tasmota, Shelly and ESPHome devices appear on their own. Not responding means CAVE has not heard from the device recently: check its power and Wi-Fi. Click a device to open its details."
      commands={<Button appearance="primary" onClick={() => setAdding(true)}>Add device</Button>}
    >
      <ErrorBar error={states.error ?? areas.error ?? undo.error} />
      {moved && (
        <MessageBar intent={moved.failures.length > 0 ? "warning" : "success"}>
          <MessageBarBody>
            <p>{moved.text}</p>
            {moved.failures.map((f) => <p key={f}>{f}</p>)}
          </MessageBarBody>
          <MessageBarActions>
            {moved.undo.length > 0 && <Button size="small" onClick={() => undo.mutate(moved.undo)}>Undo</Button>}
            <Button size="small" appearance="transparent" onClick={() => setMoved(null)}>Dismiss</Button>
          </MessageBarActions>
        </MessageBar>
      )}
      <DataTable<EntityView>
        label="Devices"
        rows={rows}
        rowKey={(e) => e.entity_id}
        search={(e) => `${e.name} ${e.entity_id} ${roomName(e.area_id)} ${isFull(e) ? integrationName(e.integration) : ""}`}
        initialFilter={params.get("filter")}
        storageKey="devices"
        selectable
        rowSelectable={isFull}
        rowLabel={(e) => e.name}
        bulk={(selected, clear) => (
          <MoveToRoom rows={selected.filter(isFull)} areas={areas.data ?? []}
                      onDone={(r) => { setMoved(r); clear(); }} />
        )}
        onOpen={(e) => isFull(e) && setEditing(e)}
        filters={[
          { id: "unavailable", label: "Not responding", test: (e) => isFull(e) && e.state === "unavailable" },
          { id: "restricted", label: "Restricted", test: (e) => !isFull(e) },
          ...integrations.map((i) => ({ id: `integration:${i}`, label: integrationName(i),
                                        test: (e: EntityView) => isFull(e) && e.integration === i })),
        ]}
        rowClass={(e) => (isFull(e) ? undefined : "locked")}
        columns={[
          { label: "Name", required: true, sort: (e) => e.name.toLowerCase(), render: (e) => e.name },
          { id: "entity_id", label: "Entity ID", sort: (e) => e.entity_id, render: (e) => <code className="mono">{e.entity_id}</code> },
          { id: "integration", label: "Integration", sort: (e) => (isFull(e) ? integrationName(e.integration) : ""),
            render: (e) => (isFull(e) ? integrationName(e.integration) : "") },
          { label: "Room", sort: (e) => roomName(e.area_id), render: (e) => roomName(e.area_id) },
          {
            label: "State",
            render: (e) =>
              isFull(e) ? (
                <DeviceState entity={e} />
              ) : (
                <span className="locked-text">
                  <LockClosedRegular aria-hidden /> Restricted
                </span>
              ),
          },
          {
            id: "last_change",
            label: "Last change",
            sort: (e) => (isFull(e) ? (e.last_changed ?? "") : ""),
            render: (e) => (isFull(e) ? when(e.last_changed) : ""),
          },
          {
            label: "Actions",
            required: true,
            render: (e) =>
              isFull(e) && (
                <Button
                  size="small"
                  icon={<EditRegular />}
                  aria-label={`Edit ${e.name}`}
                  onClick={() => setEditing(e)}
                />
              ),
          },
        ]}
      />
      <Rooms areas={areas.data ?? []} />
      {editing && (
        <DeviceDrawer entity={editing} areas={areas.data ?? []} onClose={() => setEditing(null)}
                      canSeeAccess={Boolean(me?.sections.includes("section:devices") && me.sections.includes("section:users"))}
                      canAddToDashboard={Boolean(me?.sections.includes("section:dashboards"))} />
      )}
      {adding && <AddDevice onClose={() => setAdding(false)} />}
    </Page>
  );
}
