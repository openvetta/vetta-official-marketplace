import type { MailAccountConfig } from "./contract";
import { isRouteFailure } from "./failures";

function environmentProxy(): string | undefined {
  const { env } = process;
  return env.ALL_PROXY || env.all_proxy || env.HTTPS_PROXY || env.https_proxy || undefined;
}

/**
 * Connects over the first route that works: the account's own proxy when it has one, otherwise
 * directly and then through the proxy Vetta runs with. Direct goes first because many proxies
 * refuse mail ports, and mail inside the user's own country rarely needs one.
 */
export async function overWorkingRoute<T>(account: MailAccountConfig, connect: (proxy: string | undefined) => Promise<T>): Promise<T> {
  if (account.proxy) return connect(account.proxy);
  try {
    return await connect(undefined);
  } catch (error) {
    const proxy = environmentProxy();
    if (!proxy || !isRouteFailure(error)) throw error;
    return connect(proxy);
  }
}

/** Set only by the service's own tests, which talk to a mail server without a trusted certificate. */
export const allowInsecure = process.env.VETTA_MAIL_TEST_INSECURE === "1";
