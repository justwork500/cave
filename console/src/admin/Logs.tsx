import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { Button } from "@fluentui/react-components";
import { DataTable, ErrorBar, Page, when } from "./Page";

interface AuditEntry {
  time: string;
  actor: string;
  actor_name?: string | null;
  action: string;
  target: string | null;
  target_name?: string | null;
  old: unknown;
  new: unknown;
}

interface SignIn {
  username: string;
  at: string;
  result: string;
  ip: string;
}

/** A person or group by name, with the id still there to tell apart two with the same name. */
const who = (ref: string | null, name?: string | null) => (!ref ? "" : name ? `${name} (${ref})` : ref);
const label = (ref: string | null, name?: string | null) => (!ref ? "" : (name ?? ref));

/** Text stays text, with its line breaks; anything else is shown as indented JSON. */
export const show = (v: unknown) =>
  v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 2);

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** The rows as a CSV file the person can keep: what the table shows, with the full before and after. */
export function toCsv(rows: AuditEntry[]): string {
  const head = ["When", "Who", "What", "On", "Before", "After"].join(",");
  const body = rows.map((e) => [e.time, who(e.actor, e.actor_name), e.action, who(e.target, e.target_name),
                                show(e.old), show(e.new)].map(csvCell).join(","));
  return [head, ...body].join("\r\n");
}

/** The sign-in log as a CSV file: when, who, what happened and from where. */
export function signInsCsv(rows: SignIn[]): string {
  return [["When", "Username", "Result", "From"].join(","),
          ...rows.map((s) => [s.at, s.username, s.result, s.ip].map(csvCell).join(","))].join("\r\n");
}

function saveCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const DAY = 24 * 60 * 60 * 1000;
const since = (days: number) => (e: AuditEntry) => Date.now() - new Date(e.time).getTime() <= days * DAY;

/** The audit log: every user, access and config change, newest first. */
export function Audit() {
  const log = useQuery({ queryKey: ["audit"], queryFn: () => api.get<AuditEntry[]>("/audit?limit=1000") });
  return (
    <Page
      title="Audit log"
      commands={
        <Button disabled={!log.data?.length} onClick={() => saveCsv("cave-audit", toCsv(log.data ?? []))}>
          Export CSV
        </Button>
      }
    >
      <ErrorBar error={log.error} />
      <DataTable<AuditEntry>
        label="Audit log"
        storageKey="audit"
        rows={log.data ?? []}
        rowKey={(e) => `${e.time}|${e.action}|${e.target ?? ""}|${e.actor}`}
        search={(e) => `${who(e.actor, e.actor_name)} ${e.action} ${who(e.target, e.target_name)}`}
        filters={[
          { id: "day", label: "Last 24 hours", test: since(1) },
          { id: "week", label: "Last 7 days", test: since(7) },
          { id: "month", label: "Last 30 days", test: since(30) },
        ]}
        columns={[
          { label: "When", sort: (e) => e.time, render: (e) => when(e.time) },
          { label: "Who", sort: (e) => e.actor, render: (e) => <span title={e.actor}>{label(e.actor, e.actor_name)}</span> },
          { label: "What", sort: (e) => e.action, render: (e) => e.action },
          { label: "On", render: (e) => <span title={e.target ?? undefined}>{label(e.target, e.target_name)}</span> },
          { label: "Before", render: (e) => <pre className="value">{show(e.old)}</pre> },
          { label: "After", render: (e) => <pre className="value">{show(e.new)}</pre> },
        ]}
      />
    </Page>
  );
}

/** The sign-in log: who signed in, from where, and failed attempts. */
export function SignIns() {
  const log = useQuery({ queryKey: ["signins"], queryFn: () => api.get<SignIn[]>("/signin-log?limit=1000") });
  const results = [...new Set((log.data ?? []).map((s) => s.result))];
  return (
    <Page
      title="Sign-in log"
      commands={
        <Button disabled={!log.data?.length} onClick={() => saveCsv("cave-signins", signInsCsv(log.data ?? []))}>
          Export CSV
        </Button>
      }
    >
      <ErrorBar error={log.error} />
      <DataTable<SignIn>
        label="Sign-in log"
        storageKey="signins"
        rows={log.data ?? []}
        rowKey={(s) => `${s.at}|${s.username}|${s.ip}`}
        search={(s) => `${s.username} ${s.ip}`}
        filters={results.map((r) => ({ id: r, label: r.charAt(0).toUpperCase() + r.slice(1), test: (s) => s.result === r }))}
        columns={[
          { label: "When", sort: (s) => s.at, render: (s) => when(s.at) },
          { label: "Username", sort: (s) => s.username, render: (s) => s.username },
          { label: "Result", sort: (s) => s.result, render: (s) => s.result },
          { label: "From", sort: (s) => s.ip, render: (s) => s.ip },
        ]}
      />
    </Page>
  );
}
