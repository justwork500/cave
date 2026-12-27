import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Tab, TabList,
} from "@fluentui/react-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { parseDocument } from "yaml";
import { useNavigate, useParams } from "react-router";
import { api } from "../api/client";
import type { DashboardView, Listed } from "../api/types";
import { YamlEditor } from "../editor/YamlEditor";
import { DashboardBody } from "../pages/Dashboard";
import { dashboardPath } from "../app/nav";
import { load, save as savePref } from "../app/prefs";
import { Builder } from "./builder/Builder";
import { type Draft, hasComments, parseDraft, writeDraft } from "./builder/model";
import { useLeaveGuard } from "./LeaveGuard";
import { CreateButton, DataTable, DeleteButton, ErrorBar, Page, RenameDialog } from "./Page";

/** "Garage tablet" → "garage_tablet": the file name the server accepts. */
export const slugOf = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);

/** The dashboard's file with a new title; comments and layout in it are kept. */
export function withTitle(yaml: string, name: string): string {
  const doc = parseDocument(yaml);
  doc.setIn(["dashboard", "title"], name);
  return doc.toString();
}

/** Renaming changes the title people see, not the file name: links, access and the default dashboard stay as they are. */
function useRename(slug: string, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const doc = await api.get<{ name: string; yaml: string }>(`/dashboards/${encodeURIComponent(slug)}`);
      await api.put(`/dashboards/${encodeURIComponent(slug)}`, { yaml: withTitle(doc.yaml, name) });
    },
    onSuccess: async () => {
      await client.invalidateQueries();
      onDone();
    },
  });
}

function RenameDashboard({ slug, name, onClose }: { slug: string; name: string; onClose: () => void }) {
  const rename = useRename(slug, onClose);
  return <RenameDialog what="dashboard" current={name} pending={rename.isPending} error={rename.error}
                       onSave={(n) => rename.mutate(n)} onClose={onClose} />;
}

const starter = (name: string) => `dashboard:
  title: ${JSON.stringify(name)}
  views:
    - id: main
      title: Main
      sections:
        - title: Main
          cards: []
`;

export function Dashboards() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ["dashboards"], queryFn: () => api.get<Listed[]>("/dashboards") });
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<Listed | null>(null);
  const slug = slugOf(name);
  const create = useMutation({
    // create=true: the server refuses rather than replacing a dashboard with the same name
    mutationFn: () => api.put(`/dashboards/${slug}?create=true`, { yaml: starter(name.trim()) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["dashboards"] });
      navigate(`/admin/dashboards/${slug}`);
    },
  });
  return (
    <Page
      title="Dashboards"
      lead="A dashboard is a page of controls for the people or wall tablets you give it to."
      commands={
        <CreateButton label="New dashboard" create="Create dashboard" canCreate={Boolean(slug)} pending={create.isPending}
                      onCreate={() => create.mutate()}>
          <Field label="Name" hint="Shown in the list and in the menu.">
            <Input aria-label="New dashboard name" value={name} onChange={(_, d) => setName(d.value)} />
          </Field>
        </CreateButton>
      }
    >
      <ErrorBar error={list.error ?? create.error} />
      <DataTable<Listed>
        label="Dashboards"
        storageKey="dashboards"
        rows={list.data ?? []}
        rowKey={(d) => d.id}
        search={(d) => d.name}
        columns={[
          { label: "Name", sort: (d) => d.name.toLowerCase(), render: (d) => d.name },
          {
            label: "Actions",
            render: (d) => (
              <span className="row start">
                {d.allowed && (
                  <Button size="small" onClick={() => navigate(dashboardPath(`dashboard:${d.id}`))}
                          aria-label={`View ${d.name} as a user sees it`}>
                    View
                  </Button>
                )}
                <Button size="small" onClick={() => navigate(`/admin/dashboards/${d.id}`)}
                        aria-label={`Edit the layout of ${d.name}`}>
                  Edit layout
                </Button>
                <Button size="small" onClick={() => setRenaming(d)} aria-label={`Rename ${d.name}`}>Rename</Button>
                <Button size="small" onClick={() => navigate(`/admin/access#dashboard:${d.id}`)}
                        aria-label={`Choose who can use ${d.name}`}>
                  Who can use it
                </Button>
              </span>
            ),
          },
        ]}
      />
      {renaming && <RenameDashboard slug={renaming.id} name={renaming.name} onClose={() => setRenaming(null)} />}
    </Page>
  );
}

