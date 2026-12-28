import { Button } from "@fluentui/react-components";
import { ArrowDownloadRegular } from "@fluentui/react-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api/client";
import { ErrorBar, Page, when } from "./Page";

interface About {
  version: string;
  build: string;
  started_at: string;
  timezone: string;
  server_time: string;
  uptime_seconds: number;
  database_bytes: number;
  devices: number;
  people: number;
  groups: number;
  wall_tablets: number;
  config_errors: number;
}

export function uptimeText(seconds: number): string {
  const d = Math.floor(seconds / 86400), h = Math.floor((seconds % 86400) / 3600), m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} day${d === 1 ? "" : "s"}, ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

interface Mqtt { status: string; broker: string | null; last_error: string | null; entities: number }

const MQTT_WORDS: Record<string, string> = {
  connected: "Connected", disabled: "Not turned on", failed: "Can't reach the broker", connecting: "Connecting",
};

function MqttStatus() {
  const mqtt = useQuery({ queryKey: ["mqtt"], queryFn: () => api.get<Mqtt>("/system/mqtt") });
  const m = mqtt.data;
  if (!m) return null;
  return (
    <>
      <dt>MQTT</dt>
      <dd>
        {MQTT_WORDS[m.status] ?? m.status}
        {m.broker ? ` (${m.broker}, ${m.entities} devices)` : ""}
        {m.last_error ? `: ${m.last_error}` : ""}
      </dd>
    </>
  );
}

/** What this CAVE is: version, how long it has been up, how much it holds, and how to back it up. */
export function AboutCave() {
  const about = useQuery({ queryKey: ["about"], queryFn: () => api.get<About>("/system/about") });
  const a = about.data;
  return (
    <Page title="About this CAVE" lead="What is running, how much it holds, and how to keep it safe.">
      <ErrorBar error={about.error} />
      {a && (
        <section className="stack">
          <dl className="facts">
            <dt>Version</dt><dd>{a.version}</dd>
            <dt>Build</dt><dd>{a.build}</dd>
            <dt>Running since</dt><dd>{when(a.started_at)} ({uptimeText(a.uptime_seconds)})</dd>
            <dt>Time zone</dt><dd>{a.timezone} (now {when(a.server_time)}). Automation times use this clock.</dd>
            <dt>Devices</dt><dd>{a.devices}</dd>
            <dt>People</dt><dd>{a.people}</dd>
            <dt>Groups</dt><dd>{a.groups}</dd>
            <dt>Wall tablets</dt><dd>{a.wall_tablets}</dd>
            <dt>Database size</dt><dd>{size(a.database_bytes)}</dd>
            <MqttStatus />
            <dt>Config files</dt>
            <dd>
              {a.config_errors === 0
                ? "Every file loaded."
                : <Link to="/admin/system">{a.config_errors} file{a.config_errors === 1 ? "" : "s"} didn't load</Link>}
            </dd>
          </dl>
        </section>
      )}
      <section className="stack">
        <h2>Backup</h2>
        <p>
          CAVE keeps everything in the <code>data</code>, <code>config</code> and <code>secrets</code> folders and the{" "}
          <code>.env</code> file next to <code>compose.yaml</code>. On the server, <code>deploy/backup.sh</code> makes a
          single archive of them. The Debian install guide has the restore steps.
        </p>
        <p>
          Or download the database and your config files from here. The archive holds password hashes and authenticator
          secrets, so keep it somewhere private. It leaves out <code>secrets</code> and <code>.env</code>; those stay on
          the server and need their own copy. Only an Admin can download it, and each download is logged.
        </p>
        <div>
          <Button as="a" href="/api/v1/system/backup" download appearance="primary" icon={<ArrowDownloadRegular />}>
            Download backup
          </Button>
        </div>
      </section>
    </Page>
  );
}
