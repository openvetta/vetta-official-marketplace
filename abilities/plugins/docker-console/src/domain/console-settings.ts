import { z } from "zod";
import { Observable } from "../shared/state/observable";
import { SerialFile, type TextStorage } from "./serial-file";

/**
 * How far an agent may go on its own.
 * - `observe`: look, never touch.
 * - `confirm`: every change waits for the user.
 * - `autopilot`: routine changes run at once; open-ended and destructive ones still wait.
 */
export const AUTONOMY_LEVELS = ["observe", "confirm", "autopilot"] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export const ONCALL_MODES = ["off", "notify", "diagnose"] as const;
/** `diagnose` calls the user's model, so it is never the default. */
export type OncallMode = (typeof ONCALL_MODES)[number];

/**
 * Missing fields take the defaults, so a file saved by an older version stays valid when a field is
 * added. Values are checked one by one in `recoverSettings`, because a wrong value means different
 * things depending on which rule it touches.
 */
const settingsShape = z.object({
  autonomy: z.enum(AUTONOMY_LEVELS).default("confirm"),
  /** Container names no agent may change. Names, not ids: they survive a rebuild. */
  protectedContainers: z.array(z.string()).default([]),
  /** Stop agents from getting round the rules above through the plain shell. */
  guardShell: z.boolean().default(true),
  /** Docker context to use; null follows the CLI. */
  contextName: z.string().nullable().default(null),
  oncallMode: z.enum(ONCALL_MODES).default("notify"),
  /** `provider/model`; null uses the default model. */
  oncallModel: z.string().nullable().default(null),
  oncallDailyLimit: z.number().int().min(1).max(200).default(20),
  /** Container names the watch ignores. */
  oncallIgnored: z.array(z.string()).default([])
});

export type ConsoleSettings = z.infer<typeof settingsShape>;
export const DEFAULT_SETTINGS: ConsoleSettings = settingsShape.parse({});

/** A wrong value here only loses a convenience, so that one field falls back on its own. */
const restShape = z.object({
  contextName: z.string().nullable().catch(null),
  oncallMode: z.enum(ONCALL_MODES).catch("notify"),
  oncallModel: z.string().nullable().catch(null),
  oncallDailyLimit: z.number().int().min(1).max(200).catch(20),
  oncallIgnored: z.array(z.string()).catch([])
});

type RestSettings = z.infer<typeof restShape>;
type SecuritySettings = Pick<ConsoleSettings, "autonomy" | "protectedContainers" | "guardShell">;

const isAutonomy = (value: unknown): value is AutonomyLevel => typeof value === "string" && (AUTONOMY_LEVELS as readonly string[]).includes(value);

/**
 * The three rules that decide what an agent may do. Wrong types here cannot be papered over field
 * by field: an unreadable protected list would turn into an empty one and let an agent touch the
 * containers the user meant to protect. Names that can still be read are kept.
 */
function readSecurity(record: Record<string, unknown>): { rules: SecuritySettings; damaged: string | null } {
  const present = (key: string): boolean => Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined;
  let damaged: string | null = null;

  let autonomy: AutonomyLevel = DEFAULT_SETTINGS.autonomy;
  if (present("autonomy")) {
    if (isAutonomy(record.autonomy)) autonomy = record.autonomy;
    else damaged ??= "autonomy";
  }

  let guardShell: boolean = DEFAULT_SETTINGS.guardShell;
  if (present("guardShell")) {
    if (typeof record.guardShell === "boolean") guardShell = record.guardShell;
    else damaged ??= "guardShell";
  }

  let protectedContainers: string[] = [];
  if (present("protectedContainers")) {
    const value = record.protectedContainers;
    if (Array.isArray(value)) {
      const names = value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
      if (names.length !== value.length) damaged ??= "protectedContainers";
      protectedContainers = [...new Set(names)];
    } else if (typeof value === "string") {
      // One name saved as a plain string: still a name worth protecting.
      protectedContainers = value.trim() ? [value.trim()] : [];
      damaged ??= "protectedContainers";
    } else {
      damaged ??= "protectedContainers";
    }
  }

  return { rules: { autonomy, protectedContainers, guardShell }, damaged };
}

