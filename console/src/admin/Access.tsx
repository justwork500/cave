import { Hint } from "../app/shell/Hint";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DrawerBody, DrawerFooter,
  DrawerHeader, DrawerHeaderTitle, Field, OverlayDrawer, Radio, RadioGroup, Switch, Tab, TabList,
} from "@fluentui/react-components";
import { AddRegular, DismissRegular } from "@fluentui/react-icons";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { api } from "../api/client";
import type { Assignment, Item } from "../api/types";
import type { Group } from "./Groups";
import { DataTable, ErrorBar, Page, UndoBar } from "./Page";
import type { Screen } from "./Screens";
import { ROLES, type User } from "./Users";

type Setting = "status" | "visibility" | "others_see" | "network";
const KINDS: { id: Assignment["kind"]; label: string }[] = [
  { id: "user", label: "Users" },
  { id: "group", label: "Groups" },
  { id: "role", label: "Roles" },
  { id: "screen", label: "Screens" },
];
const TYPE = { dashboard: "Dashboard", section: "Console section", action: "Action", feature: "Feature" };
const FIELD_NAME: Record<Setting, string> = {
  status: "On or off", visibility: "Who can use it", others_see: "What everyone else sees", network: "Where it works",
};

function useTargets() {
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<User[]>("/users") });
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api.get<Group[]>("/groups") });
  const screens = useQuery({ queryKey: ["screens"], queryFn: () => api.get<Screen[]>("/screens") });
  const targets: Record<Assignment["kind"], { id: string; name: string }[]> = {
    user: (users.data ?? []).map((u) => ({ id: u.id, name: u.display_name || u.username })),
    group: (groups.data ?? []).map((g) => ({ id: g.id, name: g.name })),
    role: ROLES,
    screen: (screens.data ?? []).filter((s) => s.status !== "revoked").map((s) => ({ id: s.id, name: s.name })),
  };
  // someone deleted since they were given access has no name left: say so, instead of showing an id
  const GONE: Record<Assignment["kind"], string> = { user: "Deleted person", group: "Deleted group", role: "Unknown role",
                                                     screen: "Removed wall tablet" };
  const nameOf = (a: Assignment) => targets[a.kind].find((t) => t.id === a.id)?.name ?? GONE[a.kind];
  return { targets, nameOf };
}

