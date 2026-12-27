import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Select, Tab,
  MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, TabList,
} from "@fluentui/react-components";
import { AddRegular, PlayRegular } from "@fluentui/react-icons";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { parse } from "yaml";
import { api, message } from "../api/client";
import type { Listed, Trace } from "../api/types";
import { YamlEditor } from "../editor/YamlEditor";
import { useLeaveGuard } from "./LeaveGuard";
import { Outcome } from "./outcome";
import { DownloadButton, UploadButton } from "./transfer";
import { DataTable, DeleteButton, ErrorBar, Page, when } from "./Page";
import { RECIPES, type Recipe } from "./recipes";
import { SentenceBuilder, useChoices } from "./SentenceBuilder";
import { fromYaml, problem, toYaml } from "./sentence";
import { TestCenter } from "./TestCenter";
import { Traces } from "./Traces";

type Kinds = "automations" | "sequences";

function RunButton({ kinds, item }: { kinds: Kinds; item: Listed }) {
  const run = useMutation({ mutationFn: () => api.post(`/${kinds}/${encodeURIComponent(item.id)}/run`) });
  if (!item.allowed) return null;
  return (
    <span className="row start">
      <Button size="small" icon={<PlayRegular />} aria-label={`Run ${item.name}`} disabled={run.isPending}
              onClick={() => run.mutate()}>
        Run
      </Button>
      <span role="status" className="muted">
        {run.isSuccess && "Started."}
        {run.isError && message(run.error)}
      </span>
    </span>
  );
}

interface Row extends Listed {
  kinds: Kinds;
}
interface Run {
  started_at: string;
  trace: Trace;
}

/** Automations and routines in one list: a type column and filter, the last outcome with when it ran. */
function AutomationList() {
  const automations = useQuery({ queryKey: ["automations"], queryFn: () => api.get<Listed[]>("/automations") });
  const sequences = useQuery({ queryKey: ["sequences"], queryFn: () => api.get<Listed[]>("/sequences") });
  const rows: Row[] = [
    ...(automations.data ?? []).map((r) => ({ ...r, kinds: "automations" as const })),
    ...(sequences.data ?? []).map((r) => ({ ...r, kinds: "sequences" as const })),
  ];
  const last = useQueries({
    queries: rows.map((r) => ({
      queryKey: ["traces", r.kinds, r.id],
      queryFn: () => api.get<Run[]>(`/${r.kinds}/${encodeURIComponent(r.id)}/traces`).catch(() => [] as Run[]),
      enabled: r.allowed,
    })),
  });
  const latest = (r: Row): Run | undefined => last[rows.indexOf(r)]?.data?.[0];
  return (
    <>
      <ErrorBar error={automations.error ?? sequences.error} />
      <DataTable<Row>
        label="Automations and routines"
        rows={rows}
        rowKey={(r) => `${r.kinds}/${r.id}`}
        search={(r) => r.name}
        storageKey="automations"
        initialFilter={useSearchParams()[0].get("filter")}
        initialSort={{ col: "Name", up: true }}
        filters={[
          { id: "automations", group: "type", label: "Automations", test: (r) => r.kinds === "automations" },
          { id: "sequences", group: "type", label: "Routines", test: (r) => r.kinds === "sequences" },
          { id: "off", group: "state", label: "Turned off", test: (r) => r.enabled === false },
          { id: "failed", group: "state", label: "Last run failed", test: (r) => latest(r)?.trace.outcome === "failed" },
          { id: "never", group: "state", label: "Never run", test: (r) => r.allowed && last[rows.indexOf(r)]?.isSuccess === true && !latest(r) },
        ]}
        columns={[
          {
            label: "Name",
            required: true,
            sort: (r) => r.name.toLowerCase(),
            render: (r) => (r.allowed ? <Link to={`/admin/automations/${r.kinds}/${r.id}`}>{r.name}</Link> : r.name),
          },
          { id: "type", label: "Type", sort: (r) => r.kinds, render: (r) => (r.kinds === "automations" ? "Automation" : "Routine") },
          { id: "status", label: "Status", sort: (r) => (r.enabled === false ? 1 : 0),
            render: (r) => (r.kinds === "sequences" ? "" : r.enabled === false
              ? <span className="pill">Turned off</span> : r.enabled ? <span className="pill good">On</span> : "") },
          { id: "when", label: "Starts", sort: (r) => (r.when ?? "").toLowerCase(), render: (r) => r.when ?? "" },
          // turned-off and event-driven rows have no next run: they sort after the ones that do
          { id: "next_run", label: "Next run", sort: (r) => (r.enabled === false ? "" : r.next_run) ?? "9999",
            render: (r) => (r.enabled === false ? "" : r.next_run ? when(r.next_run) : "") },
          { id: "last_run", label: "Last run", sort: (r) => latest(r)?.started_at ?? "",
            render: (r) => <Outcome outcome={latest(r)?.trace.outcome} at={when(latest(r)?.started_at ?? null)}
                                    never={r.allowed ? "Never run" : ""} /> },
          { label: "Actions", required: true, render: (r) => <RunButton kinds={r.kinds} item={r} /> },
        ]}
      />
    </>
  );
}

