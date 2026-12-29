import type { PluginStorageApi } from "@vetta-org/plugin-sdk";

export type TextStorage = Pick<PluginStorageApi, "readFile" | "writeFile">;

/** Writes one file in order, and only the newest of the writes that piled up meanwhile. */
export class SerialFile {
  private pending: string | null = null;
  private running: Promise<void> | null = null;

  constructor(private readonly storage: TextStorage, private readonly path: string, private readonly onError: (error: unknown) => void) {}

  async read(): Promise<unknown> {
    const text = await this.storage.readFile(this.path, "utf8");
    return text === null ? null : (JSON.parse(text) as unknown);
  }

  write(value: unknown): Promise<void> {
    this.pending = JSON.stringify(value, null, 2);
    this.running ??= this.flush().finally(() => { this.running = null; });
    return this.running;
  }

  private async flush(): Promise<void> {
    while (this.pending !== null) {
      const data = this.pending;
      this.pending = null;
      try {
        await this.storage.writeFile(this.path, data, "utf8");
      } catch (error) {
        this.onError(error);
      }
    }
  }
}
