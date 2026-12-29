/** Translation function shape shared by plugin components (matches PluginTranslate). */
export type Translator = (key: string, params?: Record<string, string | number>) => string;
