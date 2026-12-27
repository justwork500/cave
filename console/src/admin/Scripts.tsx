import {
  Badge, Button, Checkbox, Field, Input, MessageBar, MessageBarBody, Select,
} from "@fluentui/react-components";
import { PlayRegular } from "@fluentui/react-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, message } from "../api/client";
import type { Me } from "../api/types";
import { YamlEditor } from "../editor/YamlEditor";
import { useLeaveGuard } from "./LeaveGuard";
import { slugOf } from "./Dashboards";
import { Outcome } from "./outcome";
import { DownloadButton, UploadButton } from "./transfer";
import { CreateButton, DataTable, DeleteButton, ErrorBar, Page, when } from "./Page";

interface Param {
  type: "int" | "float" | "str" | "bool";
  default: unknown;
  min: number | null;
  max: number | null;
  choices: string[] | null;
}

interface Script {
  file: string;
  name: string;
  language: "ps1" | "py" | "sh";
  text: string;
  header: { name: string; target: string; timeout: string; params: Record<string, Param>; secrets: string[] };
}

interface Run {
  id: number;
  started_by: string;
  started_at: string;
  duration_ms: number | null;
  outcome: string;
  log: string[];
  result: unknown;
}

const LANGUAGE = { ps1: "PowerShell", py: "Python", sh: "Shell" } as const;
/** One colour per language, so the badge tells them apart at a glance. */
const BADGE = { ps1: "informative", py: "success", sh: "warning" } as const;
const EDITOR = { ps1: "powershell", py: "python", sh: "shell" } as const;

interface Listed {
  file: string;
  name: string;
  language: Script["language"];
  allowed: boolean;
  last_outcome: string | null;
  last_run_at: string | null;
}

/** A new script: the header CAVE reads, and a few lines that work, in the chosen language. */
export function starterScript(language: Script["language"], name: string): string {
  const title = JSON.stringify(name);
  if (language === "ps1") {
    return `<#
cave:
  name: ${title}
#>
@{ status = "ok" } | ConvertTo-Json -Compress
`;
  }
  if (language === "py") {
    return `#!/usr/bin/env python3
# cave:
#   name: ${title}
import json
print(json.dumps({"status": "ok"}))
`;
  }
  return `#!/usr/bin/env bash
# cave:
#   name: ${title}
set -euo pipefail
echo '{"status":"ok"}'
`;
}

/** Only the server decides; this hides the editing controls from people it would refuse. Unknown counts as allowed. */
function useCanEdit(): boolean {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/me"), retry: false });
  return me.data?.features === undefined || me.data.features.includes("feature:edit_scripts");
}

const runs = (file: string) => api.get<Run[]>(`/scripts/${encodeURIComponent(file)}/runs`);