// shortcut: preview shows the saved version; add a draft-view endpoint if editing feels slow
export function DashboardEditor() {
  const { slug = "" } = useParams();
  const client = useQueryClient();
  const navigate = useNavigate();
  const doc = useQuery({
    queryKey: ["doc", "dashboards", slug],
    queryFn: () => api.get<{ name: string; yaml: string }>(`/dashboards/${encodeURIComponent(slug)}`),
  });
  const [text, setText] = useState<string>();
  const [mode, setMode] = useState<"visual" | "yaml">();
  const [waiting, setWaiting] = useState<Draft>(); // a visual change held until comments are dealt with
  const [previewing, setPreviewing] = useState(false);
  const yaml = text ?? doc.data?.yaml ?? "";
  const parsed = doc.data ? parseDraft(yaml) : undefined;
  const draft = parsed && "draft" in parsed ? parsed.draft : undefined;
  const reason = parsed && "reason" in parsed ? parsed.reason : undefined;
  const shown = draft && mode !== "yaml" ? "visual" : "yaml";
  const unsaved = text !== undefined && text !== doc.data?.yaml;
  const guard = useLeaveGuard(unsaved);
  const [renaming, setRenaming] = useState(false);
  const preview = useQuery({
    queryKey: ["dashboards", slug, "view"],
    queryFn: () => api.get<DashboardView>(`/dashboards/${encodeURIComponent(slug)}/view`),
    enabled: previewing && shown === "yaml",
  });
  const save = useMutation({
    mutationFn: () => api.put(`/dashboards/${encodeURIComponent(slug)}`, { yaml }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["doc", "dashboards", slug] });
      await client.invalidateQueries({ queryKey: ["dashboards", slug, "view"] });
      setText(undefined);
      setPreviewing(true);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/dashboards/${encodeURIComponent(slug)}`),
    onSuccess: async () => {
      client.removeQueries({ queryKey: ["dashboards", slug] });
      if (load("defaultDashboard") === `dashboard:${slug}`) savePref("defaultDashboard", "");
      await client.invalidateQueries({ queryKey: ["dashboards"] });
      guard.allow();
      navigate("/admin/dashboards");
    },
  });

  const change = (next: Draft) => {
    if (hasComments(yaml)) setWaiting(next);
    else setText(writeDraft(next));
  };

  return (
    <Page
      title={doc.data?.name ?? slug}
      commands={
        <>
          <Button appearance="primary" disabled={save.isPending || !doc.data} onClick={() => save.mutate()}>
            {shown === "yaml" ? "Save and preview" : "Save"}
          </Button>
          <Button disabled={!unsaved} onClick={() => setText(undefined)}>Discard</Button>
          <Button disabled={!doc.data || unsaved} onClick={() => setRenaming(true)}
                  title={unsaved ? "Save or discard your changes first" : undefined}>
            Rename
          </Button>
          <Button onClick={() => navigate(`/admin/access#dashboard:${slug}`)}>Who can use it</Button>
          {doc.data && (
            <DeleteButton what="dashboard" name={doc.data.name} pending={remove.isPending}
                          onDelete={() => remove.mutate()} />
          )}
        </>
      }
    >
      <ErrorBar error={doc.error ?? save.error ?? preview.error ?? remove.error} />
      {doc.data && (
        <div className="row start">
          <TabList selectedValue={shown} onTabSelect={(_, t) => setMode(t.value as "visual" | "yaml")}>
            <Tab value="visual" aria-label="Visual" disabled={!draft}>Visual</Tab>
            <Tab value="yaml" aria-label="YAML">YAML</Tab>
          </TabList>
          {reason && <span className="muted">{reason}</span>}
        </div>
      )}
      {shown === "visual" && draft && <Builder draft={draft} onChange={change} />}
      {shown === "yaml" && (
        <div className="split">
          {doc.data && <YamlEditor label="YAML" schema="dashboard" value={yaml} onChange={setText} />}
          <section className="preview" aria-label="Preview">
            {preview.data ? <DashboardBody view={preview.data} /> : <p className="muted">Save to see the preview.</p>}
          </section>
        </div>
      )}
      {guard.dialog}
      {renaming && doc.data && <RenameDashboard slug={slug} name={doc.data.name} onClose={() => setRenaming(false)} />}
      <Dialog open={waiting !== undefined} onOpenChange={(_, d) => !d.open && setWaiting(undefined)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Remove the comments in this YAML?</DialogTitle>
            <DialogContent>The visual builder rewrites the YAML, so any comments in it will be removed.</DialogContent>
            <DialogActions>
              <Button onClick={() => {
                setWaiting(undefined);
                setMode("yaml");
              }}>
                Keep editing in YAML
              </Button>
              <Button appearance="primary" onClick={() => {
                if (waiting) setText(writeDraft(waiting));
                setWaiting(undefined);
              }}>
                Remove comments
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </Page>
  );
}
