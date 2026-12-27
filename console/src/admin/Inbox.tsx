import { Button } from "@fluentui/react-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import type { Notification } from "../api/types";
import { ErrorBar, Page, when } from "./Page";

/** Everything CAVE has told this person, newest first. Unread items have a dot; one button clears them. */
export function Inbox() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ["notifications"], queryFn: () => api.get<Notification[]>("/notifications") });
  const [only, setOnly] = useState<"all" | "unread">("all");
  const markRead = useMutation({
    mutationFn: (ids: number[]) => api.post("/notifications/read", { ids }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const all = list.data ?? [];
  const unread = all.filter((n) => !n.read_at);
  const shown = only === "unread" ? unread : all;
  return (
    <Page
      title="Inbox"
      lead={unread.length ? `${unread.length} unread` : "You're up to date"}
      commands={
        <Button disabled={!unread.length || markRead.isPending} onClick={() => markRead.mutate(unread.map((n) => n.id))}>
          Mark all read
        </Button>
      }
    >
      <ErrorBar error={list.error ?? markRead.error} />
      <div className="filters" role="group" aria-label="Show">
        <Button size="small" appearance={only === "all" ? "primary" : "secondary"} aria-pressed={only === "all"}
                onClick={() => setOnly("all")}>All {all.length}</Button>
        <Button size="small" appearance={only === "unread" ? "primary" : "secondary"} aria-pressed={only === "unread"}
                onClick={() => setOnly("unread")}>Unread {unread.length}</Button>
      </div>
      {shown.length ? (
        <ul className="inbox">
          {shown.map((n) => (
            <li key={n.id} className={n.read_at ? undefined : "unread"}>
              <div>
                <b>{n.title ?? n.message}</b>
                {n.title && <span className="muted">{n.message}</span>}
              </div>
              <time className="muted" dateTime={n.created_at}>{when(n.created_at)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{all.length ? "Nothing unread." : "Automations that notify you will show here."}</p>
      )}
    </Page>
  );
}
