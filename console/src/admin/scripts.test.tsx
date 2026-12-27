import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderWith } from "../test/render";
import { ScriptEditor, Scripts, starterScript } from "./Scripts";

vi.mock("../editor/monaco", () => ({ loadMonaco: () => new Promise(() => undefined) }));

afterEach(() => vi.unstubAllGlobals());

function at(path: string) {
  return renderWith(
    <Routes>
      <Route path="/admin/scripts" element={<Scripts />} />
      <Route path="/admin/scripts/:file" element={<ScriptEditor />} />
    </Routes>,
    path,
  );
}

describe("creating a script", () => {
  it("makes a starter script in the chosen language and opens it", async () => {
    const calls = mockApi({
      "GET /scripts": [],
      "PUT /scripts/nas_backup_check.sh": { file: "nas_backup_check.sh" },
      "GET /scripts/nas_backup_check.sh": {
        file: "nas_backup_check.sh", name: "NAS backup check", language: "sh", text: "x",
        header: { name: "NAS backup check", target: "sandbox", timeout: "PT1M", params: {}, secrets: [] },
      },
      "GET /scripts/nas_backup_check.sh/runs": [],
    });
    at("/admin/scripts");
    await userEvent.click(await screen.findByRole("button", { name: "New script" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "New script name" }), "NAS backup check");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "New script language" }), "sh");
    await userEvent.click(screen.getByRole("button", { name: "Create script" }));
    // the dialog's closing animation never finishes in jsdom, so it still hides the page from role queries
    expect(await screen.findByRole("heading", { name: "NAS backup check", hidden: true })).toBeInTheDocument();
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.query).toBe("?create=true");  // never replaces a script that has the name already
    expect((put.body as { text: string }).text).toContain('name: "NAS backup check"');
    expect((put.body as { text: string }).text).toContain("#!/usr/bin/env bash");
  });

  it("can't create with an empty name", async () => {
    mockApi({ "GET /scripts": [] });
    at("/admin/scripts");
    await userEvent.click(await screen.findByRole("button", { name: "New script" }));
    expect(await screen.findByRole("button", { name: "Create script" })).toBeDisabled();
  });

  it("gives every language a header CAVE can read", () => {
    expect(starterScript("ps1", "A")).toMatch(/^<#\ncave:\n {2}name: "A"\n#>/);
    expect(starterScript("py", "A")).toContain("# cave:\n#   name: \"A\"");
    expect(starterScript("sh", "A")).toContain("# cave:\n#   name: \"A\"");
  });
});

describe("deleting a script", () => {
  it("deletes only after you confirm", async () => {
    const calls = mockApi({
      "GET /scripts/disk.sh": {
        file: "disk.sh", name: "Disk report", language: "sh", text: "echo hi",
        header: { name: "Disk report", target: "sandbox", timeout: "PT1M", params: {}, secrets: [] },
      },
      "GET /scripts/disk.sh/runs": [], "GET /scripts": [], "DELETE /scripts/disk.sh": undefined,
    });
    at("/admin/scripts/disk.sh");
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete script" }));
    await waitFor(() => expect(calls.find((c) => c.method === "DELETE")).toBeTruthy());
  });
});

describe("an Operator who may run scripts but not edit them", () => {
  const ME = { kind: "user", id: "o", username: "op", display_name: "Op", role: "operator", has_totp: true,
               sections: ["section:scripts"], features: [] };

  it("has no New script button", async () => {
    mockApi({ "GET /me": ME, "GET /scripts": [] });
    at("/admin/scripts");
    await screen.findByRole("heading", { name: "Scripts" });
    // the form shows until /me says otherwise
    await waitFor(() => expect(screen.queryByRole("button", { name: "New script" })).not.toBeInTheDocument());
  });

  it("sees no Save button and is told so on a script", async () => {
    mockApi({
      "GET /me": ME,
      "GET /scripts/disk.sh": {
        file: "disk.sh", name: "Disk report", language: "sh", text: "echo hi",
        header: { name: "Disk report", target: "sandbox", timeout: "PT1M", params: {}, secrets: [] },
      },
      "GET /scripts/disk.sh/runs": [],
    });
    at("/admin/scripts/disk.sh");
    expect(await screen.findByText(/You can run this script but not change it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});

describe("script list and transfer", () => {
  const list = [
    { file: "a.py", name: "Alpha", language: "py", allowed: true, last_outcome: "failed", last_run_at: "2026-12-14T10:00:00Z" },
    { file: "b.sh", name: "Beta", language: "sh", allowed: true, last_outcome: null, last_run_at: null },
  ];

  it("shows the file name, a coloured outcome, and combines language with last-run filters", async () => {
    mockApi({ "GET /scripts": list });
    at("/admin/scripts");
    expect(await screen.findByText("a.py")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toHaveClass("pill", "bad");
    expect(screen.getByText("Never run", { selector: "span.muted" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Shell" }));
    await userEvent.click(screen.getByRole("button", { name: "Last run failed" }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("uploads a file as a new script and never replaces one", async () => {
    const calls = mockApi({
      "GET /scripts": list,
      "PUT /scripts/up.ps1": { file: "up.ps1" },
      "GET /scripts/up.ps1": {
        file: "up.ps1", name: "Up", language: "ps1", text: "x",
        header: { name: "Up", target: "sandbox", timeout: "PT1M", params: {}, secrets: [] },
      },
      "GET /scripts/up.ps1/runs": [],
    });
    at("/admin/scripts");
    const input = await screen.findByLabelText("Upload script", { selector: "input" });
    await userEvent.upload(input, new File(["Write-Output 1"], "up.ps1"));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")).toBeDefined());
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.query).toBe("?create=true");
    expect((put.body as { text: string }).text).toBe("Write-Output 1");
  });
});