interface Recovery {
  settings: ConsoleSettings;
  /** Why the file was treated as damaged, or null when every rule in it could be trusted. */
  damage: string | null;
}

function recoverSettings(raw: unknown): Recovery {
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!record) {
    return {
      settings: { ...DEFAULT_SETTINGS, autonomy: "observe", guardShell: true },
      damage: "settings.json is not a settings object"
    };
  }
  const rest: RestSettings = restShape.parse(record);
  const { rules, damaged } = readSecurity(record);
  if (damaged === null) return { settings: { ...rest, ...rules }, damage: null };
  return {
    // Run at the strictest level until the user sets the rules again; keep the names we could read.
    settings: { ...rest, ...rules, autonomy: "observe", guardShell: true },
    damage: `settings.json has an unreadable ${damaged}; the rules ran at the strictest level instead`
  };
}

export class SettingsStore {
  /** Placeholder until `loaded` is true; nobody may act on rules before then. */
  readonly state = new Observable<ConsoleSettings>(DEFAULT_SETTINGS);
  readonly loaded = new Observable(false);
  private readonly file: SerialFile;
  private loading: Promise<void> | null = null;

  constructor(storage: TextStorage, onError: (error: unknown) => void, private readonly onUnreadable: (error: unknown) => void) {
    this.file = new SerialFile(storage, "settings.json", onError);
  }

  current(): ConsoleSettings {
    return this.state.get();
  }

  /** Read once; later calls wait for the same read. */
  load(): Promise<void> {
    this.loading ??= this.read();
    return this.loading;
  }

  /** Resolves once the saved settings are known, either from disk or from a failed read. */
  whenLoaded(): Promise<void> {
    return this.load();
  }

  /**
   * Change settings. Once the saved settings are read the change is visible in the same tick; before
   * that it waits for the read, so it lands on the user's settings instead of on placeholders.
   */
  async update(changes: Partial<ConsoleSettings>): Promise<void> {
    if (!this.loaded.get()) {
      // The read reports its own failure; the change still goes through.
      try { await this.whenLoaded(); } catch { /* already reported */ }
    }
    this.state.set({ ...this.current(), ...changes });
    return this.file.write(this.current());
  }

  /** Toggle after the read, so the list is the saved one and not the empty placeholder. */
  async toggleProtected(containerName: string): Promise<void> {
    if (!this.loaded.get()) {
      try { await this.whenLoaded(); } catch { /* already reported */ }
    }
    const { protectedContainers } = this.current();
    return this.update({
      protectedContainers: protectedContainers.includes(containerName)
        ? protectedContainers.filter((name) => name !== containerName)
        : [...protectedContainers, containerName]
    });
  }

  private async read(): Promise<void> {
    let saved: unknown;
    try {
      saved = await this.file.read();
    } catch (error) {
      this.fallback(error);
      return;
    }
    if (saved === null) {
      // A first run is not a failure.
      this.apply(DEFAULT_SETTINGS);
      return;
    }
    const recovered = recoverSettings(saved);
    this.apply(recovered.settings);
    if (recovered.damage !== null) this.onUnreadable(new Error(recovered.damage));
  }

  /**
   * Never pretend unreadable rules are the defaults: the user may have picked observe-only or
   * protected containers. Run at the strictest level, tell the user, and leave the file alone so
   * their choices are not overwritten until they change something themselves.
   */
  private fallback(error: unknown): void {
    this.apply({ ...DEFAULT_SETTINGS, autonomy: "observe", guardShell: true });
    this.onUnreadable(error);
  }

  private apply(settings: ConsoleSettings): void {
    this.state.set(settings);
    this.loaded.set(true);
  }
}
