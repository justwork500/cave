import { Hint } from "../app/shell/Hint";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, DrawerBody,
  DrawerFooter, DrawerHeader, DrawerHeaderTitle, Field, Input, OverlayDrawer, Select, Spinner, Switch, Tab, TabList,
} from "@fluentui/react-components";
import { AddRegular, DeleteRegular, EditRegular } from "@fluentui/react-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { useOutletContext } from "react-router";
import type { Me, Role } from "../api/types";
import { DataTable, ErrorBar, Page, when } from "./Page";

export interface User {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  enabled: boolean;
  expires_at: string | null;
  has_totp?: boolean;
  last_sign_in?: string | null;
}

export const ROLES: { id: Role; name: string }[] = [
  { id: "admin", name: "Admin" },
  { id: "operator", name: "Operator" },
  { id: "household", name: "Household" },
  { id: "guest", name: "Guest" },
  { id: "auditor", name: "Auditor" },
];

const MIN_PASSWORD = 12;

function NewUser() {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: "", display_name: "", password: "", role: "household" });
  const create = useMutation({
    mutationFn: () => api.post("/users", form),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["users"] });
      setOpen(false);
      setForm({ username: "", display_name: "", password: "", role: "household" });
    },
  });
  const set = (k: keyof typeof form) => (_: unknown, d: { value: string }) => setForm({ ...form, [k]: d.value });
  return (
    <Dialog open={open} onOpenChange={(_, d) => setOpen(d.open)}>
      <DialogTrigger disableButtonEnhancement>
        <Button appearance="primary" icon={<AddRegular />}>
          New user
        </Button>
      </DialogTrigger>
      <DialogSurface>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <DialogBody>
            <DialogTitle>New user</DialogTitle>
            <DialogContent className="stack">
              <Field label="Name">
                <Input value={form.display_name} onChange={set("display_name")} />
              </Field>
              <Field label="Username">
                <Input value={form.username} onChange={set("username")} autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Password" hint={`At least ${MIN_PASSWORD} characters. They can change it later.`}>
                <Input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" />
              </Field>
              <Field label="Role" hint={<Hint>Roles set what someone can use to start with. Admins can use everything and need an authenticator app. Operators manage devices, automations, scripts and dashboards. Household members open the Home dashboard. Auditors read the audit and sign-in logs. Guests start with no access. You can change any of this later in Who can use what.</Hint>}>
                <Select value={form.role} onChange={set("role")}>
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <ErrorBar error={create.error} />
            </DialogContent>
            <DialogActions>
              <DialogTrigger disableButtonEnhancement>
                <Button>Cancel</Button>
              </DialogTrigger>
              <Button
                appearance="primary"
                type="submit"
                disabled={!form.username || form.password.length < MIN_PASSWORD || create.isPending}
              >
                Create user
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

function DeleteUser({ user, onClose, onDeleted }: { user: User; onClose: () => void; onDeleted: () => void }) {
  const del = useMutation({
    mutationFn: () => api.del(`/users/${encodeURIComponent(user.id)}`),
    onSuccess: onDeleted,
  });
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Delete {user.display_name || user.username}?</DialogTitle>
          <DialogContent className="stack">
            <p>
              They are signed out at once and can't sign in again. Their group memberships and any access given to
              them directly are removed. This is written to the audit log and can't be undone.
            </p>
            <ErrorBar error={del.error} />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={del.isPending} onClick={() => del.mutate()}>
              Delete user
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function UserGroups({ user }: { user: User }) {
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api.get<{ id: string; name: string; members: string[] }[]>("/groups") });
  if (groups.isPending) return <Spinner label="Loading…" />;
  if (groups.isError) return <ErrorBar error={groups.error} />;
  const mine = groups.data.filter((g) => g.members.includes(user.id));
  if (mine.length === 0) return <p className="muted">Not in any group. Add people to groups under Groups.</p>;
  return (
    <ul className="found">
      {mine.map((g) => (
        <li key={g.id}>{g.name}</li>
      ))}
    </ul>
  );
}

interface PersonAccess {
  who: string;
  where: "home" | "away";
  items: { id: string; name: string; kind: "dashboard" | "action" | "section" | "feature"; allowed: boolean;
           reason?: string; missing?: boolean }[];
  devices: { controllable: number; total: number };
}

const KIND_NAME: Record<PersonAccess["items"][number]["kind"], string> = {
  dashboard: "Dashboards", action: "Actions", section: "Console sections", feature: "Features",
};

