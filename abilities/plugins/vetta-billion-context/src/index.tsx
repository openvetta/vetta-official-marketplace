import { definePlugin } from "@vetta-org/plugin-sdk";
import { createElement } from "react";
import { createBillionContext, resumeService } from "./billion-context";
import { PLUGIN_ID } from "./constants";
import { BillionContextSetupSlot } from "./features/service/components/billion-context-setup-slot";
import "./style.css";

export default definePlugin({
  activate(ctx) {
    const billionContext = createBillionContext(ctx);
    void resumeService(ctx).catch((error: unknown) => billionContext.reportError("error.start", error));
    const slot = ctx.ui.registerAbilityDetailSlot({
      id: "setup",
      abilityId: PLUGIN_ID,
      component: () => createElement(BillionContextSetupSlot, { billionContext })
    });
    return async () => {
      slot.dispose();
      await billionContext.dispose();
    };
  }
});
