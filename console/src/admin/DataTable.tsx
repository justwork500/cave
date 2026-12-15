import {
  Button, Checkbox, Input, Menu, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, ToggleButton,
} from "@fluentui/react-components";
import {
  ArrowSortDownRegular, ArrowSortUpRegular, DismissRegular, SearchRegular, TableSettingsRegular,
} from "@fluentui/react-icons";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { load, save } from "../app/prefs";

export interface Column<T> {
  label: string;
  /** Names the column in the picker and in saved views; the label when left out. Keep it stable. */
  id?: string;
  /** What the column sorts by; leave out for columns that don't sort. */
  sort?: (row: T) => string | number;
  render: (row: T) => ReactNode;
  /** Off until the person turns it on from the column picker. */
  hidden?: boolean;
  /** Always shown, and not in the column picker. The first column and one labelled "Actions" are required unless this is false. */
  required?: boolean;
}

export interface Filter<T> {
  id: string;
  label: string;
  test: (row: T) => boolean;
  /** Filters in the same group are alternatives (picking one replaces the other); different groups combine. */
  group?: string;
}

interface View {
  name: string;
  filter: string | null;
  /** Every active filter; `filter` alone is what older saved views hold. */
  filters?: string[];
  query: string;
  hidden: string[];
}

const PAGE = 50;
const colId = <T,>(c: Column<T>) => c.id ?? c.label;

function stored<V>(key: string, ok: (v: unknown) => v is V): V | null {
  try {
    const v: unknown = JSON.parse(load(key) ?? "null");
    return ok(v) ? v : null;
  } catch {
    return null;
  }
}
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isViews = (v: unknown): v is View[] =>
  Array.isArray(v) && v.every((x) => x && typeof x.name === "string" && typeof x.query === "string"
    && (x.filter === null || typeof x.filter === "string") && (x.filters === undefined || isStrings(x.filters))
    && isStrings(x.hidden));

/**
 * The list pattern: search, filter pills, sortable columns, 50 rows a page. Opt in to more:
 * `selectable` and `bulk` (a bulk bar), `storageKey` (column picker and saved views, kept in this browser),
 * `onOpen` (Enter on a row). Arrow keys move between rows when either `selectable` or `onOpen` is set.
 */
