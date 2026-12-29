export const PLUGIN_ID = "docker-console";
export const WORKSPACE_VIEW_ID = "docker";
export const PROJECT_TAB_ID = "project";
export const APPROVAL_CARD_TYPE = "docker-console:approval";

export const WORKSPACE_TABS = ["overview", "containers", "topology", "resources", "agent"] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];
