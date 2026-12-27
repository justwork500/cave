import { Hint } from "../app/shell/Hint";
import { Button, Field, Input, Select } from "@fluentui/react-components";
import { AddRegular, DismissRegular } from "@fluentui/react-icons";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import type { EntityView, Listed, Me } from "../api/types";
import { SWITCHABLE, isFull } from "../cards/entity";
import { slug } from "./recipes";
import { type Action, type Condition, type Sentence, type Trigger, problem } from "./sentence";

interface Choice {
  value: string;
  name: string;
}

/** Device, routine and script choices, by name. Devices only if you can control them. */
export function useChoices() {
  const states = useQuery({ queryKey: ["states"], queryFn: () => api.get<EntityView[]>("/states") });
  const sequences = useQuery({ queryKey: ["sequences"], queryFn: () => api.get<Listed[]>("/sequences") });
  const scripts = useQuery({
    queryKey: ["scripts"],
    queryFn: () => api.get<{ file: string; name: string; allowed: boolean }[]>("/scripts").catch(() => []),
  });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/me") });
  const areas = useQuery({ queryKey: ["areas"], queryFn: () => api.get<{ id: string; name: string }[]>("/areas").catch(() => []) });
  return {
    devices: (states.data ?? []).filter(isFull).map((e) => ({ value: e.entity_id, name: e.name })),
    /** The devices with an on/off switch, with their rooms: what "control a room" adds steps for. */
    switchable: (states.data ?? []).filter(isFull).filter((e) => SWITCHABLE.has(e.capability))
      .map((e) => ({ id: e.entity_id, area: e.area_id })),
    rooms: areas.data ?? [],
    routines: (sequences.data ?? []).filter((s) => s.allowed).map((s) => ({ value: `sequence.${s.id}`, name: s.name })),
    scripts: (scripts.data ?? []).filter((s) => s.allowed).map((s) => ({ value: `scripts/${s.file}`, name: s.name })),
    me: me.data,
  };
}

