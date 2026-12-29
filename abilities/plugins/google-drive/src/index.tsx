import { definePlugin } from "@vetta-org/plugin-sdk";
import { createElement } from "react";
import { WORKSPACE_VIEW_ID } from "./constants";
import { DriveCenter } from "./domain/drive-center";
import { DriveWorkspaceView } from "./features/workspace/components/drive-workspace-view";
import { registerDriveTools } from "./tools/register-tools";
import "./style.css";

export default definePlugin({
  activate(ctx) {
    const center = new DriveCenter(ctx);
    ctx.ui.registerWorkspaceView({
      id: WORKSPACE_VIEW_ID,
      label: "%view.label%",
      description: "%view.description%",
      icon: "icon-[simple-icons--googledrive]",
      component: () => createElement(DriveWorkspaceView, { center })
    });
    const tools = registerDriveTools(ctx, center);
    void center.start().catch((error: unknown) => center.reportError("connect.startFailed", error));
    return () => {
      for (const tool of tools) tool.dispose();
      center.dispose();
    };
  }
});
