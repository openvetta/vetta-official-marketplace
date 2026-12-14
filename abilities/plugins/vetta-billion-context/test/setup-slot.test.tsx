import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBillionContext, type BillionContext } from "../src/billion-context";
import { BillionContextSetupSlot } from "../src/features/service/components/billion-context-setup-slot";
import { CLAUDE, DEEPSEEK, fixture } from "./helpers";

vi.mock("@vetta-org/plugin-sdk", () => {
  const t = (key: string, values?: { count?: number }) => values?.count !== undefined ? `${key} ${values.count}` : key;
  return { useTranslation: () => ({ t }) };
});

let active: BillionContext | undefined;
afterEach(async () => { cleanup(); await active?.dispose(); active = undefined; });

function mount(options: Parameters<typeof fixture>[0]) {
  const f = fixture(options);
  active = createBillionContext(f.context);
  render(<BillionContextSetupSlot billionContext={active} />);
  return { f, user: userEvent.setup() };
}

describe("the ability page", () => {
  it("says how many providers are compressed while the service runs", async () => {
    mount({ providers: [DEEPSEEK, CLAUDE], switchedOn: ["deepseek"] });

    expect(await screen.findByText("service.phase.ready")).toBeTruthy();
    expect(await screen.findByText("setup.summary.compressing.one 1")).toBeTruthy();
  });

  it("says switched-on providers wait for the service while it is stopped", async () => {
    mount({ status: { phase: "stopped" }, providers: [DEEPSEEK, CLAUDE], switchedOn: ["deepseek", "anthropic"] });

    expect(await screen.findByText("setup.summary.direct.other 2")).toBeTruthy();
  });

  it("says nothing is switched on yet", async () => {
    mount({ providers: [DEEPSEEK] });

    expect(await screen.findByText("setup.summary.none")).toBeTruthy();
  });

  it("opens the plugin's own page from its button", async () => {
    const { f, user } = mount({ providers: [DEEPSEEK] });

    await user.click(screen.getByRole("button", { name: "setup.open" }));

    expect(f.ui.openWorkspaceView).toHaveBeenCalledWith("overview");
  });
});
