import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Select } from "@fluentui/react-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import type { FullEntity, Listed } from "../api/types";
import { addCard, cardFor, hasComments, parseDraft, writeDraft } from "./builder/model";
import { ErrorBar } from "./Page";

interface Doc { name: string; yaml: string }

/** Put a device on a dashboard as a tile, in a chosen group, without opening the builder. */
export function AddToDashboard({ entity, onClose }: { entity: FullEntity; onClose: () => void }) {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ["dashboards"], queryFn: () => api.get<Listed[]>("/dashboards") });
  const [slug, setSlug] = useState("");
  const [spot, setSpot] = useState("0:0");
  const doc = useQuery({
    queryKey: ["dashboard-doc", slug],
    queryFn: () => api.get<Doc>(`/dashboards/${encodeURIComponent(slug)}`),
    enabled: slug !== "",
  });
  const parsed = doc.data ? parseDraft(doc.data.yaml) : null;
  const draft = parsed && "draft" in parsed ? parsed.draft : null;
  const groups = (draft?.dashboard.views ?? []).flatMap((v, view) =>
    (v.sections ?? []).map((g, group) => ({ key: `${view}:${group}`, label: `${v.title} · ${g.title}` })));
  const [view = 0, group = 0] = spot.split(":").map(Number);
  const add = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error("Choose a dashboard first.");
      const next = addCard(draft, view, group, cardFor({ kind: "device", entity }));
      await api.put(`/dashboards/${encodeURIComponent(slug)}`, { yaml: writeDraft(next) });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["dashboard-doc"] });
      onClose();
    },
  });
  const usable = (list.data ?? []).filter((d) => d.allowed);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Add {entity.name} to a dashboard</DialogTitle>
          <DialogContent className="stack">
            <ErrorBar error={list.error ?? doc.error ?? add.error} />
            <Field label="Dashboard">
              <Select value={slug} onChange={(_, d) => { setSlug(d.value); setSpot("0:0"); }}>
                <option value="">Choose…</option>
                {usable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            {parsed && "reason" in parsed && <p role="alert">{parsed.reason} Edit this dashboard in the builder instead.</p>}
            {draft && groups.length === 0 && <p>This dashboard has no groups yet. Add one in the builder first.</p>}
            {groups.length > 0 && (
              <Field label="Group">
                <Select value={spot} onChange={(_, d) => setSpot(d.value)}>
                  {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                </Select>
              </Field>
            )}
            {doc.data && draft && hasComments(doc.data.yaml) && (
              <p className="muted">This dashboard's YAML has comments. Saving from here removes them.</p>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!draft || groups.length === 0 || add.isPending}
                    onClick={() => add.mutate()}>
              Add tile
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
