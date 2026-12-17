import { Button, Checkbox, Field, Input, Switch } from "@fluentui/react-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { ErrorBar } from "./Page";

interface Settings {
  configured: boolean;
  host: string;
  port: number;
  username: string | null;
  tls: boolean;
  discovery_prefix: string;
  password_source: "console" | "environment" | "none";
  manual_entities: number;
}

const SOURCE: Record<Settings["password_source"], string> = {
  console: "A password is saved in CAVE.",
  environment: "The password comes from the server's CAVE_MQTT_PASSWORD setting. Saving one here replaces it.",
  none: "No password is set.",
};

/** The MQTT broker CAVE connects to. Saving reconnects straight away; the password is never shown again. */
export function MqttSettings() {
  const client = useQueryClient();
  const current = useQuery({ queryKey: ["mqtt-settings"], queryFn: () => api.get<Settings>("/system/mqtt/settings") });
  const [edit, setEdit] = useState<Partial<Settings>>();
  const [password, setPassword] = useState("");
  const [clear, setClear] = useState(false);
  const shown = { ...(current.data as Settings), ...edit };
  const save = useMutation({
    mutationFn: () => api.put<Settings>("/system/mqtt/settings", {
      host: shown.host.trim(), port: Number(shown.port), username: shown.username?.trim() || null, tls: shown.tls,
      discovery_prefix: shown.discovery_prefix.trim() || "homeassistant",
      ...(password ? { password } : {}), clear_password: clear,
    }),
    onSuccess: (s) => {
      client.setQueryData(["mqtt-settings"], s);
      void client.invalidateQueries({ queryKey: ["system-status"] });
      setEdit(undefined);
      setPassword("");
      setClear(false);
    },
  });
  if (!current.data) return <ErrorBar error={current.error} />;
  const set = (change: Partial<Settings>) => setEdit({ ...edit, ...change });
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      save.mutate();
    }}>
      <h2>MQTT broker</h2>
      <p className="muted">
        {current.data.configured ? "Saving reconnects CAVE to the broker straight away." : "MQTT is off until you save a broker."}
        {current.data.manual_entities > 0 && ` Your ${current.data.manual_entities} hand-written MQTT devices are kept.`}
      </p>
      <Field label="Broker address" hint="A name or IP address, like mosquitto or 192.168.1.10.">
        <Input value={shown.host} onChange={(_, d) => set({ host: d.value })} />
      </Field>
      <Field label="Port">
        <Input type="number" value={String(shown.port)} onChange={(_, d) => set({ port: Number(d.value) })} />
      </Field>
      <Field label="User name">
        <Input value={shown.username ?? ""} autoComplete="off" onChange={(_, d) => set({ username: d.value })} />
      </Field>
      <Field label="New password" hint={`${SOURCE[current.data.password_source]} Leave this empty to keep it.`}>
        <Input type="password" value={password} autoComplete="new-password" disabled={clear}
               onChange={(_, d) => setPassword(d.value)} />
      </Field>
      {current.data.password_source === "console" && (
        <Checkbox label="Remove the saved password" checked={clear}
                  onChange={(_, d) => { setClear(Boolean(d.checked)); setPassword(""); }} />
      )}
      <Switch label="Use an encrypted connection (TLS)" checked={shown.tls} onChange={(_, d) => set({ tls: d.checked })} />
      <Field label="Discovery prefix" hint="Change only if your devices announce themselves under another prefix.">
        <Input value={shown.discovery_prefix} onChange={(_, d) => set({ discovery_prefix: d.value })} />
      </Field>
      <ErrorBar error={save.error} />
      <div className="row start">
        <Button appearance="primary" type="submit" disabled={save.isPending || !shown.host.trim()}>
          Save MQTT settings
        </Button>
        {save.isSuccess && <span role="status">Saved. CAVE is reconnecting.</span>}
      </div>
      <p className="muted">Saving rewrites config/mqtt.yaml, so any comments in that file are removed.</p>
    </form>
  );
}
