import { screen } from "@testing-library/react";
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
    await userEvent.type(await screen.findByRole("textbox", { name: "New script name" }), "NAS backup check");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "New script language" }), "sh");
    await userEvent.click(screen.getByRole("button", { name: "Create script" }));
    expect(await screen.findByRole("heading", { name: "NAS backup check" })).toBeInTheDocument();
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.query).toBe("?create=true");  // never replaces a script that has the name already
    expect((put.body as { text: string }).text).toContain('name: "NAS backup check"');
    expect((put.body as { text: string }).text).toContain("#!/usr/bin/env bash");
  });

  it("can't create with an empty name", async () => {
    mockApi({ "GET /scripts": [] });
    at("/admin/scripts");
    expect(await screen.findByRole("button", { name: "Create script" })).toBeDisabled();
  });

  it("gives every language a header CAVE can read", () => {
    expect(starterScript("ps1", "A")).toMatch(/^<#\ncave:\n {2}name: "A"\n#>/);
    expect(starterScript("py", "A")).toContain("# cave:\n#   name: \"A\"");
    expect(starterScript("sh", "A")).toContain("# cave:\n#   name: \"A\"");
  });
});