/** The Scripts page: every script with its language and how its last run ended. */
export function Scripts() {
  const list = useQuery({
    queryKey: ["scripts"],
    queryFn: () => api.get<Listed[]>("/scripts"),
  });
  const client = useQueryClient();
  const canEdit = useCanEdit();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<Script["language"]>("py");
  const slug = slugOf(name);
  const file = `${slug}.${language}`;
  const create = useMutation({
    // create=true: the server refuses rather than replacing a script with the same file name
    mutationFn: () => api.put(`/scripts/${encodeURIComponent(file)}?create=true`, { text: starterScript(language, name.trim()) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["scripts"] });
      navigate(`/admin/scripts/${encodeURIComponent(file)}`);
    },
  });
  const upload = useMutation({
    // create=true: an upload never replaces a script that has the same file name
    mutationFn: ({ name: file, text }: { name: string; text: string }) =>
      api.put(`/scripts/${encodeURIComponent(file)}?create=true`, { text }),
    onSuccess: async (_, v) => {
      await client.invalidateQueries({ queryKey: ["scripts"] });
      navigate(`/admin/scripts/${encodeURIComponent(v.name)}`);
    },
  });
  const rows = list.data ?? [];
  return (
    <Page
      title="Scripts"
      commands={canEdit && (
        <>
          <CreateButton label="New script" create="Create script" canCreate={Boolean(slug)} pending={create.isPending}
                        onCreate={() => create.mutate()}>
            <Field label="Name">
              <Input aria-label="New script name" value={name} onChange={(_, d) => setName(d.value)} />
            </Field>
            <Field label="Language" hint="PowerShell 7, Python 3 or Bash. Scripts run in a sandbox.">
              <Select aria-label="New script language" value={language}
                      onChange={(_, d) => setLanguage(d.value as Script["language"])}>
                {(["py", "ps1", "sh"] as const).map((l) => <option key={l} value={l}>{LANGUAGE[l]}</option>)}
              </Select>
            </Field>
          </CreateButton>
          <UploadButton label="Upload script" accept=".py,.ps1,.sh" disabled={upload.isPending}
                        onFile={(name, text) => upload.mutate({ name, text })} />
        </>
      )}
    >
      <ErrorBar error={list.error ?? create.error ?? upload.error} />
      <DataTable<Listed>
        label="Scripts"
        storageKey="scripts"
        rows={rows}
        rowKey={(s) => s.file}
        search={(s) => `${s.name} ${s.file}`}
        initialSort={{ col: "Name", up: true }}
        filters={[
          ...(["py", "ps1", "sh"] as const).map((l) => ({
            id: l, group: "language", label: LANGUAGE[l], test: (s: Listed) => s.language === l,
          })),
          { id: "failed", group: "state", label: "Last run failed",
            test: (s) => s.last_outcome === "failed" || s.last_outcome === "timed_out" },
          { id: "never", group: "state", label: "Never run", test: (s) => !s.last_outcome },
        ]}
        columns={[
          { label: "Name", sort: (s) => s.name.toLowerCase(),
            render: (s) => (
              <>
                <Link to={`/admin/scripts/${encodeURIComponent(s.file)}`}>{s.name}</Link>
                <span className="sub">{s.file}</span>
              </>
            ) },
          { label: "Language", sort: (s) => LANGUAGE[s.language],
            render: (s) => <Badge appearance="tint" color={BADGE[s.language]}>{LANGUAGE[s.language]}</Badge> },
          { label: "Last run", sort: (s) => s.last_run_at ?? "",
            render: (s) => <Outcome outcome={s.last_outcome} at={when(s.last_run_at)} never="Never run" /> },
        ]}
      />
    </Page>
  );
}

function initial(params: Record<string, Param>) {
  return Object.fromEntries(Object.entries(params).map(([k, p]) => [k, p.default ?? (p.type === "bool" ? false : "")]));
}

function TestRun({ script }: { script: Script }) {
  const client = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>(() => initial(script.header.params));
  const run = useMutation({
    mutationFn: () => api.post<{ result: unknown }>(`/scripts/${encodeURIComponent(script.file)}/run`, { params: values }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["script-runs", script.file] });
      void client.invalidateQueries({ queryKey: ["scripts"] });
    },
  });
  const set = (k: string, v: unknown) => setValues({ ...values, [k]: v });
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      run.mutate();
    }}>
      <h2>Test run</h2>
      {Object.entries(script.header.params).map(([k, p]) => {
        const v = values[k];
        if (p.type === "bool") return <Checkbox key={k} label={k} checked={v === true} onChange={(_, d) => set(k, d.checked === true)} />;
        if (p.choices) {
          return (
            <Field key={k} label={k}>
              <Select value={String(v)} onChange={(_, d) => set(k, d.value)}>
                {p.choices.map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
          );
        }
        const numeric = p.type === "int" || p.type === "float";
        const hint = numeric && (p.min !== null || p.max !== null) ? `From ${p.min ?? "any"} to ${p.max ?? "any"}.` : undefined;
        return (
          <Field key={k} label={k} hint={hint}>
            <Input
              type={numeric ? "number" : "text"}
              step={p.type === "float" ? "any" : 1}
              min={p.min ?? undefined}
              max={p.max ?? undefined}
              value={v === undefined || v === null ? "" : String(v)}
              onChange={(_, d) => set(k, numeric ? (d.value === "" ? "" : Number(d.value)) : d.value)}
            />
          </Field>
        );
      })}
      <div className="row start">
        <Button appearance="primary" type="submit" icon={<PlayRegular />} disabled={run.isPending}>
          Test run
        </Button>
      </div>
      {run.isSuccess && (
        <div role="status">
          <p>Finished. The script returned:</p>
          <pre className="output">{JSON.stringify(run.data.result, null, 2)}</pre>
        </div>
      )}
      {run.isError && (
        <div role="alert" className="run-failed">
          <p>The run failed. The last lines it printed:</p>
          <pre className="output">{message(run.error)}</pre>
        </div>
      )}
    </form>
  );
}

