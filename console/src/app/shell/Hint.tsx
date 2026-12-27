import { type ReactNode, useId, useState } from "react";

/** A small "?" beside a setting. It opens a short note right there, so help sits with what it explains. */
export function Hint({ children, label = "About this setting" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" className="hint" aria-expanded={open} aria-controls={id} aria-label={label}
              onClick={() => setOpen(!open)}>
        ?
      </button>
      {open && <span id={id} role="note" className="hint-box">{children}</span>}
    </>
  );
}
