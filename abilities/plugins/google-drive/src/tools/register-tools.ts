import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { DriveCenter } from "../domain/drive-center";
import { createDriveCreateTool } from "./drive-create";
import { createDriveDownloadTool } from "./drive-download";
import { createDriveFilesTool } from "./drive-files";
import { createDriveReadTool } from "./drive-read";

/** Nothing here changes, shares or deletes an existing file. For files Vetta did not create, Google would refuse it too. */
export function registerDriveTools(ctx: PluginContext, center: DriveCenter): Disposable[] {
  return [
    ctx.agent.registerTool(createDriveFilesTool(center)),
    ctx.agent.registerTool(createDriveReadTool(center)),
    ctx.agent.registerTool(createDriveDownloadTool(ctx, center)),
    ctx.agent.registerTool(createDriveCreateTool(center))
  ];
}
