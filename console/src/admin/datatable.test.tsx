import { render, screen, within } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { themes } from "../app/theme";
import { expectAccessible } from "../test/axe";
import { type Column, DataTable } from "./DataTable";

interface Row { id: string; name: string; room: string; on: boolean }
const ROWS: Row[] = [
  { id: "a", name: "Ceiling light", room: "Living room", on: true },
  { id: "b", name: "Reading lamp", room: "Living room", on: false },
  { id: "c", name: "Kettle", room: "Kitchen", on: false },
];
const COLUMNS: Column<Row>[] = [
  { label: "Name", sort: (r) => r.name, render: (r) => r.name, required: true },
  { label: "Room", render: (r) => r.room },
  { id: "state", label: "State", render: (r) => (r.on ? "On" : "Off"), hidden: true },
];

function table(extra: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  return render(
    <FluentProvider theme={themes.light}>
      <DataTable<Row> label="Devices" rows={ROWS} columns={COLUMNS} rowKey={(r) => r.id}
                      search={(r) => `${r.name} ${r.room}`}
                      filters={[{ id: "kitchen", label: "Kitchen", test: (r) => r.room === "Kitchen" }]} {...extra} />
    </FluentProvider>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("selection", () => {
  const props = { selectable: true, rowLabel: (r: Row) => r.name,
                  bulk: (rows: Row[]) => <button type="button">Move {rows.length}</button> };

  it("shows a bulk bar with the selected rows, and clears it", async () => {
    table(props);
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Kettle" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Reading lamp" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move 2" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it("selects every row on the page from the header, and keeps selection while sorting", async () => {
    table(props);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it("drops rows that are filtered out of view from the selection count", async () => {
    table(props);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Ceiling light" }));
    await userEvent.click(screen.getByRole("button", { name: "Kitchen" }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });
});

describe("rows that can't be selected", () => {
  const props = { selectable: true, rowLabel: (r: Row) => r.name, rowSelectable: (r: Row) => r.id !== "c" };

  it("disables their checkbox and leaves them out of select all and the count", async () => {
    table({ ...props, bulk: (rows: Row[]) => <span>{rows.length} ready</span> });
    expect(screen.getByRole("checkbox", { name: "Select Kettle" })).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Kettle" })).not.toBeChecked();
  });

  it("ignores Space on them", async () => {
    table(props);
    const kettle = screen.getByText("Kettle").closest("tr") as HTMLElement;
    kettle.focus();
    await userEvent.keyboard(" ");
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });
});

describe("columns", () => {
  it("hides default-hidden columns and lets you show them from the picker", async () => {
    table({ storageKey: "t1" });
    expect(screen.queryByRole("columnheader", { name: "State" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Columns" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "State" }));
    expect(screen.getByRole("columnheader", { name: "State" })).toBeInTheDocument();
    expect(screen.getByText("On")).toBeInTheDocument();
  });

  it("remembers the choice in the browser", async () => {
    const first = table({ storageKey: "t2" });
    await userEvent.click(screen.getByRole("button", { name: "Columns" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Room" }));
    expect(screen.queryByRole("columnheader", { name: "Room" })).not.toBeInTheDocument();
    first.unmount();
    table({ storageKey: "t2" });
    expect(screen.queryByRole("columnheader", { name: "Room" })).not.toBeInTheDocument();
  });

  it("keeps required columns out of the picker", async () => {
    table({ storageKey: "t3" });
    await userEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.queryByRole("menuitemcheckbox", { name: "Name" })).not.toBeInTheDocument();
  });

  it("keeps the first column and Actions out of the picker without being told", async () => {
    table({ storageKey: "t4", columns: [
      { label: "Device", render: (r) => r.name },
      { label: "Room", render: (r) => r.room },
      { label: "Actions", render: () => "Run" },
    ] });
    await userEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Room" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Device" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Actions" })).not.toBeInTheDocument();
  });

  it("has no picker without a storage key", () => {
    table();
    expect(screen.queryByRole("button", { name: "Columns" })).not.toBeInTheDocument();
  });
});

describe("saved views", () => {
  it("saves the filter and search, lists the view, applies it and deletes it", async () => {
    table({ storageKey: "v1" });
    await userEvent.click(screen.getByRole("button", { name: "Kitchen" }));
    await userEvent.click(screen.getByRole("button", { name: "Save view" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "View name" }), "Kitchen only");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const pill = await screen.findByRole("button", { name: "Kitchen only" });
    await userEvent.click(screen.getByRole("button", { name: "Kitchen" })); // clear the filter
    expect(screen.getByText("Ceiling light")).toBeInTheDocument();
    await userEvent.click(pill);
    expect(screen.queryByText("Ceiling light")).not.toBeInTheDocument();
    expect(screen.getByText("Kettle")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete view Kitchen only" }));
    expect(screen.queryByRole("button", { name: "Kitchen only" })).not.toBeInTheDocument();
  });

  it("brings saved views back after a reload", async () => {
    localStorage.setItem("cave.views.v2", JSON.stringify([{ name: "Lamps", filter: null, query: "lamp", hidden: [] }]));
    table({ storageKey: "v2" });
    await userEvent.click(screen.getByRole("button", { name: "Lamps" }));
    expect(screen.queryByText("Kettle")).not.toBeInTheDocument();
    expect(screen.getByText("Reading lamp")).toBeInTheDocument();
  });

  it("ignores damaged saved data", () => {
    localStorage.setItem("cave.views.v3", "{not json");
    table({ storageKey: "v3" });
    expect(screen.getByText("Kettle")).toBeInTheDocument();
  });
});

describe("keyboard", () => {
  it("moves between rows with the arrow keys, selects with Space and opens with Enter", async () => {
    const onOpen = vi.fn();
    table({ selectable: true, rowLabel: (r) => r.name, onOpen });
    const rows = () => screen.getAllByRole("row").slice(1);
    rows()[0]?.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(rows()[1]).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(screen.getByRole("checkbox", { name: "Select Reading lamp" })).toBeChecked();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(rows()[2]).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(onOpen).toHaveBeenCalledWith(ROWS[1]);
  });

  it("doesn't steal Space or Enter from controls inside a row", async () => {
    const onOpen = vi.fn();
    table({ onOpen, columns: [{ label: "Name", render: (r) => <button type="button">{`Run ${r.name}`}</button> }] });
    await userEvent.click(screen.getByRole("button", { name: "Run Kettle" }));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("accessibility", () => {
  it("has no violations with every feature on", async () => {
    const { container } = table({ selectable: true, rowLabel: (r) => r.name, storageKey: "a11y", onOpen: vi.fn(),
                                  bulk: () => <button type="button">Move</button> });
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Kettle" }));
    expect(within(screen.getByRole("table", { name: "Devices" })).getAllByRole("row")).toHaveLength(4);
    await expectAccessible(container);
  });
});