/** What this person can open and use, and why not for the rest, at home or away. The server answers as them. */
function UserAccess({ user }: { user: User }) {
  const [where, setWhere] = useState<"home" | "away">("home");
  const access = useQuery({
    queryKey: ["person-access", user.id, where],
    queryFn: () => api.get<PersonAccess>(`/users/${encodeURIComponent(user.id)}/access?where=${where}`),
    placeholderData: (previous) => previous,
  });
  if (access.isPending) return <Spinner label="Loading…" />;
  if (access.isError) return <ErrorBar error={access.error} />;
  const { items, devices } = access.data;
  const kinds = (Object.keys(KIND_NAME) as (keyof typeof KIND_NAME)[])
    .map((k) => ({ k, rows: items.filter((i) => i.kind === k && !i.missing) })).filter((g) => g.rows.length > 0);
  return (
    <>
      <Field label="Where">
        <Select value={where} onChange={(_, d) => setWhere(d.value as "home" | "away")}>
          <option value="home">On the home network</option>
          <option value="away">Away from home</option>
        </Select>
      </Field>
      <p>Can control {devices.controllable} of {devices.total} devices.</p>
      {kinds.map(({ k, rows }) => (
        <section key={k}>
          <h3>{KIND_NAME[k]}</h3>
          <ul className="found">
            {rows.map((i) => (
              <li key={i.id}>
                <b>{i.name}</b>
                <span className="muted">{i.allowed ? "Can use" : `Can't use. ${i.reason ?? ""}`}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** One person in a drawer beside the list: their details, their groups, and deleting the account. */
function UserDrawer({ user, self, onClose }: { user: User; self: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<"details" | "groups" | "access">("details");
  const [deleting, setDeleting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [password, setPassword] = useState("");
  const [done, setDone] = useState("");
  const reset = useMutation({
    mutationFn: () => api.post(`/users/${encodeURIComponent(user.id)}/password`, { password }),
    onSuccess: () => {
      setResetting(false);
      setPassword("");
      setDone("Password changed. They were signed out everywhere.");
    },
  });
  const signOut = useMutation({
    mutationFn: () => api.post(`/users/${encodeURIComponent(user.id)}/sign-out`),
    onSuccess: () => setDone("Signed out everywhere."),
  });
  const [display, setDisplay] = useState(user.display_name);
  const save = useMutation({
    mutationFn: () => api.patch(`/users/${encodeURIComponent(user.id)}`, { display_name: display.trim() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["users"] });
      onClose();
    },
  });
  const role = ROLES.find((r) => r.id === user.role)?.name ?? user.role;
  return (
    <OverlayDrawer position="end" open onOpenChange={(_, d) => !d.open && onClose()}>
      <DrawerHeader>
        <DrawerHeaderTitle>{user.display_name || user.username}</DrawerHeaderTitle>
        <p className="muted">{user.username}</p>
        <TabList selectedValue={tab} onTabSelect={(_, t) => setTab(t.value as typeof tab)}>
          <Tab value="details">Details</Tab>
          <Tab value="groups">Groups</Tab>
          <Tab value="access">Access</Tab>
        </TabList>
      </DrawerHeader>
      <DrawerBody className="stack">
        {tab === "details" ? (
          <>
            <Field label="Name">
              <Input value={display} onChange={(_, d) => setDisplay(d.value)} />
            </Field>
            <dl className="facts">
              <dt>Role</dt><dd>{role}</dd>
              <dt>Account</dt><dd>{user.enabled ? "Enabled" : "Disabled"}</dd>
              <dt>Expires</dt><dd>{user.expires_at ? when(user.expires_at) : "Never"}</dd>
              <dt>Authenticator</dt><dd>{user.has_totp ? "Set up" : "Not set up"}</dd>
              <dt>Last sign-in</dt><dd>{user.last_sign_in ? when(user.last_sign_in) : "Never"}</dd>
            </dl>
            <div className="row start">
              <Button onClick={() => setResetting(true)}>Reset password</Button>
              <Button disabled={signOut.isPending} onClick={() => signOut.mutate()}>Sign out everywhere</Button>
            </div>
            {done && <p role="status">{done}</p>}
            <ErrorBar error={signOut.error} />
            <p className="muted">Change the role, turn the account on or off, or set an expiry in the list.</p>
            <ErrorBar error={save.error} />
          </>
        ) : tab === "access" ? (
          <UserAccess user={user} />
        ) : (
          <UserGroups user={user} />
        )}
      </DrawerBody>
      <DrawerFooter>
        {tab === "details" && (
          <Button appearance="primary" disabled={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        )}
        <Button onClick={onClose}>{tab === "details" ? "Cancel" : "Close"}</Button>
        <Button icon={<DeleteRegular />} disabled={self} title={self ? "You can't delete your own account." : undefined}
                onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DrawerFooter>
      {resetting && (
        <Dialog open onOpenChange={(_, d) => !d.open && setResetting(false)}>
          <DialogSurface>
            <form onSubmit={(e) => {
              e.preventDefault();
              reset.mutate();
            }}>
              <DialogBody>
                <DialogTitle>Reset password for {user.display_name || user.username}</DialogTitle>
                <DialogContent className="stack">
                  <Field label="New password" hint="At least 12 characters. Tell them in person; they should change it after signing in.">
                    <Input type="password" value={password} autoComplete="new-password" onChange={(_, d) => setPassword(d.value)} />
                  </Field>
                  <ErrorBar error={reset.error} />
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => setResetting(false)}>Cancel</Button>
                  <Button appearance="primary" type="submit" disabled={password.length < 12 || reset.isPending}>
                    Reset password
                  </Button>
                </DialogActions>
              </DialogBody>
            </form>
          </DialogSurface>
        </Dialog>
      )}
      {deleting && (
        <DeleteUser user={user} onClose={() => setDeleting(false)} onDeleted={() => {
          void client.invalidateQueries({ queryKey: ["users"] });
          void client.invalidateQueries({ queryKey: ["groups"] });
          onClose();
        }} />
      )}
    </OverlayDrawer>
  );
}

/** The People page: add people, change their role, and turn accounts on or off. */
export function Users() {
  const client = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<User[]>("/users") });
  const patch = useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Partial<User>) => api.patch(`/users/${encodeURIComponent(id)}`, body),
    onSettled: () => void client.invalidateQueries({ queryKey: ["users"] }),
  });
  const name = (u: User) => u.display_name || u.username;
  const me = useOutletContext<Me | undefined>();
  const [open, setOpen] = useState<User | null>(null);
  // a role change or turning someone off takes effect at once, so it is asked about first
  const [asking, setAsking] = useState<{ user: User; body: Partial<User>; question: string } | null>(null);
  const roleName = (r: Role) => ROLES.find((x) => x.id === r)?.name ?? r;

  return (
    <Page title="People" commands={<NewUser />}
          tip="Household members use dashboards and do not need an authenticator app; Admins do. Open a person to see what they can use, reset their password or sign them out everywhere.">
      <ErrorBar error={users.error ?? patch.error} />
      <DataTable<User>
        label="Users"
        storageKey="users"
        rows={users.data ?? []}
        rowKey={(u) => u.id}
        onOpen={setOpen}
        search={(u) => `${u.username} ${u.display_name} ${u.role}`}
        filters={[
          { id: "disabled", label: "Disabled", test: (u) => !u.enabled },
          { id: "admins", label: "Admins", test: (u) => u.role === "admin" },
        ]}
        columns={[
          { label: "Name", sort: (u) => name(u).toLowerCase(), render: name },
          { label: "Username", sort: (u) => u.username, render: (u) => u.username },
          {
            label: "Role",
            sort: (u) => u.role,
            render: (u) => (
              <Select
                aria-label={`Role for ${name(u)}`}
                value={u.role}
                onChange={(_, d) => d.value !== u.role && setAsking({
                  user: u, body: { role: d.value as Role },
                  question: `Change ${name(u)} from ${roleName(u.role)} to ${roleName(d.value as Role)}? It takes effect straight away.`,
                })}
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            ),
          },
          {
            label: "Enabled",
            render: (u) => (
              <Switch
                aria-label={`${name(u)} enabled`}
                checked={u.enabled}
                onChange={(_, d) => d.checked
                  ? patch.mutate({ id: u.id, enabled: true })
                  : setAsking({ user: u, body: { enabled: false },
                                question: `Turn off ${name(u)}'s account? They can't sign in until you turn it back on.` })}
              />
            ),
          },
          { id: "mfa", label: "Authenticator", sort: (u) => (u.has_totp ? 1 : 0),
            render: (u) => (u.has_totp ? "Set up" : "Not set up") },
          { id: "last", label: "Last sign-in", sort: (u) => u.last_sign_in ?? "",
            render: (u) => (u.last_sign_in ? when(u.last_sign_in) : "Never") },
          {
            label: "Expires",
            render: (u) => (
              <Input
                type="date"
                aria-label={`Account expiry for ${name(u)}`}
                value={u.expires_at?.slice(0, 10) ?? ""}
                onChange={(_, d) =>
                  d.value && patch.mutate({ id: u.id, expires_at: new Date(`${d.value}T23:59:59`).toISOString() })
                }
              />
            ),
          },
          {
            label: "Actions",
            render: (u) => (
              <Button size="small" icon={<EditRegular />} aria-label={`Open ${name(u)}`} onClick={() => setOpen(u)} />
            ),
          },
        ]}
      />
      {asking && (
        <Dialog open onOpenChange={(_, d) => !d.open && setAsking(null)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>Are you sure?</DialogTitle>
              <DialogContent>{asking.question}</DialogContent>
              <DialogActions>
                <Button onClick={() => setAsking(null)}>Cancel</Button>
                <Button appearance="primary" onClick={() => {
                  patch.mutate({ id: asking.user.id, ...asking.body });
                  setAsking(null);
                }}>
                  Yes, change it
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      {open && <UserDrawer user={open} self={me?.kind === "user" && me.id === open.id} onClose={() => setOpen(null)} />}
    </Page>
  );
}
