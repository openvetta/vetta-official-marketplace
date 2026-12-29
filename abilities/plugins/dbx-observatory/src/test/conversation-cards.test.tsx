import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { affected, ORDERS, startPlugin } from "./plugin-host";
import { useTestTranslation } from "./translation";

vi.mock("@vetta-org/plugin-sdk", async (original) => ({
  ...(await original<typeof import("@vetta-org/plugin-sdk")>()),
  useTranslation: () => useTestTranslation(),
}));
// jsdom cannot draw; the chart's data is covered in table-services.test.ts.
vi.mock("chart.js/auto", () => ({ default: class { destroy() {} } }));

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};

beforeEach(() => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  // Dragging needs positions: lay the headers out side by side.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const headers = [...document.querySelectorAll('[role="columnheader"][aria-sort]')];
    const index = headers.indexOf(this.closest('[role="columnheader"][aria-sort]') ?? this);
    return new DOMRect(index < 0 ? 0 : index * 100, index < 0 ? 500 : 0, 100, 34);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const write = { connection: "shop", sql: "UPDATE orders SET amount = 1 WHERE id = 3", reason: "Fix the amount" };
const headers = () => screen.getAllByRole("columnheader").slice(1).map((header) => header.textContent);
const column = (index: number) => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[index + 1]!.textContent);

it("shows a query as a table that sorts exactly, filters and explains itself", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const { done } = host.call("dbx_query", { connection: "SHOP", sql: "select * from orders" });
  await act(async () => { await done; });
  expect(headers()).toEqual(["id", "city", "amount"]);

  // Ids beyond 2^53 differ only in the last digit.
  await user.click(screen.getByRole("button", { name: "id" }));
  expect(column(0)).toEqual(["3", "9007199254740992", "9007199254740993"]);
  await user.click(screen.getByRole("button", { name: "city" }));
  expect(column(1)).toEqual(["Beijing", "Shanghai", "NULL"]);

  await user.type(screen.getByRole("textbox", { name: "Filter rows" }), "bei");
  expect(column(1)).toEqual(["Beijing"]);
  expect(screen.getByText("1 of 3 rows")).toBeTruthy();

  await user.click(screen.getByRole("tab", { name: "Plan" }));
  expect(await screen.findByText("Contains a full table scan")).toBeTruthy();
  expect(host.sent("explain")).toEqual([{ connectionId: "pg-1", sql: "select * from orders" }]);
});

it("moves a column by dragging and keeps the order when the card comes back", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const args = { connection: "shop", sql: "select * from orders" };
  const query = host.call("dbx_query", args);
  const result = await act(async () => query.done);
  screen.getByRole("button", { name: "id" }).focus();
  await user.keyboard("[Space]");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await user.keyboard("[ArrowRight]");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await user.keyboard("[Space]");
  await waitFor(() => expect(headers()).toEqual(["city", "id", "amount"]));

  query.unmount();
  const Slot = host.slots.get("dbx_query")!.component;
  render(<Slot toolCall={{ toolCallId: "call-1", toolName: "dbx_query", args, status: "success", result: JSON.stringify(result) }} />);
  expect(headers()).toEqual(["city", "id", "amount"]);
});

it("puts a row into the input box without sending it", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const { done } = host.call("dbx_query", { connection: "shop", sql: "select 1" });
  await act(async () => { await done; });
  await user.click(screen.getByText("Beijing"));
  await user.click(screen.getByRole("button", { name: "Ask about it" }));
  expect(host.inserted[0]).toContain('"city": "Beijing"');
});

it("offers to reload when only the saved preview is left, and says so when rows were capped", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const Slot = host.slots.get("dbx_query")!.component;
  const saved = { ok: true, connection: { id: "pg-1", name: "shop", type: "postgres" }, database: "shop", rowCount: 3, note: "", result: { ...ORDERS, rows: ORDERS.rows.slice(0, 1), truncated: true } };
  render(<Slot toolCall={{ toolCallId: "old", toolName: "dbx_query", args: { sql: "select * from orders" }, status: "success", result: JSON.stringify(saved) }} />);
  expect(screen.getByText(/Only the first 1 of 3 rows/)).toBeTruthy();
  expect(screen.getByText(/row limit reached/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Run again" }));
  await waitFor(() => expect(column(1)).toHaveLength(3));
  expect(screen.queryByText(/Only the first/)).toBeNull();
});

it("runs nothing until the user presses Run, then reports what happened", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const { done } = host.call("dbx_execute", write);
  expect(await screen.findByText("Fix the amount")).toBeTruthy();
  expect(host.sent("execute")).toEqual([]);
  await user.dblClick(screen.getByRole("button", { name: "Run" }));
  const result = await act(async () => done);
  expect(host.sent("execute")).toEqual([{ connectionId: "pg-1", sql: write.sql }]);
  expect(result).toMatchObject({ ok: true, editedByUser: false });
  expect(screen.getByText("2 rows affected")).toBeTruthy();
});