export function DataTable<T>({
  label, rows, columns, rowKey, search, filters = [], initialFilter, initialSort, rowClass, rowId,
  selectable = false, rowSelectable, rowLabel, bulk, storageKey, onOpen,
}: {
  label: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  search?: (row: T) => string;
  filters?: Filter<T>[];
  initialFilter?: string | null;
  /** Sort to start with: a column's label (or id) and the direction. */
  initialSort?: { col: string; up: boolean };
  rowClass?: (row: T) => string | undefined;
  /** An id for the row, so a link can jump to it. */
  rowId?: (row: T) => string;
  /** Adds a checkbox to each row and a select-all in the header. */
  selectable?: boolean;
  /** Rows this returns false for have a disabled checkbox and are never selected. */
  rowSelectable?: (row: T) => boolean;
  /** Names a row for its checkbox, such as the device name. */
  rowLabel?: (row: T) => string;
  /** What to show in the bulk bar while rows are selected. */
  bulk?: (selected: T[], clear: () => void) => ReactNode;
  /** Turns on the column picker and saved views, remembered per person in this browser. */
  storageKey?: string;
  /** Called with the row when Enter is pressed on it. */
  onOpen?: (row: T) => void;
}) {
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<string[]>(initialFilter ? [initialFilter] : []);
  const [sort, setSort] = useState<{ col: string; up: boolean } | null>(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusRow, setFocusRow] = useState(0);
  const [naming, setNaming] = useState<string | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const defaults = columns.filter((c) => c.hidden).map(colId);
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set((storageKey && stored(`columns.${storageKey}`, isStrings)) || defaults));
  const [views, setViews] = useState<View[]>(() => (storageKey && stored(`views.${storageKey}`, isViews)) || []);

  const must = (c: Column<T>, i: number) => c.required ?? (i === 0 || c.label === "Actions");
  const shownColumns = columns.filter((c, i) => must(c, i) || !hidden.has(colId(c)));
  const pickable = columns.filter((c, i) => !must(c, i));
  const groupOf = (f: Filter<T>) => f.group ?? f.id;
  const actives = filters.filter((f) => on.includes(f.id));
  const q = query.trim().toLowerCase();
  const found = (r: T) => !q || !search || search(r).toLowerCase().includes(q);
  const passes = (r: T, except?: string) => actives.every((f) => groupOf(f) === except || f.test(r));
  let shown = rows.filter((r) => passes(r) && found(r));
  /** How many rows a pill would show: the search and the other groups' filters apply, its own group's don't. */
  const count = (f: Filter<T>) => rows.filter((r) => found(r) && passes(r, groupOf(f)) && f.test(r)).length;
  const toggleFilter = (f: Filter<T>) => {
    setOn((cur) => {
      if (cur.includes(f.id)) return cur.filter((id) => id !== f.id);
      const sameGroup = (id: string) => { const o = filters.find((x) => x.id === id); return o !== undefined && groupOf(o) === groupOf(f); };
      return [...cur.filter((id) => !sameGroup(id)), f.id];
    });
    setPage(0);
  };
  const by = sort && columns.find((c) => colId(c) === sort.col)?.sort;
  if (sort && by) {
    shown = [...shown].sort((a, b) => {
      const x = by(a), y = by(b);
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.up ? 1 : -1);
    });
  }
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const onPage = shown.slice(at * PAGE, (at + 1) * PAGE);
  // only rows still in view count: a filter that hides a row also drops it from the selection
  const chosen = selectable ? shown.filter((r) => (rowSelectable?.(r) ?? true) && selected.has(rowKey(r))) : [];
  const canSelect = (r: T) => rowSelectable?.(r) ?? true;
  const selectableOnPage = onPage.filter(canSelect);
  const pageChosen = selectableOnPage.filter((r) => selected.has(rowKey(r))).length;
  const clear = () => setSelected(new Set());

  const toggleRow = (r: T) => setSelected((s) => {
    const next = new Set(s);
    const k = rowKey(r);
    if (!next.delete(k)) next.add(k);
    return next;
  });
  const togglePage = () => setSelected((s) => {
    const next = new Set(s);
    for (const r of selectableOnPage) {
      if (pageChosen === selectableOnPage.length) next.delete(rowKey(r)); else next.add(rowKey(r));
    }
    return next;
  });

  const setColumns = (next: Set<string>) => {
    setHidden(next);
    if (storageKey) save(`columns.${storageKey}`, JSON.stringify([...next]));
  };
  const keep = (next: View[]) => {
    setViews(next);
    if (storageKey) save(`views.${storageKey}`, JSON.stringify(next));
  };
  const viewFilters = (v: View) => v.filters ?? (v.filter ? [v.filter] : []);
  const matches = (v: View) => viewFilters(v).length === on.length && viewFilters(v).every((id) => on.includes(id)) && v.query === query
    && v.hidden.length === hidden.size && v.hidden.every((h) => hidden.has(h));
  const apply = (v: View) => {
    setOn(viewFilters(v));
    setQuery(v.query);
    setColumns(new Set(v.hidden));
    setPage(0);
  };

  const keyboard = selectable || Boolean(onOpen);
  const onKey = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    const row = e.target as HTMLElement;
    if (row.tagName !== "TR") return; // a button or field inside the row keeps its own keys
    const all = Array.from(e.currentTarget.rows);
    const i = all.indexOf(row as HTMLTableRowElement);
    const go = (to: number) => {
      e.preventDefault();
      all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === " " && selectable && onPage[i] && canSelect(onPage[i])) {
      e.preventDefault();
      toggleRow(onPage[i]);
    } else if (e.key === "Enter" && onOpen && onPage[i]) {
      e.preventDefault();
      onOpen(onPage[i]);
    }
  };

  const showTools = Boolean(search) || filters.length > 0 || Boolean(storageKey);
  return (
    <div className="list">
      {showTools && (
        <div className="list-tools">
          {search && (
            <Input
              contentBefore={<SearchRegular />}
              placeholder="Search"
              aria-label={`Search ${label}`}
              value={query}
              onChange={(_, d) => {
                setQuery(d.value);
                setPage(0);
              }}
            />
          )}
          {filters.map((f) => (
            <ToggleButton
              key={f.id}
              shape="circular"
              size="small"
              checked={on.includes(f.id)}
              aria-label={f.label}
              title={`${count(f)} here`}
              onClick={() => toggleFilter(f)}
            >
              {f.label} <span className="pill-count" aria-hidden="true">{count(f)}</span>
            </ToggleButton>
          ))}
          {storageKey && (
            <span className="list-views">
              {views.map((v) => (
                <span key={v.name} className="view-pill">
                  <ToggleButton shape="circular" size="small" checked={matches(v)} onClick={() => apply(v)}>
                    {v.name}
                  </ToggleButton>
                  <Button appearance="transparent" size="small" icon={<DismissRegular />}
                          aria-label={`Delete view ${v.name}`}
                          onClick={() => keep(views.filter((x) => x.name !== v.name))} />
                </span>
              ))}
              {naming === null ? (
                <Button size="small" appearance="subtle" onClick={() => setNaming("")}>Save view</Button>
              ) : (
                <form
                  className="view-name"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = naming.trim();
                    if (!name) return;
                    keep([...views.filter((x) => x.name !== name), { name, filter: on[0] ?? null, filters: on, query, hidden: [...hidden] }]);
                    setNaming(null);
                  }}
                >
                  <Input size="small" aria-label="View name" placeholder="Name this view" value={naming}
                         onChange={(_, d) => setNaming(d.value)} />
                  <Button size="small" type="submit" appearance="primary" disabled={!naming.trim()}>Save</Button>
                  <Button size="small" onClick={() => setNaming(null)}>Cancel</Button>
                </form>
              )}
            </span>
          )}
          {storageKey && pickable.length > 0 && (
            <Menu
              checkedValues={{ columns: pickable.map(colId).filter((id) => !hidden.has(id)) }}
              onCheckedValueChange={(_, d) => {
                setColumns(new Set(pickable.map(colId).filter((id) => !d.checkedItems.includes(id))));
              }}
            >
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<TableSettingsRegular />}>Columns</Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {pickable.map((c) => (
                    <MenuItemCheckbox key={colId(c)} name="columns" value={colId(c)}>{c.label}</MenuItemCheckbox>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
        </div>
      )}
      {selectable && chosen.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Bulk actions">
          <b>{chosen.length} selected</b>
          {bulk?.(chosen, clear)}
          <Button size="small" appearance="subtle" onClick={clear} aria-label="Clear selection">Clear</Button>
        </div>
      )}
      <div className="table-wrap">
        <table aria-label={label}>
          <thead>
            <tr>
              {selectable && (
                <th scope="col" className="cell-check">
                  <Checkbox
                    aria-label="Select all"
                    checked={selectableOnPage.length > 0 && pageChosen === selectableOnPage.length ? true : pageChosen > 0 ? "mixed" : false}
                    disabled={selectableOnPage.length === 0}
                    onChange={togglePage}
                  />
                </th>
              )}
              {shownColumns.map((c) => {
                const id = colId(c);
                return (
                  <th key={id} scope="col"
                      aria-sort={sort?.col === id ? (sort.up ? "ascending" : "descending") : undefined}>
                    {c.sort ? (
                      <button type="button" className="th-sort"
                              onClick={() => setSort({ col: id, up: sort?.col === id ? !sort.up : true })}>
                        {c.label}
                        {sort?.col === id && (sort.up ? <ArrowSortUpRegular /> : <ArrowSortDownRegular />)}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={keyboard ? onKey : undefined}>
            {onPage.map((r, i) => {
              const on = selected.has(rowKey(r));
              return (
                <tr
                  key={rowKey(r)}
                  id={rowId?.(r)}
                  className={rowClass?.(r)}
                  aria-selected={selectable ? on : undefined}
                  tabIndex={keyboard ? (i === Math.min(focusRow, onPage.length - 1) ? 0 : -1) : undefined}
                  onFocus={keyboard ? (e) => { if (e.target === e.currentTarget) setFocusRow(i); } : undefined}
                >
                  {selectable && (
                    <td className="cell-check">
                      <Checkbox aria-label={`Select ${rowLabel?.(r) ?? rowKey(r)}`} checked={on && canSelect(r)}
                                disabled={!canSelect(r)} onChange={() => toggleRow(r)} />
                    </td>
                  )}
                  {shownColumns.map((c) => (
                    <td key={colId(c)}>{c.render(r)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && <p className="empty">Nothing here{q || actives.length > 0 ? " matches" : " yet"}.</p>}
      </div>
      {pages > 1 && (
        <div className="pager">
          <Button size="small" disabled={at === 0} onClick={() => setPage(at - 1)}>
            Previous
          </Button>
          <span>
            Page {at + 1} of {pages}
          </span>
          <Button size="small" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
