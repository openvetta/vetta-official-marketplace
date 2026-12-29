import type { PluginSecretsApi, PluginStorageApi } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import type { MailAccountConfig } from "../../service/src/contract";
import { SerialFile } from "./serial-file";

const serverSchema = z.object({ host: z.string().min(1), port: z.number().int().min(1).max(65535), secure: z.boolean() });
const accountSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(3),
  displayName: z.string().optional(),
  username: z.string().min(1),
  imap: serverSchema,
  smtp: serverSchema,
  proxy: z.string().optional(),
  notify: z.boolean()
});
export type MailAccount = z.infer<typeof accountSchema>;

const secretKey = (accountId: string) => `password.${accountId}`;

/** Accounts live in a plain file; their passwords only in Vetta's encrypted vault. */
export class AccountStore {
  private readonly file: SerialFile<MailAccount[]>;
  readonly onChange: SerialFile<MailAccount[]>["onChange"];

  constructor(storage: PluginStorageApi, private readonly secrets: PluginSecretsApi) {
    this.file = new SerialFile(storage, "accounts.json", z.array(accountSchema), []);
    this.onChange = this.file.onChange.bind(this.file);
  }

  list(): Promise<MailAccount[]> {
    return this.file.read();
  }

  /** Adds the account, or replaces the one with the same address: connecting again is how a password is renewed. */
  async save(account: Omit<MailAccount, "id">, password: string): Promise<MailAccount> {
    const existing = (await this.list()).find((candidate) => candidate.email.toLowerCase() === account.email.toLowerCase());
    const saved: MailAccount = { ...account, id: existing?.id ?? crypto.randomUUID() };
    await this.secrets.set(secretKey(saved.id), password);
    return this.file.update((accounts) => ({
      next: existing ? accounts.map((candidate) => (candidate.id === saved.id ? saved : candidate)) : [...accounts, saved],
      result: saved
    }));
  }

  setNotify(accountId: string, notify: boolean): Promise<void> {
    return this.file.update((accounts) => ({ next: accounts.map((account) => (account.id === accountId ? { ...account, notify } : account)), result: undefined }));
  }

  async remove(accountId: string): Promise<void> {
    await this.secrets.delete(secretKey(accountId));
    await this.file.update((accounts) => ({ next: accounts.filter((account) => account.id !== accountId), result: undefined }));
  }

  /** What the service needs to sign in. Accounts whose password is gone are left out and named in `missing`. */
  async credentials(): Promise<{ ready: MailAccountConfig[]; missing: string[] }> {
    const ready: MailAccountConfig[] = [];
    const missing: string[] = [];
    for (const { notify: _notify, ...account } of await this.list()) {
      const password = await this.secrets.get(secretKey(account.id));
      if (password) ready.push({ ...account, password });
      else missing.push(account.id);
    }
    return { ready, missing };
  }
}