function Pick({ label, value, choices, onChange }: {
  label: string;
  value: string;
  choices: Choice[];
  onChange: (v: string) => void;
}) {
  const known = choices.some((c) => c.value === value);
  return (
    <Select aria-label={label} value={value} onChange={(_, d) => onChange(d.value)} className="pick-inline">
      {!known && <option value={value}>{value ? "Something you can't see" : "Choose…"}</option>}
      {choices.map((c) => (
        <option key={c.value} value={c.value}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

function Text({ label, value, onChange, width = 8 }: {
  label: string;
  value: string | number | undefined;
  onChange: (v: string) => void;
  width?: number;
}) {
  return (
    <Input
      aria-label={label}
      className="text-inline"
      style={{ width: `${width + 2}ch` }}
      value={value === undefined ? "" : String(value)}
      onChange={(_, d) => onChange(d.value)}
    />
  );
}

const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? undefined : Number(v));
/** Drops keys set to undefined, so cleared blanks leave no trace in the YAML. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

/** Which clock "at 16:00" is read on: the server's, which may not be this browser's. */
function Zone() {
  const time = useQuery({ queryKey: ["server-time"], queryFn: () => api.get<{ timezone: string }>("/system/time") });
  return time.data ? <span className="muted">({time.data.timezone}, the server's time)</span> : null;
}

function TriggerPart({ t, set, devices }: { t: Trigger; set: (t: Trigger) => void; devices: Choice[] }) {
  const kind = (
    <Select aria-label="Trigger type" value={t.type} className="pick-inline" onChange={(_, d) => {
      const entity = "entity" in t ? t.entity : "";
      set(d.value === "time" ? { type: "time", at: "07:00" } : d.value === "state"
        ? { type: "state", entity, to: "on" } : { type: "numeric_state", entity, below: 10 });
    }}>
      <option value="state">a device changes</option>
      <option value="numeric_state">a reading crosses a value</option>
      <option value="time">it's a set time</option>
    </Select>
  );
  if (t.type === "time") {
    return <>When {kind}: <Text label="Time" value={t.at} onChange={(at) => set({ ...t, at })} width={5} /> <Zone /></>;
  }
  const device = <Pick label="Trigger device" value={t.entity} choices={devices} onChange={(entity) => set({ ...t, entity })} />;
  const forPart = (
    <>
      for <Text label="For how long" value={t.for} onChange={(v) => set(clean({ ...t, for: v || undefined }))} width={6} />
    </>
  );
  if (t.type === "state") {
    return <>When {kind}: {device} switches to <Text label="New state" value={t.to} onChange={(to) => set(clean({ ...t, to }))} /> {forPart}</>;
  }
  return (
    <>
      When {kind}: {device} goes{" "}
      <Select aria-label="Above or below" className="pick-inline" value={t.above !== undefined ? "above" : "below"}
              onChange={(_, d) => set(clean({ ...t, above: d.value === "above" ? t.below ?? t.above : undefined,
                                                 below: d.value === "below" ? t.above ?? t.below : undefined }))}>
        <option value="above">above</option>
        <option value="below">below</option>
      </Select>{" "}
      <Text label="Value" value={t.above ?? t.below} width={5}
            onChange={(v) => set(t.above !== undefined ? { ...t, above: num(v) } : { ...t, below: num(v) })} /> {forPart}
    </>
  );
}

function ConditionPart({ c, set, devices }: { c: Condition | undefined; set: (c?: Condition) => void; devices: Choice[] }) {
  const kind = (
    <Select aria-label="Condition" value={c?.type ?? "none"} className="pick-inline" onChange={(_, d) => {
      const entity = c && "entity" in c ? c.entity : "";
      set(d.value === "none" ? undefined : d.value === "time" ? { type: "time", after: "08:00", before: "22:00" }
        : d.value === "state" ? { type: "state", entity, state: "on" } : { type: "numeric_state", entity, below: 15 });
    }}>
      <option value="none">always</option>
      <option value="state">only if a device is in a state</option>
      <option value="numeric_state">only if a reading is above or below</option>
      <option value="time">only between two times</option>
    </Select>
  );
  if (!c) return <>, {kind}</>;
  if (c.type === "time") {
    return <>, {kind}: <Text label="After" value={c.after} width={5} onChange={(after) => set(clean({ ...c, after }))} /> and{" "}
      <Text label="Before" value={c.before} width={5} onChange={(before) => set(clean({ ...c, before }))} /></>;
  }
  const device = <Pick label="Condition device" value={c.entity} choices={devices} onChange={(entity) => set({ ...c, entity })} />;
  if (c.type === "state") {
    return <>, {kind}: {device} is <Text label="State" value={c.state} onChange={(state) => set({ ...c, state })} /></>;
  }
  return (
    <>
      , {kind}: {device} is {c.above !== undefined ? "above" : "below"}{" "}
      <Text label={c.above !== undefined ? "Above" : "Below"} value={c.above ?? c.below} width={5}
            onChange={(v) => set(c.above !== undefined ? { ...c, above: num(v) } : { ...c, below: num(v) })} />
    </>
  );
}

function ActionPart({ a, i, set, remove, choices, only }: {
  a: Action;
  i: number;
  /** The one step left: an automation needs at least one, so it can be changed but not removed. */
  only: boolean;
  set: (a: Action) => void;
  remove: () => void;
  choices: ReturnType<typeof useChoices>;
}) {
  const me = choices.me?.username;
  let body;
  if (a.type === "notify") {
    body = (
      <>
        notify{" "}
        <Select aria-label="Who to notify" className="pick-inline" value={a.targets?.length ? "me" : "saver"}
                onChange={(_, d) => set(clean({ ...a, targets: d.value === "me" && me ? [`user:${me}`] : undefined }))}>
          <option value="saver">whoever saved this</option>
          {me && <option value="me">me</option>}
        </Select>{" "}
        with <Text label="Message" value={a.message} width={28} onChange={(message) => set({ ...a, message })} />
      </>
    );
  } else if (a.type === "call") {
    body = (
      <>
        <Select aria-label="Command" className="pick-inline" value={a.command} onChange={(_, d) => set({ ...a, command: d.value })}>
          <option value="turn_on">turn on</option>
          <option value="turn_off">turn off</option>
          <option value="toggle">toggle</option>
          {!["turn_on", "turn_off", "toggle"].includes(a.command) && <option value={a.command}>{a.command}</option>}
        </Select>{" "}
        <Pick label="Device to control" value={a.target} choices={choices.devices} onChange={(target) => set({ ...a, target })} />
      </>
    );
  } else if (a.type === "sequence") {
    body = <>run <Pick label="Routine to run" value={a.ref} choices={choices.routines} onChange={(ref) => set({ ...a, ref })} /></>;
  } else {
    body = <>run the script <Pick label="Script to run" value={a.ref} choices={choices.scripts} onChange={(ref) => set({ ...a, ref })} /></>;
  }
  return (
    <li>
      {i === 0 ? "then " : "and "}
      {body}
      <Button size="small" appearance="transparent" icon={<DismissRegular />} aria-label={`Remove step ${i + 1}`}
              disabled={only} title={only ? "An automation needs at least one step. Add another first, or change this one." : undefined}
              onClick={remove} />
    </li>
  );
}

const NEW_ACTION: Record<Action["type"], () => Action> = {
  notify: () => ({ type: "notify", message: "" }),
  call: () => ({ type: "call", target: "", command: "turn_on" }),
  sequence: () => ({ type: "sequence", ref: "" }),
  script: () => ({ type: "script", ref: "" }),
};

/** Steps for every switchable device in a room, minus those the automation already has with the same command. */
export function roomSteps(
  devices: { id: string; area: string | null }[], room: string, command: string, existing: Action[],
): Action[] {
  const have = new Set(existing.flatMap((a) => (a.type === "call" && a.command === command ? [a.target] : [])));
  return devices.filter((d) => d.area === room && !have.has(d.id))
    .map((d) => ({ type: "call", target: d.id, command }));
}

function RoomStep({ choices, add }: { choices: ReturnType<typeof useChoices>; add: (room: string, command: string) => number }) {
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState("");
  const [command, setCommand] = useState("turn_off");
  const [note, setNote] = useState("");
  if (!open) return <Button size="small" icon={<AddRegular />} onClick={() => setOpen(true)}>Control a room</Button>;
  return (
    <span className="row start" role="group" aria-label="Control a room">
      <Select aria-label="Command for the room" className="pick-inline" value={command} onChange={(_, d) => setCommand(d.value)}>
        <option value="turn_on">turn on</option>
        <option value="turn_off">turn off</option>
        <option value="toggle">toggle</option>
      </Select>
      <Select aria-label="Room" className="pick-inline" value={room} onChange={(_, d) => { setRoom(d.value); setNote(""); }}>
        <option value="">Choose a room…</option>
        {choices.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </Select>
      <Button size="small" appearance="primary" disabled={!room} onClick={() => {
        const n = add(room, command);
        if (n > 0) setOpen(false);
        else setNote("Nothing to add: no switchable devices in that room, or they're already steps.");
      }}>
        Add steps
      </Button>
      <Button size="small" onClick={() => setOpen(false)}>Cancel</Button>
      {note && <span className="muted" role="status">{note}</span>}
    </span>
  );
}

/** "When UPS on battery switches to on for 2m, only if UPS runtime is below 15, then notify me and run Lab safe shutdown." */
export function SentenceBuilder({ sentence, onChange, deriveId = false }: {
  sentence: Sentence;
  onChange: (s: Sentence) => void;
  /** A new automation takes its id from its name, until it is saved. */
  deriveId?: boolean;
}) {
  const choices = useChoices();
  const a = sentence.automation;
  // id and name stay in the file even when empty, so the Simple view can still read it back
  const update = (patch: Partial<Sentence["automation"]>) => {
    const next = { ...a, ...patch };
    onChange({ automation: { ...clean(next), id: next.id, name: next.name } });
  };
  const missing = problem(sentence);
  const actions = a.actions;
  return (
    <div className="sentence">
      <Field label="Name" hint={<>{deriveId ? "Shown in the list. The file is named after it." : "Shown in the list."}<Hint>Use plain words, like "Lamps off at night". The file name is made from it.</Hint></>}>
        <Input value={a.name} placeholder="Lamps off at night"
               onChange={(_, d) => update(deriveId ? { name: d.value, id: d.value.trim() ? slug(d.value) : "" } : { name: d.value })} />
      </Field>
      <p className="sentence-when">
        <Hint label="About the start">The start decides when it runs: a time, sunrise or sunset, a device changing, or a value crossing a limit. You can add one condition, such as only after a time.</Hint>{" "}
        <TriggerPart t={a.triggers[0]} devices={choices.devices} set={(t) => update({ triggers: [t] })} />
        <ConditionPart c={a.conditions?.[0]} devices={choices.devices}
                       set={(c) => update({ conditions: c ? [c] : undefined })} />
      </p>
      <p className="muted sentence-steps-label">Then, in order<Hint label="About the steps">Steps run top to bottom. If one fails the rest stop and the run log shows which. A script step runs PowerShell, Python or Bash in the sandbox.</Hint></p>
      <ol className="sentence-actions">
        {actions.map((x, i) => (
          <ActionPart key={i} a={x} i={i} choices={choices} only={actions.length === 1}
                      set={(n) => update({ actions: actions.map((y, j) => (j === i ? n : y)) })}
                      remove={() => update({ actions: actions.filter((_, j) => j !== i) })} />
        ))}
      </ol>
      {missing && <p className="muted" role="status">{missing}</p>}
      <div className="row start">
        <RoomStep choices={choices} add={(room, command) => {
          const steps = roomSteps(choices.switchable, room, command, actions);
          if (steps.length) {
            // an automation that still has only its empty "choose a device" step replaces it
            const only = actions.length === 1 && actions[0]?.type === "call" && !actions[0].target;
            update({ actions: only ? steps : [...actions, ...steps] });
          }
          return steps.length;
        }} />
        {(["notify", "call", "sequence", "script"] as const).map((t) => (
          <Button key={t} size="small" icon={<AddRegular />}
                  onClick={() => update({ actions: [...actions, NEW_ACTION[t]()] })}>
            {{ notify: "Notify", call: "Control a device", sequence: "Run a routine", script: "Run a script" }[t]}
          </Button>
        ))}
      </div>
    </div>
  );
}