it("runs the SQL the user edited, warns while they edit, and tells the Agent", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const { done } = host.call("dbx_execute", write);
  const editor = await screen.findByRole("textbox", { name: "SQL to run" });
  await user.clear(editor);
  await user.type(editor, "DELETE FROM orders");
  expect(screen.getByText(/No WHERE condition/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Run" }));
  expect(await act(async () => done)).toMatchObject({ executedSql: "DELETE FROM orders", editedByUser: true });
});

it("runs nothing when the user rejects or stops the turn", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const rejected = host.call("dbx_execute", write);
  await user.click(await screen.findByRole("button", { name: "Reject" }));
  expect((await act(async () => rejected.done)).error.code).toBe("rejected_by_user");
  rejected.unmount();

  const stopped = host.call("dbx_execute", write);
  await screen.findByRole("button", { name: "Run" });
  act(() => stopped.stop());
  expect((await act(async () => stopped.done)).error.code).toBe("cancelled");
  expect(host.sent("execute")).toEqual([]);
});

it("only skips the question for ordinary writes on connections the user chose", async () => {
  const host = await startPlugin({ settingsGet: { body: { dbxMcpPath: null, autoRunConnectionIds: ["pg-1"] } } });
  const plain = host.call("dbx_execute", write);
  expect((await act(async () => plain.done)).ok).toBe(true);
  plain.unmount();
  host.call("dbx_execute", { ...write, sql: "DROP TABLE orders" });
  expect(await screen.findByText("Deletes a table, database or other object")).toBeTruthy();
  expect(host.sent("execute")).toHaveLength(1);
});

it("shows which statements of a failed script already took effect", async () => {
  const user = userEvent.setup();
  const host = await startPlugin({ execute: { body: { statements: [affected(5), affected(0, 'relation "nope" does not exist')] } } });
  const { done } = host.call("dbx_execute", write);
  await user.click(await screen.findByRole("button", { name: "Run" }));
  const result = await act(async () => done);
  expect(result.ok).toBe(false);
  expect(result.note).toContain("still applied");
  expect(screen.getByText("5 rows affected")).toBeTruthy();
  expect(screen.getByText('relation "nope" does not exist')).toBeTruthy();
});

it("does not call a lost write a failure", async () => {
  const user = userEvent.setup();
  const host = await startPlugin({ execute: new Error("socket hang up") });
  const { done } = host.call("dbx_execute", write);
  await user.click(await screen.findByRole("button", { name: "Run" }));
  expect((await act(async () => done)).error).toMatchObject({ code: "write_outcome_unknown", nextStep: expect.stringContaining("Do NOT run it again") });
  expect(screen.getByRole("alert").textContent).toContain("may have been applied");
});

it("notifies a user who is in another app and clears the notice afterwards", async () => {
  vi.mocked(document.hasFocus).mockReturnValue(false);
  const user = userEvent.setup();
  const host = await startPlugin();
  const { done } = host.call("dbx_execute", write);
  await user.click(await screen.findByRole("button", { name: "Run" }));
  await act(async () => { await done; });
  expect(host.notices).toEqual([expect.objectContaining({ message: "The Agent wants to change shop", system: true, closed: true })]);
});

it("opens a table's columns from the structure card", async () => {
  const user = userEvent.setup();
  const detail = { name: "orders", type: "BASE TABLE", comment: null, columns: [{ name: "id", type: "bigint", nullable: false, primaryKey: true, defaultValue: null, comment: null }] };
  const replies: Parameters<typeof startPlugin>[0] = {};
  const host = await startPlugin(replies);
  const { done } = host.call("dbx_schema", { connection: "shop" });
  await act(async () => { await done; });
  replies.schema = { body: { kind: "details", tables: [detail] } };
  await user.click(screen.getByRole("button", { name: "orders" }));
  expect(await screen.findByText("bigint")).toBeTruthy();
  expect(host.sent("schema").at(-1)).toEqual({ connectionId: "pg-1", tables: ["orders"] });
});

it("puts DBX settings in Settings and saves which connections skip the question", async () => {
  const user = userEvent.setup();
  const host = await startPlugin();
  const view = host.views[0]!;
  expect(view).toMatchObject({ id: "config", label: "%view.label%", sidebar: false });
  render(<view.component />);
  await screen.findByText("Connected · dbx-mcp 1.2.3");
  const toggle = screen.getByRole("switch", { name: "Write to shop without asking" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await user.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  expect(host.sent("settingsPut")).toEqual([{ autoRunConnectionIds: ["pg-1"] }]);
});
