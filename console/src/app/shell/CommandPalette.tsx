import { Button, Dialog, DialogBody, DialogSurface } from "@fluentui/react-components";
import { SearchRegular } from "@fluentui/react-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../api/client";
import type { EntityView, Listed, Me } from "../../api/types";
import { isFull } from "../../cards/entity";
import { areasFor } from "../nav";

interface Entry {
  group: string;
  label: string;
  hint: string;
  to: string;
  /** More words that match, such as an entity ID. */
  words?: string;
}

const GROUPS = ["Go to", "Actions", "Devices", "Automations", "Dashboards", "Scripts", "People"];
const PER_GROUP = 6;
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function rank(e: Entry, q: string): number {
  const label = e.label.toLowerCase();
  return label.startsWith(q) ? 0 : label.includes(q) ? 1 : 2;
}

/** Entries that match every word typed, best matches first, a few per group. Nothing typed: pages and actions. */
export function search(all: Entry[], text: string): Entry[] {
  const q = text.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const hit = (e: Entry) => {
    const hay = `${e.label} ${e.hint} ${e.words ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const out: Entry[] = [];
  for (const g of GROUPS) {
    if (!q && g !== "Go to" && g !== "Actions") continue;
    const found = all.filter((e) => e.group === g && hit(e));
    if (q) found.sort((a, b) => rank(a, q) - rank(b, q));
    out.push(...found.slice(0, q ? PER_GROUP : 20));
  }
  return out;
}

/** The search button and its Ctrl K / Cmd K palette, for people with a console section. */
export function CommandPalette({ me, compact = false }: { me: Me; compact?: boolean }) {
  return areasFor(me.sections).length > 0 ? <Palette me={me} compact={compact} /> : null;
}

function Palette({ me, compact }: { me: Me; compact: boolean }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const has = (s: string) => me.sections.includes(s);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      // the YAML editor uses Ctrl K for its own chords
      if (e.target instanceof Element && e.target.closest(".monaco-editor")) return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // each list is fetched only once the palette is open, and only if the person's sections cover it
  const on = (section: string) => open && has(section);
  const states = useQuery({ queryKey: ["states"], queryFn: () => api.get<EntityView[]>("/states"),
                            enabled: on("section:devices") });
  const automations = useQuery({ queryKey: ["automations"], queryFn: () => api.get<Listed[]>("/automations"),
                                 enabled: on("section:automations") });
  const sequences = useQuery({ queryKey: ["sequences"], queryFn: () => api.get<Listed[]>("/sequences"),
                               enabled: on("section:automations") });
  const dashboards = useQuery({ queryKey: ["dashboards"], queryFn: () => api.get<Listed[]>("/dashboards"),
                               enabled: on("section:dashboards") });
  const scripts = useQuery({ queryKey: ["scripts"], queryFn: () => api.get<{ file: string; name: string }[]>("/scripts"),
                             enabled: on("section:scripts") });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<{ id: string; display_name: string; username: string }[]>("/users"),
                           enabled: on("section:users") });
  const tablets = useQuery({ queryKey: ["screens"], queryFn: () => api.get<{ id: string; name: string }[]>("/screens"),
                             enabled: on("section:users") });

  const all: Entry[] = [];
  for (const a of areasFor(me.sections)) {
    for (const i of a.items) {
      if (i.path === "/admin/test-center") continue; // it has its own action below
      all.push({ group: "Go to", label: i.title, hint: a.title === i.title ? "Page" : a.title, to: i.path });
    }
  }
  if (has("section:devices")) all.push({ group: "Actions", label: "Add device", hint: "Action", to: "/admin/devices?add=1" });
  if (has("section:automations")) {
    all.push({ group: "Actions", label: "New automation", hint: "Action", to: "/admin/automations/new" });
    all.push({ group: "Actions", label: "Open Test Center", hint: "Action", to: "/admin/test-center",
               words: "what-if simulate" });
  }
  for (const e of states.data ?? []) {
    if (isFull(e)) {
      all.push({ group: "Devices", label: e.name, hint: "Device", to: `/admin/devices?open=${encodeURIComponent(e.entity_id)}`,
                 words: `${e.entity_id} ${e.integration ?? ""}` });
    }
  }
  for (const x of automations.data ?? []) {
    all.push({ group: "Automations", label: x.name, hint: "Automation", to: `/admin/automations/automations/${encodeURIComponent(x.id)}` });
  }
  for (const x of sequences.data ?? []) {
    all.push({ group: "Automations", label: x.name, hint: "Routine", to: `/admin/automations/sequences/${encodeURIComponent(x.id)}` });
  }
  for (const x of dashboards.data ?? []) {
    all.push({ group: "Dashboards", label: x.name, hint: "Dashboard", to: `/admin/dashboards/${encodeURIComponent(x.id)}` });
  }
  for (const x of scripts.data ?? []) {
    all.push({ group: "Scripts", label: x.name, hint: "Script", to: `/admin/scripts/${encodeURIComponent(x.file)}`, words: x.file });
  }
  for (const x of users.data ?? []) {
    all.push({ group: "People", label: x.display_name, hint: "Person", to: "/admin/users", words: x.username });
  }
  for (const x of tablets.data ?? []) {
    all.push({ group: "People", label: x.name, hint: "Wall tablet", to: "/admin/screens" });
  }

  const results = search(all, text);
  const at = Math.min(active, Math.max(0, results.length - 1));
  const close = () => {
    setOpen(false);
    setText("");
    setActive(0);
  };
  const go = (e: Entry | undefined) => {
    if (!e) return;
    close();
    navigate(e.to);
  };
  const groups = GROUPS.filter((g) => results.some((r) => r.group === g));

  return (
    <>
      <Button appearance="subtle" icon={<SearchRegular />} aria-label="Search" className="palette-button"
              onClick={() => setOpen(true)}>
        {!compact && <><span>Search</span> <kbd>{MAC ? "⌘K" : "Ctrl K"}</kbd></>}
      </Button>
      <Dialog open={open} onOpenChange={(_, d) => (d.open ? setOpen(true) : close())}>
        <DialogSurface aria-label="Search" className="palette">
          <DialogBody className="palette-body">
            <input
              role="combobox"
              aria-label="Search CAVE"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={results.length > 0 ? `${listId}-${at}` : undefined}
              className="palette-input"
              placeholder="Search devices, automations, people, pages…"
              value={text}
              autoFocus
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive(Math.min(results.length - 1, at + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive(Math.max(0, at - 1));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  go(results[at]);
                }
              }}
            />
            <div role="listbox" id={listId} aria-label="Results" className="palette-list">
              {groups.map((g) => (
                <div key={g} role="group" aria-label={g}>
                  <p className="palette-group" aria-hidden="true">{g}</p>
                  {results.map((r, i) => r.group === g && (
                    <div
                      key={`${r.to}-${r.label}`}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === at}
                      className={`palette-option${i === at ? " active" : ""}`}
                      onMouseMove={() => setActive(i)}
                      onClick={() => go(r)}
                    >
                      <span>{r.label}</span>
                      <span className="muted">{r.hint}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {results.length === 0 && text.trim() && <p role="status" className="muted palette-empty">Nothing matches “{text.trim()}”.</p>}
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
