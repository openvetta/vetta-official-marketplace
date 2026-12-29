import type { PluginStorageApi } from "@vetta-org/plugin-sdk";
import type { ZodType } from "zod";

/** One JSON file of the plugin, read once, validated, and written in the order changes were made. */
export class SerialFile<T> {
  private value: Promise<T> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(value: T) => void>();

  constructor(private readonly storage: PluginStorageApi, private readonly path: string, private readonly schema: ZodType<T>, private readonly empty: T) {}

  read(): Promise<T> {
    this.value ??= this.load().catch((error: unknown) => {
      this.value = undefined;
      throw error;
    });
    return this.value;
  }

  /** Runs `change` after every earlier change is stored. A change that throws leaves the file as it was. */
  update<R>(change: (current: T) => { next: T; result: R }): Promise<R> {
    const run = this.queue.then(async () => {
      const { next, result } = change(await this.read());
      await this.storage.writeFile(this.path, JSON.stringify(next, null, 2), "utf8");
      this.value = Promise.resolve(next);
      for (const listener of this.listeners) listener(next);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  onChange(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private async load(): Promise<T> {
    const raw = await this.storage.readFile(this.path, "utf8");
    return raw === null ? this.empty : this.schema.parse(JSON.parse(raw));
  }
}
