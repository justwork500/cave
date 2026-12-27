import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Field, Input,
  MessageBar, MessageBarActions, MessageBarBody,
} from "@fluentui/react-components";
import { AddRegular } from "@fluentui/react-icons";
import { type ReactNode, useState } from "react";
import { message } from "../api/client";
import { Hint } from "../app/shell/Hint";

/** Title, one line about the data, and the actions, the same on every admin page. */
export function Page({ title, lead, tip, commands, children }: {
  title: string;
  lead?: string;
  /** A short note behind a "?" beside the title: what this page is for and how to start. */
  tip?: ReactNode;
  commands?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="admin-page">
      <div className="page-head">
        <div className="lead">
          <div className="title-row">
            <h1>{title}</h1>
            {tip && <Hint label={`About ${title}`}>{tip}</Hint>}
          </div>
          {lead && <p>{lead}</p>}
        </div>
        {commands && <div className="commands">{commands}</div>}
      </div>
      {children}
    </div>
  );
}

export function ErrorBar({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <MessageBar intent="error" role="alert">
      <MessageBarBody>{message(error)}</MessageBarBody>
    </MessageBar>
  );
}

/**
 * The one way to make a new thing from a list page: a primary button at the top right that asks for what
 * it needs in a small dialog. `canCreate` holds the Create button until the fields are filled in. A failure
 * shows on the page, and the fields keep what was typed.
 */
export function CreateButton({ label, title, create, canCreate, pending, onCreate, children }: {
  /** The button, such as "New dashboard". */
  label: string;
  title?: string;
  /** The dialog's confirm button; defaults to "Create". */
  create?: string;
  canCreate: boolean;
  pending: boolean;
  onCreate: () => void;
  /** The fields the dialog asks for. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(_, d) => setOpen(d.open)}>
      <DialogTrigger disableButtonEnhancement>
        <Button appearance="primary" icon={<AddRegular />}>{label}</Button>
      </DialogTrigger>
      <DialogSurface>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!canCreate || pending) return;
          setOpen(false); // closes first so the page behind is usable when it opens the new item
          onCreate();
        }}>
          <DialogBody>
            <DialogTitle>{title ?? label}</DialogTitle>
            <DialogContent>
              <div className="stack">
                {children}
              </div>
            </DialogContent>
            <DialogActions>
              <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={!canCreate || pending}>{create ?? "Create"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** Delete, after a plain question: it can't be undone. */
export function DeleteButton({ what, name, onDelete, pending }: {
  what: string;
  name: string;
  onDelete: () => void;
  pending: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(_, d) => setOpen(d.open)}>
      <DialogTrigger disableButtonEnhancement>
        <Button>Delete</Button>
      </DialogTrigger>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogContent>This removes the {what} for everyone. It can't be undone.</DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Keep it</Button>
            <Button appearance="primary" disabled={pending} onClick={onDelete}>Delete {what}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** A saved change, with a way to put it back. */
export function UndoBar({ text, onUndo, onDismiss }: { text: string; onUndo: () => void; onDismiss: () => void }) {
  return (
    <MessageBar intent="success">
      <MessageBarBody>{text}</MessageBarBody>
      <MessageBarActions>
        <Button size="small" onClick={onUndo}>
          Undo
        </Button>
        <Button size="small" appearance="transparent" onClick={onDismiss}>
          Dismiss
        </Button>
      </MessageBarActions>
    </MessageBar>
  );
}

export { type Column, DataTable, type Filter } from "./DataTable";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "07:37" today, "Yesterday 21:10", "23 Oct, 14:02", and the year only when it isn't this one. */
export function when(iso: string | null, now = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (sameDay(d, now)) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return `Yesterday ${time}`;
  const year = d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()] ?? ""}${year}, ${time}`;
}

/** One question: the new name. Used wherever something can be renamed, so renaming always looks the same. */
export function RenameDialog({ what, current, pending, error, onSave, onClose }: {
  what: string;
  current: string;
  pending: boolean;
  error: unknown;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(current);
  const changed = name.trim() !== "" && name.trim() !== current;
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (changed) onSave(name.trim());
        }}>
          <DialogBody>
            <DialogTitle>Rename {what}</DialogTitle>
            <DialogContent className="stack">
              <Field label="Name">
                <Input value={name} autoFocus onChange={(_, d) => setName(d.value)} />
              </Field>
              <ErrorBar error={error} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onClose}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={!changed || pending}>Rename</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
