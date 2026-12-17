import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderWith } from "../test/render";
import { Tokens } from "./Tokens";

afterEach(() => vi.unstubAllGlobals());

describe("API tokens", () => {
  it("shows what each token can do", async () => {
    mockApi({ "GET /tokens": [
      { id: "1", user_id: "u", name: "Grafana", created_at: "2026-12-01T00:00:00Z", owner: "sam", owner_name: "Sam",
        last_used_at: null, expires_at: null, scope: "read" },
    ] });
    renderWith(<Tokens />);
    expect(await screen.findByText("Read only")).toBeInTheDocument();
  });

  it("creates a read-only token unless another choice is made", async () => {
    const calls = mockApi({ "GET /tokens": [], "POST /tokens": [201, { token: "cave_abc" }] });
    renderWith(<Tokens />);
    await userEvent.click(await screen.findByRole("button", { name: "New token" }));
    await userEvent.type(await screen.findByRole("textbox", { name: /Token name/ }), "Node-RED");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "What it can do" }), "control");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Node-RED", scope: "control" });
  });
});