function Picker({ item, current, targets, onAdd, onClose }: {
  item: Item;
  current: Assignment[];
  targets: ReturnType<typeof useTargets>["targets"];
  onAdd: (a: Assignment) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<Assignment["kind"]>("user");
  const has = (id: string) => current.some((a) => a.kind === kind && a.id === id);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Assign {item.name}</DialogTitle>
          <DialogContent className="stack">
            <TabList selectedValue={kind} onTabSelect={(_, d) => setKind(d.value as Assignment["kind"])}>
              {KINDS.map((k) => (
                <Tab key={k.id} value={k.id}>
                  {k.label}
                </Tab>
              ))}
            </TabList>
            <ul className="pick">
              {targets[kind].map((t) => (
                <li key={t.id}>
                  <Button
                    disabledFocusable={has(t.id)}
                    aria-label={`Add ${t.name}`}
                    onClick={() => onAdd({ kind, id: t.id })}
                  >
                    {t.name}
                    {has(t.id) && " (assigned)"}
                  </Button>
                </li>
              ))}
              {targets[kind].length === 0 && <li className="muted">None yet.</li>}
            </ul>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Done
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** One row per item: enable/disable, show/hide/restrict, and who it's restricted to. Saves per change. */
export function Access() {
  const client = useQueryClient();
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.get<Item[]>("/items") });
  const rows = items.data ?? [];
  const assigned = useQueries({
    queries: rows.map((i) => ({
      queryKey: ["assignments", i.id],
      queryFn: () => api.get<Assignment[]>(`/items/${encodeURIComponent(i.id)}/assignments`),
    })),
  });
  const assignmentsOf = (i: Item) => assigned[rows.indexOf(i)]?.data ?? [];
  const { targets, nameOf } = useTargets();
  const [picking, setPicking] = useState<Item | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const editingItem = rows.find((i) => i.id === editing);
  const [undo, setUndo] = useState<{ item: Item; field: Setting; old: string } | null>(null);
  const { hash } = useLocation();
  useEffect(() => {  // links like /admin/access#dashboard:kids land on that row
    if (hash && items.data) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "center" });
  }, [hash, items.data]);

  const patch = useMutation({
    mutationFn: ({ item, field, value }: { item: Item; field: Setting; value: string }) =>
      api.patch<Item>(`/items/${encodeURIComponent(item.id)}`, { [field]: value }),
    onSuccess: (updated) =>
      client.setQueryData<Item[]>(["items"], (old) => old?.map((i) => (i.id === updated.id ? { ...i, ...updated } : i))),
  });
  const change = (item: Item, field: Setting, value: string) => {
    setUndo({ item, field, old: String(item[field]) });
    patch.mutate({ item, field, value });
  };
  const assign = useMutation({
    mutationFn: ({ item, list }: { item: Item; list: Assignment[] }) =>
      api.put<Assignment[]>(`/items/${encodeURIComponent(item.id)}/assignments`, list),
    onSuccess: (list, { item }) => client.setQueryData(["assignments", item.id], list),
  });

  const forget = useMutation({
    mutationFn: (item: Item) => api.del(`/items/${encodeURIComponent(item.id)}`),
    onSuccess: (_, item) => client.setQueryData<Item[]>(["items"], (old) => old?.filter((i) => i.id !== item.id)),
  });

  return (
    <Page title="Who can use what" lead="Anything on a dashboard can be used by everyone who can open that dashboard."
          tip="Choose an item, then choose who can open it. Every change is recorded in the Audit log.">

      <ErrorBar error={items.error ?? patch.error ?? assign.error ?? forget.error} />
      {undo && patch.isSuccess && (
        <UndoBar
          text={`${FIELD_NAME[undo.field]} for ${undo.item.name} changed.`}
          onUndo={() => {
            patch.mutate({ item: undo.item, field: undo.field, value: undo.old });
            setUndo(null);
          }}
          onDismiss={() => setUndo(null)}
        />
      )}
      <DataTable<Item>
        label="Access"
        storageKey="access"
        rows={rows}
        rowKey={(i) => i.id}
        rowId={(i) => i.id}
        rowClass={(i) => (hash === `#${i.id}` ? "target" : undefined)}
        search={(i) => `${i.name} ${TYPE[i.kind]}`}
        filters={[
          { id: "dashboard", label: "Dashboards", test: (i) => i.kind === "dashboard" },
          { id: "section", label: "Console sections", test: (i) => i.kind === "section" },
          { id: "action", label: "Actions", test: (i) => i.kind === "action" },
          { id: "restricted", label: "Restricted", test: (i) => i.visibility === "restrict" },
        ]}
        columns={[
          {
            label: "Item",
            sort: (i) => i.name.toLowerCase(),
            render: (i) => (
              <>
                {i.name}
                <span className="sub">{TYPE[i.kind]}{i.missing && " · file deleted"}</span>
                {i.missing && (
                  <Button size="small" appearance="subtle" aria-label={`Forget ${i.name}`} onClick={() => forget.mutate(i)}>
                    Forget its settings
                  </Button>
                )}
              </>
            ),
          },
          {
            label: "Who can use it",
            render: (i) => {
              const list = assignmentsOf(i);
              if (i.visibility === "show") return <span className="chip plain">Everyone</span>;
              if (i.visibility === "hide") return <span className="muted">No one: hidden</span>;
              return (
                <div className="stack tight">
                  <div className="chips">
                    {list.map((a) => (
                      <span key={`${a.kind}:${a.id}`} className="chip">
                        {nameOf(a)}
                        <Button
                          size="small"
                          appearance="transparent"
                          icon={<DismissRegular />}
                          aria-label={`Remove ${nameOf(a)} from ${i.name}`}
                          onClick={() => assign.mutate({ item: i, list: list.filter((x) => x !== a) })}
                        />
                      </span>
                    ))}
                    <Button size="small" appearance="subtle" icon={<AddRegular />} aria-label={`Assign ${i.name}`}
                            onClick={() => setPicking(i)}>
                      {list.length ? "Add" : "Choose who"}
                    </Button>
                  </div>
                  <span className="sub">{i.others_see === "locked" ? "Everyone else sees it locked" : "Everyone else doesn't see it"}</span>
                </div>
              );
            },
          },
          {
            label: "Where",
            render: (i) => (i.network === "local" ? "Home network only" : "Anywhere"),
          },
          {
            label: "On",
            render: (i) => (
              <Switch
                aria-label={`${i.name} enabled`}
                checked={i.status === "enabled"}
                onChange={(_, d) => change(i, "status", d.checked ? "enabled" : "disabled")}
              />
            ),
          },
          {
            label: "Settings",
            render: (i) => (
              <Button size="small" aria-label={`Change access to ${i.name}`} onClick={() => setEditing(i.id)}>
                Change
              </Button>
            ),
          },
        ]}
      />
      {editingItem && (
        <OverlayDrawer position="end" open onOpenChange={(_, d) => !d.open && setEditing(null)}>
          <DrawerHeader>
            <DrawerHeaderTitle>{editingItem.name}</DrawerHeaderTitle>
          </DrawerHeader>
          <DrawerBody className="stack">
            <Field label="Who can use it" hint={<Hint>Everyone means anyone who signs in. Choose the people, groups and tablets to limit it to them. Hide turns it off for all. Network choices below only narrow this: being on the home network never lets someone in by itself.</Hint>}>
              <RadioGroup value={editingItem.visibility}
                          onChange={(_, d) => change(editingItem, "visibility", d.value)}>
                <Radio value="show" label="Everyone" />
                <Radio value="restrict" label="Only the people, groups and tablets you choose" />
                <Radio value="hide" label="No one: hide it" />
              </RadioGroup>
            </Field>
            {editingItem.visibility === "restrict" && (
              <Field label="Everyone else">
                <RadioGroup value={editingItem.others_see}
                            onChange={(_, d) => change(editingItem, "others_see", d.value)}>
                  <Radio value="locked" label="Sees it, locked" />
                  <Radio value="none" label="Doesn't see it" />
                </RadioGroup>
              </Field>
            )}
            <Field label="From where" hint="Home network only uses the ranges in Network and certificate.">
              <RadioGroup value={editingItem.network}
                          onChange={(_, d) => change(editingItem, "network", d.value)}>
                <Radio value="anywhere" label="Anywhere" />
                <Radio value="local" label="Only on the home network" />
              </RadioGroup>
            </Field>
          </DrawerBody>
          <DrawerFooter>
            <Button appearance="primary" onClick={() => setEditing(null)}>Done</Button>
          </DrawerFooter>
        </OverlayDrawer>
      )}
      {picking && (
        <Picker
          item={picking}
          current={assignmentsOf(picking)}
          targets={targets}
          onAdd={(a) => assign.mutate({ item: picking, list: [...assignmentsOf(picking), a] })}
          onClose={() => setPicking(null)}
        />
      )}
    </Page>
  );
}
