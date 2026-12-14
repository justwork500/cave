import {
  Button, DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle, Field, Input, OverlayDrawer, Select, Spinner,
  Switch, Tab, TabList,
} from "@fluentui/react-components";
import { DeleteRegular, EditRegular, LockClosedRegular } from "@fluentui/react-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, message } from "../api/client";
import type { EntityView, FullEntity, UsedBy } from "../api/types";
import { SWITCHABLE, isFull, stateText, useLiveState } from "../cards/entity";
import { AddDevice } from "./AddDevice";
import { DataTable, ErrorBar, Page, when } from "./Page";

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

/** One device in a drawer beside the list: its details to edit, and what uses it. */
function DeviceDrawer({ entity, areas, onClose }: { entity: FullEntity; areas: Area[]; onClose: () => void }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<"details" | "used-by">("details");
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
        </TabList>
      </DrawerHeader>
      <DrawerBody className="stack">
        {tab === "details" ? (
          <>
            <Field label="Name">
              <Input value={name} onChange={(_, d) => setName(d.value)} />
            </Field>
            <Field label="Room">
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
            <ErrorBar error={save.error} />
          </>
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
        <Button onClick={onClose}>{tab === "details" ? "Cancel" : "Close"}</Button>
      </DrawerFooter>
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
  return (
    <section className="stack">
      <h2>Rooms</h2>
      <ul className="chips">
        {areas.map((a) => (
          <li key={a.id} className="chip">
            {a.name}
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
    </section>
  );
}

export function Devices() {
  const [params] = useSearchParams();
  const states = useQuery({ queryKey: ["states"], queryFn: () => api.get<EntityView[]>("/states") });
  const areas = useQuery({ queryKey: ["areas"], queryFn: () => api.get<Area[]>("/areas") });
  const [editing, setEditing] = useState<FullEntity | null>(null);
  const [adding, setAdding] = useState(false);
  const roomName = (id: string | null) => areas.data?.find((a) => a.id === id)?.name ?? "";
  const rows = states.data ?? [];
  const integrations = [...new Set(rows.flatMap((e) => (isFull(e) && e.integration ? [e.integration] : [])))].sort();

  return (
    <Page
      title="Devices"
      commands={<Button appearance="primary" onClick={() => setAdding(true)}>Add device</Button>}
    >
      <ErrorBar error={states.error ?? areas.error} />
      <DataTable<EntityView>
        label="Devices"
        rows={rows}
        rowKey={(e) => e.entity_id}
        search={(e) => `${e.name} ${e.entity_id} ${roomName(e.area_id)} ${isFull(e) ? integrationName(e.integration) : ""}`}
        initialFilter={params.get("filter")}
        storageKey="devices"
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
      {editing && <DeviceDrawer entity={editing} areas={areas.data ?? []} onClose={() => setEditing(null)} />}
      {adding && <AddDevice onClose={() => setAdding(false)} />}
    </Page>
  );
}
