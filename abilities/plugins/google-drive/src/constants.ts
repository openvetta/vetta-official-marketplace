export const PLUGIN_ID = "google-drive";
export const PROVIDER_ID = "google";
export const WORKSPACE_VIEW_ID = "drive";

/** See every file, change none. Creating files is covered by `drive.file`, which plugin.json asks for as well. */
export const READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

/** Google's one-page setup: makes a project, switches the APIs on and creates a client only its owner can use. */
export const CREDENTIALS_URL = "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";
