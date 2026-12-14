import { z } from "zod";

/** The proxy's own dashboard data. Root-relative on the service; answers JSON. */
export const PROXY_OVERVIEW_PATH = "/__bili/overview";

const sessionSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  model: z.string().optional(),
  requests: z.number(),
  contextTokens: z.number(),
  contextWindow: z.number().optional(),
  tokensSaved: z.number(),
  foldCount: z.number().optional(),
  lastSeen: z.string()
});

const overviewSchema = z.object({
  overview: z.object({
    sessions: z.number(),
    requests: z.number(),
    inputTokens: z.number(),
    grossSavedTotal: z.number(),
    foldsTotal: z.number(),
    recent: z.array(sessionSchema)
  })
});

export type ProxySession = {
  id: string;
  /** The proxy's own label: the host's title, or the opening words of the conversation. */
  title?: string;
  model?: string;
  requests: number;
  /** Tokens the model received on the latest request. */
  contextTokens: number;
  contextWindow?: number;
  /** Original tokens currently folded into summaries, so no longer sent. */
  foldedTokens: number;
  compressions: number;
  lastSeen: string;
};

export type ProxyActivity = {
  sessions: number;
  requests: number;
  compressions: number;
  /** Input tokens sent to providers across all sessions. */
  sentTokens: number;
  /** Input tokens that later requests did not carry because earlier turns were folded. */
  savedTokens: number;
  recent: ProxySession[];
};

export function parseProxyOverview(body: unknown): ProxyActivity {
  const { overview } = overviewSchema.parse(body);
  return {
    sessions: overview.sessions,
    requests: overview.requests,
    compressions: overview.foldsTotal,
    sentTokens: overview.inputTokens,
    savedTokens: overview.grossSavedTotal,
    recent: overview.recent.map((session) => ({
      id: session.id,
      ...(session.title ? { title: session.title } : {}),
      ...(session.model ? { model: session.model } : {}),
      requests: session.requests,
      contextTokens: session.contextTokens,
      ...(session.contextWindow !== undefined ? { contextWindow: session.contextWindow } : {}),
      foldedTokens: session.tokensSaved,
      compressions: session.foldCount ?? 0,
      lastSeen: session.lastSeen
    }))
  };
}
