import type { Disposable, PluginConnectionStatus, PluginContext } from "@vetta-org/plugin-sdk";

/** OAuth provider id declared in `plugin.json#providers.oauth`. */
export const GOOGLE_OAUTH_PROVIDER_ID = "gsc";

function hasConnectionsApi(ctx: PluginContext): boolean {
  return ctx.permissions.has("connections.manage") && typeof ctx.connections?.getStatus === "function";
}

/** Current OAuth account status for Google Search Console, or `null` when unsupported. */
export async function getGoogleOAuthStatus(ctx: PluginContext): Promise<PluginConnectionStatus | null> {
  if (!hasConnectionsApi(ctx)) return null;
  try {
    return await ctx.connections.getStatus(GOOGLE_OAUTH_PROVIDER_ID);
  } catch {
    return null;
  }
}

/** Register the user's own Google OAuth client (client secret never ships in the plugin). */
export async function setGoogleOAuthClient(
  ctx: PluginContext,
  client: { clientId: string; clientSecret?: string } | null,
): Promise<void> {
  if (!hasConnectionsApi(ctx)) {
    throw new Error("Host does not support OAuth connections (requires connections.manage and Plugin API 2.23).");
  }
  await ctx.connections.setClient(
    GOOGLE_OAUTH_PROVIDER_ID,
    client ? { clientId: client.clientId.trim(), clientSecret: client.clientSecret?.trim() || undefined } : null,
  );
}

/**
 * Open the host browser OAuth flow. Optionally supplies the user's own client id/secret first.
 * Call from a user action — the host waits up to 5 minutes for the callback.
 */
export async function authorizeGoogleOAuth(
  ctx: PluginContext,
  client?: { clientId?: string; clientSecret?: string },
): Promise<PluginConnectionStatus> {
  if (!hasConnectionsApi(ctx)) {
    throw new Error("Host does not support OAuth connections (requires connections.manage and Plugin API 2.23).");
  }
  if (client?.clientId?.trim()) {
    await setGoogleOAuthClient(ctx, {
      clientId: client.clientId,
      clientSecret: client.clientSecret,
    });
  }
  return ctx.connections.authorize(GOOGLE_OAUTH_PROVIDER_ID);
}

/** Forget the connected Google account (keeps the registered OAuth client). */
export async function disconnectGoogleOAuth(ctx: PluginContext): Promise<void> {
  if (!hasConnectionsApi(ctx)) return;
  await ctx.connections.disconnect(GOOGLE_OAUTH_PROVIDER_ID);
}

/**
 * A valid access token minted/refreshed by the host, or `null` when not connected.
 * `forceRefresh` is passed after the service answered 401.
 */
export async function getGoogleOAuthAccessToken(
  ctx: PluginContext,
  options?: { forceRefresh?: boolean },
): Promise<string | null> {
  if (!hasConnectionsApi(ctx)) return null;
  try {
    return await ctx.connections.getAccessToken(
      GOOGLE_OAUTH_PROVIDER_ID,
      options?.forceRefresh ? { forceRefresh: true } : undefined,
    );
  } catch {
    return null;
  }
}

export function onGoogleOAuthStatusChanged(
  ctx: PluginContext,
  listener: (status: PluginConnectionStatus) => void,
): Disposable | null {
  if (!hasConnectionsApi(ctx) || typeof ctx.connections.onDidChange !== "function") return null;
  return ctx.connections.onDidChange(listener);
}
