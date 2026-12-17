import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Select,
} from "@fluentui/react-components";
import { AddRegular, CopyRegular } from "@fluentui/react-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { DataTable, ErrorBar, Page, when } from "./Page";

interface Token {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  owner: string | null;
  owner_name: string | null;
  last_used_at: string | null;
  expires_at: string | null;
  scope: "read" | "control" | "full";
}

const SCOPES: Record<Token["scope"], string> = {
  read: "Read only",
  control: "Read, control devices and run automations",
  full: "Everything I can do",
};

function NewToken({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const [days, setDays] = useState("90");
  const [scope, setScope] = useState<Token["scope"]>("read");
  const create = useMutation({
    mutationFn: () => api.post<{ token: string }>("/tokens", { name: name.trim(), expires_in_days: days === "never" ? undefined : Number(days), scope }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["tokens"] }),
  });
  const token = create.data?.token;
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>New API token</DialogTitle>
          <DialogContent className="stack">
            {token ? (
              <>
                <p>Copy it now. CAVE keeps only a hash, so it can't show this token again.</p>
                <code className="secret">{token}</code>
                <Button
                  icon={<CopyRegular />}
                  onClick={() => void navigator.clipboard.writeText(token).then(() => setCopied(true))}
                >
                  {copied ? "Copied" : "Copy token"}
                </Button>
              </>
            ) : (
              <form
                id="new-token"
                onSubmit={(e) => {
                  e.preventDefault();
                  create.mutate();
                }}
              >
                <Field label="Token name" hint="What uses it, like Node-RED. At least 3 characters.">
                  <Input value={name} onChange={(_, d) => setName(d.value)} />
                </Field>
                <Field label="What it can do" hint="A token never does more than you can. Choose the least it needs.">
                  <Select value={scope} onChange={(_, d) => setScope(d.value as Token["scope"])}>
                    {(Object.keys(SCOPES) as Token["scope"][]).map((k) => <option key={k} value={k}>{SCOPES[k]}</option>)}
                  </Select>
                </Field>
                <Field label="Stops working after">
                  <Select value={days} onChange={(_, d) => setDays(d.value)}>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="365">1 year</option>
                    <option value="never">Never</option>
                  </Select>
                </Field>
              </form>
            )}
            <ErrorBar error={create.error} />
          </DialogContent>
          <DialogActions>
            {token ? (
              <Button appearance="primary" onClick={onClose}>
                Done
              </Button>
            ) : (
              <>
                <Button onClick={onClose}>Cancel</Button>
                <Button appearance="primary" type="submit" form="new-token" disabled={name.trim().length < 3 || create.isPending}>
                  Create token
                </Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** The API tokens page: create a token (shown once) and revoke tokens. */
export function Tokens() {
  const client = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api.get<Token[]>("/tokens") });
  const [adding, setAdding] = useState(false);
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/tokens/${encodeURIComponent(id)}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["tokens"] }),
  });
  return (
    <Page
      title="API tokens"
      commands={
        <Button appearance="primary" icon={<AddRegular />} onClick={() => setAdding(true)}>
          New token
        </Button>
      }
    >
      <ErrorBar error={tokens.error ?? revoke.error} />
      <DataTable<Token>
        label="API tokens"
        storageKey="tokens"
        rows={tokens.data ?? []}
        rowKey={(t) => t.id}
        search={(t) => t.name}
        columns={[
          { label: "Name", sort: (t) => t.name.toLowerCase(), render: (t) => t.name },
          { label: "Can do", sort: (t) => t.scope, render: (t) => SCOPES[t.scope] ?? t.scope },
          { label: "Owner", sort: (t) => t.owner ?? "", render: (t) => t.owner_name || t.owner || "" },
          { label: "Created", sort: (t) => t.created_at, render: (t) => when(t.created_at) },
          { label: "Last used", sort: (t) => t.last_used_at ?? "", render: (t) => (t.last_used_at ? when(t.last_used_at) : "Never") },
          { label: "Expires", sort: (t) => t.expires_at ?? "9999", render: (t) => (t.expires_at ? when(t.expires_at) : "Never") },
          {
            label: "Actions",
            render: (t) => (
              <Button size="small" aria-label={`Revoke ${t.name}`} onClick={() => revoke.mutate(t.id)}>
                Revoke
              </Button>
            ),
          },
        ]}
      />
      {adding && <NewToken onClose={() => setAdding(false)} />}
    </Page>
  );
}
