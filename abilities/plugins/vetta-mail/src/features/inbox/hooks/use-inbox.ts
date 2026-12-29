import { useCallback, useEffect, useRef, useState } from "react";
import type { MailMessage, MailSummary } from "../../../../service/src/contract";
import type { MailAccount } from "../../../domain/account-store";
import type { MailCenter } from "../../../domain/mail-center";

const PER_ACCOUNT = 40;

/** Latest inbox mail of every account, refreshed when mail arrives or the filter changes. */
export function useInbox(center: MailCenter, accounts: readonly MailAccount[], arrivals: number, filter: { query: string; unread: boolean }) {
  const { query, unread } = filter;
  const [messages, setMessages] = useState<MailSummary[]>();
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);
  const accountKey = accounts.map((account) => account.id).join();

  const refresh = useCallback(async () => {
    const run = ++latest.current;
    setLoading(true);
    const results = await Promise.all(accounts.map(async ({ id, email }) => {
      try {
        await center.ready();
        return { messages: (await center.client.search({ accountId: id, limit: PER_ACCOUNT, ...(query ? { query } : {}), ...(unread ? { unread } : {}) })).messages };
      } catch (error) {
        return { messages: [], error: `${email}: ${center.explain(error)}` };
      }
    }));
    if (run !== latest.current) return;
    setMessages(results.flatMap((result) => result.messages).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")));
    setErrors(results.flatMap((result) => (result.error ? [result.error] : [])));
    setLoading(false);
    // `accounts` gets a new identity whenever any setting is saved; only its members matter here.
  }, [center, accountKey, query, unread]);

  useEffect(() => { void refresh(); }, [refresh, arrivals]);
  return { messages, errors, loading, refresh };
}

export function useMessage(center: MailCenter, id: string | undefined) {
  const [loaded, setLoaded] = useState<{ id: string; message?: MailMessage; error?: string }>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    center.ready().then(() => center.client.read(id)).then(
      (message) => { if (active) setLoaded({ id, message }); },
      (error: unknown) => { if (active) setLoaded({ id, error: center.explain(error) }); }
    );
    return () => { active = false; };
  }, [center, id]);
  return loaded?.id === id ? loaded : undefined;
}
