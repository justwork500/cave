import { Button } from "@fluentui/react-components";
import { ArrowDownloadRegular, ArrowUploadRegular } from "@fluentui/react-icons";
import { useRef } from "react";

/** Saves text as a file through the browser. Nothing leaves this computer. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DownloadButton({ filename, text, label = "Download" }: { filename: string; text: string; label?: string }) {
  return (
    <Button icon={<ArrowDownloadRegular />} aria-label={`${label} ${filename}`} onClick={() => downloadText(filename, text)}>
      {label}
    </Button>
  );
}

/** A button that opens the file picker and hands the chosen file's name and text on. Files over 1 MB are refused. */
export function UploadButton({ label, accept, onFile, disabled }: {
  label: string;
  accept: string;
  onFile: (name: string, text: string) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button icon={<ArrowUploadRegular />} disabled={disabled} onClick={() => input.current?.click()}>{label}</Button>
      <input ref={input} type="file" accept={accept} hidden aria-label={label}
             onChange={async (e) => {
               const f = e.target.files?.[0];
               e.target.value = "";
               if (!f) return;
               if (f.size > 1_000_000) throw new Error("That file is larger than 1 MB.");
               onFile(f.name, await f.text());
             }} />
    </>
  );
}