/** Edit one script, test-run it with parameters, and see its recent runs. */
export function ScriptEditor() {
  const { file = "" } = useParams();
  const client = useQueryClient();
  const script = useQuery({ queryKey: ["script", file], queryFn: () => api.get<Script>(`/scripts/${encodeURIComponent(file)}`) });
  const log = useQuery({ queryKey: ["script-runs", file], queryFn: () => runs(file) });
  const canEdit = useCanEdit();
  const [text, setText] = useState<string>();
  const guard = useLeaveGuard(text !== undefined && text !== script.data?.text);
  const save = useMutation({
    mutationFn: () => api.put<Script>(`/scripts/${encodeURIComponent(file)}`, { text }),
    onSuccess: (s) => {
      client.setQueryData(["script", file], s);
      setText(undefined);
    },
  });
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => api.del(`/scripts/${encodeURIComponent(file)}`),
    onSuccess: async () => {
      client.removeQueries({ queryKey: ["script", file] });
      await client.invalidateQueries({ queryKey: ["scripts"] });
      guard.allow();
      navigate("/admin/scripts");
    },
  });
  const s = script.data;
  return (
    <Page
      title={s?.name ?? file}
      commands={(
        <>
          {s && <DownloadButton filename={s.file} text={text ?? s.text} />}
          {canEdit && (
            <>
              <Button appearance="primary" disabled={text === undefined || text === s?.text || save.isPending}
                      onClick={() => save.mutate()}>
                Save
              </Button>
              {s && <DeleteButton what="script" name={s.name} pending={remove.isPending} onDelete={() => remove.mutate()} />}
            </>
          )}
        </>
      )}
    >
      {guard.dialog}
      <ErrorBar error={script.error ?? save.error ?? remove.error} />
      {s && (
        <>
          <p className="muted">
            {LANGUAGE[s.language]}, runs in the {s.header.target}, stops after {s.header.timeout.replace(/^PT/, "").toLowerCase()}.
          </p>
          {s.header.secrets.length > 0 && (
            <MessageBar intent="warning">
              <MessageBarBody>
                This script uses secrets ({s.header.secrets.join(", ")}). Only an Admin can save this.
              </MessageBarBody>
            </MessageBar>
          )}
          {!canEdit && (
            <MessageBar intent="info">
              <MessageBarBody>You can run this script but not change it. Ask an Admin if it needs editing.</MessageBarBody>
            </MessageBar>
          )}
          <YamlEditor label="Script" readOnly={!canEdit} language={EDITOR[s.language]} value={text ?? s.text} onChange={setText} />
          <TestRun script={s} />
          <section className="stack">
            <h2>Runs</h2>
            {log.data?.length === 0 && <p className="muted">No runs yet.</p>}
            {log.data?.map((r) => (
              <details key={r.id} className="run">
                <summary>
                  {when(r.started_at)}: {r.outcome.replaceAll("_", " ")}
                  {r.duration_ms !== null && ` in ${(r.duration_ms / 1000).toFixed(1)} s`}, by {r.started_by}
                </summary>
                <pre className="output">{r.log.join("\n") || "(nothing printed)"}</pre>
              </details>
            ))}
          </section>
        </>
      )}
    </Page>
  );
}