/** Which folder a YAML file belongs in, and its id, read from its top-level key; null when it is neither. */
export function yamlKind(text: string): { kinds: Kinds; id: string } | null {
  try {
    const doc = parse(text, { version: "1.1" }) as Record<string, { id?: unknown } | undefined> | null;
    for (const [key, kinds] of [["automation", "automations"], ["sequence", "sequences"]] as const) {
      const id = doc?.[key]?.id;
      if (typeof id === "string" && id) return { kinds, id };
    }
  } catch {
    // not YAML: handled as "neither"
  }
  return null;
}

export function Automations() {
  const navigate = useNavigate();
  const created = useLocation().state?.created as { kinds: Kinds; id: string; name: string } | undefined;
  const [dismissed, setDismissed] = useState(false);
  const client = useQueryClient();
  const imp = useMutation({
    // create=true: an import never replaces an automation or routine with the same id
    mutationFn: async (text: string) => {
      const k = yamlKind(text);
      if (!k) throw new Error("That file isn't an automation or a routine: it needs a top-level automation: or sequence: with an id.");
      await api.put(`/${k.kinds}/${encodeURIComponent(k.id)}?create=true`, { yaml: text });
      return k;
    },
    onSuccess: async (k) => {
      await client.invalidateQueries({ queryKey: [k.kinds] });
      navigate(`/admin/automations/${k.kinds}/${k.id}`);
    },
  });
  return (
    <Page
      title="Automations"
      tip="An automation is a start (a time, a device changing) and the steps that follow. Create one, then use its Test tab to run it with pretend values: nothing real switches."
      commands={
        <>
          <Button appearance="primary" icon={<AddRegular />} onClick={() => navigate("/admin/automations/new")}>
            New automation
          </Button>
          <UploadButton label="Import YAML" accept=".yaml,.yml" disabled={imp.isPending}
                        onFile={(_, text) => imp.mutate(text)} />
          <Button onClick={() => navigate("/admin/test-center")}>Test Center</Button>
        </>
      }
    >
      <ErrorBar error={imp.error} />
      {created && !dismissed && (
        <MessageBar intent="success" role="status">
          <MessageBarBody>
            <MessageBarTitle>{created.name} is saved and on.</MessageBarTitle>
            Want to check it first? The Test Center runs it with pretend values.
          </MessageBarBody>
          <MessageBarActions
            containerAction={<Button appearance="transparent" aria-label="Dismiss" onClick={() => setDismissed(true)}>Dismiss</Button>}
          >
            <Button onClick={() => navigate("/admin/test-center")}>Run in Test Center</Button>
            <Button onClick={() => navigate(`/admin/automations/${created.kinds}/${created.id}`)}>Open it</Button>
          </MessageBarActions>
        </MessageBar>
      )}
      <AutomationList />
    </Page>
  );
}

/** Lines only on one side are marked; enough to see what a save changes. */
function Diff({ before, after }: { before: string; after: string }) {
  const a = before.split("\n"), b = after.split("\n");
  const inA = new Set(a), inB = new Set(b);
  return (
    <div className="diff">
      <div>
        <h3>Before</h3>
        <pre>{a.map((l, i) => <div key={i} className={inB.has(l) ? undefined : "removed"}>{l || " "}</div>)}</pre>
      </div>
      <div>
        <h3>After</h3>
        <pre>{b.map((l, i) => <div key={i} className={inA.has(l) ? undefined : "added"}>{l || " "}</div>)}</pre>
      </div>
    </div>
  );
}

function RecipePicker({ onDone }: { onDone: (made: { kinds: Kinds; id: string; name: string }) => void }) {
  const client = useQueryClient();
  const choices = useChoices();
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: async (r: Recipe) => {
      let last = { kinds: "automations" as Kinds, id: "", name: r.title };
      for (const doc of r.build(values)) {
        last = { kinds: "automations", id: doc.automation.id, name: doc.automation.name || r.title };
        // create=true: the server refuses rather than replacing an automation with the same id
        await api.put(`/automations/${encodeURIComponent(doc.automation.id)}?create=true`, { yaml: toYaml(doc) });
      }
      return last;
    },
    onSuccess: (made) => {
      void client.invalidateQueries({ queryKey: ["automations"] });
      onDone(made);
    },
  });
  if (!recipe) {
    return (
      <ul className="recipes">
        {RECIPES.map((r) => (
          <li key={r.id}>
            <Button disabled={r.later} onClick={() => setRecipe(r)}>
              {r.title}
              {r.later && " (coming later)"}
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  const options = (kind: string) =>
    kind === "device" ? choices.devices : kind === "routine" ? choices.routines : kind === "script" ? choices.scripts : null;
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      create.mutate(recipe);
    }}>
      <h2>{recipe.title}</h2>
      {recipe.blanks.map((b) => {
        const opts = options(b.kind);
        return (
          <Field key={b.id} label={b.label}>
            {opts ? (
              <Select value={values[b.id] ?? ""} onChange={(_, d) => setValues({ ...values, [b.id]: d.value })}>
                <option value="">Choose…</option>
                {opts.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}
              </Select>
            ) : (
              <Input value={values[b.id] ?? ""} placeholder={b.example}
                     onChange={(_, d) => setValues({ ...values, [b.id]: d.value })} />
            )}
          </Field>
        );
      })}
      <ErrorBar error={create.error} />
      <div className="row start">
        <Button onClick={() => setRecipe(null)}>Back</Button>
        <Button appearance="primary" type="submit"
                disabled={recipe.blanks.some((b) => !values[b.id]) || create.isPending}>
          Create
        </Button>
      </div>
    </form>
  );
}

/** Nothing chosen yet: no name, no device, so nothing can be saved by accident. */
const BLANK = `automation:
  id: ""
  name: ""
  triggers:
    - type: "time"
      at: "07:00"
  actions:
    - type: "call"
      target: ""
      command: "turn_on"
`;

export function AutomationEditor() {
  const params = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const isNew = !params.id;
  const kinds = (params.kinds ?? "automations") as Kinds;
  const doc = useQuery({
    queryKey: ["doc", kinds, params.id],
    queryFn: () => api.get<{ name: string; yaml: string }>(`/${kinds}/${encodeURIComponent(params.id ?? "")}`),
    enabled: !isNew,
  });
  const [edited, setEdited] = useState<string>();
  const [tab, setTab] = useState(kinds === "sequences" ? "advanced" : "simple");
  const [reviewing, setReviewing] = useState(false);
  const original = isNew ? "" : (doc.data?.yaml ?? "");
  const text = edited ?? (isNew ? "" : original);
  const guard = useLeaveGuard(text !== original && text !== "");
  const sentence = kinds === "automations" && text ? fromYaml(text) : null;
  const id = params.id ?? (() => {
    try {
      const parsed: unknown = parse(text, { version: "1.1" });
      return String((parsed as { automation?: { id?: unknown } }).automation?.id ?? "");
    } catch {
      return "";
    }
  })();
  const save = useMutation({
    mutationFn: () => api.put(`/${kinds}/${encodeURIComponent(id)}${isNew ? "?create=true" : ""}`, { yaml: text }),
    onSuccess: () => {
      setReviewing(false);
      void client.invalidateQueries({ queryKey: [kinds] });
      void client.invalidateQueries({ queryKey: ["doc", kinds, id] });
      if (isNew) {
        guard.allow();
        // go back to the list so the new item is visible, with a confirmation there
        navigate("/admin/automations", { state: { created: { kinds, id, name: sentence?.automation.name.trim() || id } } });
      }
      else setEdited(undefined);
    },
    onError: () => setReviewing(false),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/${kinds}/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      client.removeQueries({ queryKey: ["doc", kinds, id] });
      await client.invalidateQueries({ queryKey: [kinds] });
      guard.allow();
      navigate("/admin/automations");
    },
  });
  const changed = text !== original && text !== "";
  const missing = tab === "simple" && sentence ? problem(sentence) : null;
  const blockedHere = (tab === "simple" && !sentence) || missing !== null;
  const saved = useLocation().state?.saved === true;

  return (
    <Page
      title={doc.data?.name ?? (isNew ? (sentence?.automation.name.trim() || "New automation") : "Automation")}
      commands={
        <>
          <Button appearance="primary" disabled={!changed || blockedHere || !id || save.isPending}
                  onClick={() => setReviewing(true)}>
            Save
          </Button>
          {!isNew && doc.data && <DownloadButton filename={`${id}.yaml`} text={original} />}
          {!isNew && doc.data && (
            <DeleteButton what={kinds === "sequences" ? "routine" : "automation"} name={doc.data.name}
                          pending={remove.isPending} onDelete={() => remove.mutate()} />
          )}
        </>
      }
    >
      {guard.dialog}
      <ErrorBar error={doc.error ?? save.error ?? remove.error} />
      {(save.isSuccess || saved) && !changed && (
        <MessageBar intent="success" role="status">
          <MessageBarBody>Saved. Your changes are live.</MessageBarBody>
        </MessageBar>
      )}
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(String(d.value))}>
        <Tab value="simple" aria-label="Simple">Simple</Tab>
        <Tab value="advanced" aria-label="Advanced">Advanced</Tab>
        {!isNew && <Tab value="runs" aria-label="Runs">Runs</Tab>}
        <Tab value="test" aria-label="Test">Test</Tab>
      </TabList>
      {tab === "simple" && (
        isNew && !text ? (
          <div className="stack">
            <p>Start from a recipe, or from a blank automation.</p>
            <RecipePicker onDone={(created) => navigate("/admin/automations", { state: { created } })} />
            <div><Button onClick={() => setEdited(BLANK)}>Start blank</Button></div>
          </div>
        ) : sentence ? (
          <SentenceBuilder sentence={sentence} deriveId={isNew} onChange={(s) => setEdited(toYaml(s))} />
        ) : (
          <p className="muted">
            {kinds === "sequences"
              ? "Routines are edited in Advanced."
              : "This automation uses features the Simple view can't show; use Advanced."}
          </p>
        )
      )}
      {tab === "advanced" && (
        <YamlEditor label="YAML" value={text} onChange={setEdited} schema={kinds === "sequences" ? "sequence" : "automation"} />
      )}
      {tab === "runs" && params.id && <Traces kinds={kinds} id={params.id} />}
      {tab === "test" && id && (
        <TestCenter draft={{ kind: kinds === "sequences" ? "sequence" : "automation", id, yaml: text }} />
      )}
      <Dialog open={reviewing} onOpenChange={(_, d) => setReviewing(d.open)}>
        <DialogSurface className="wide-dialog">
          <DialogBody>
            <DialogTitle>Save these changes?</DialogTitle>
            <DialogContent>
              <Diff before={original} after={text} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setReviewing(false)}>Keep editing</Button>
              <Button appearance="primary" disabled={save.isPending} onClick={() => save.mutate()}>
                Save changes
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </Page>
  );
}
