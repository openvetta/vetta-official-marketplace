import { describe, expect, it } from "vitest";
import { createBillionContext } from "../src/billion-context";
import { fixture } from "./helpers";

function setup() {
  const f = fixture();
  return { f, billionContext: createBillionContext(f.context) };
}

describe("fetching an upstream's model list through the plugin's own proxy", () => {
  it("asks an OpenAI-compatible upstream for /models with the typed key", async () => {
    const { f, billionContext } = setup();
    f.request.mockResolvedValue({ ok: true, status: 200, statusText: "OK", headers: {}, body: { data: [{ id: "gpt-a" }, { id: "gpt-b" }, { nope: 1 }] } });

    const models = await billionContext.fetchModels({ protocol: "openai-completions", baseUrl: "https://api.example.com/v1", apiKey: "sk-typed" });

    expect(f.request).toHaveBeenCalledWith("proxy", expect.objectContaining({
      path: "/bili/https://api.example.com/v1/models",
      headers: { Authorization: "Bearer sk-typed" }
    }));
    expect(models).toEqual([{ id: "gpt-a" }, { id: "gpt-b" }]);
    await billionContext.dispose();
  });

  it("uses Anthropic's header scheme and reads display names", async () => {
    const { f, billionContext } = setup();
    f.request.mockResolvedValue({ ok: true, status: 200, statusText: "OK", headers: {}, body: { data: [{ id: "claude-x", display_name: "Claude X" }] } });

    const models = await billionContext.fetchModels({ protocol: "anthropic-messages", baseUrl: "https://api.anthropic.com", apiKey: "sk-ant" });

    expect(f.request).toHaveBeenCalledWith("proxy", expect.objectContaining({
      path: "/bili/https://api.anthropic.com/v1/models?limit=1000",
      headers: { "x-api-key": "sk-ant", "anthropic-version": "2023-06-01" }
    }));
    expect(models).toEqual([{ id: "claude-x", name: "Claude X" }]);
    await billionContext.dispose();
  });

  it("reads Gemini's token limits so the windows need no typing", async () => {
    const { f, billionContext } = setup();
    f.request.mockResolvedValue({ ok: true, status: 200, statusText: "OK", headers: {}, body: { models: [{ name: "models/gemini-pro", displayName: "Gemini Pro", inputTokenLimit: 1048576, outputTokenLimit: 65536 }] } });

    const models = await billionContext.fetchModels({ protocol: "google-generative-ai", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "k" });

    expect(models).toEqual([{ id: "gemini-pro", name: "Gemini Pro", contextWindow: 1048576, maxTokens: 65536 }]);
    await billionContext.dispose();
  });

  it("uses the saved key when editing an upstream and the key field is blank", async () => {
    const { f, billionContext } = setup();
    f.secrets.set("upstream-key-u-1", "sk-saved");
    f.request.mockResolvedValue({ ok: true, status: 200, statusText: "OK", headers: {}, body: { data: [] } });

    await billionContext.fetchModels({ id: "u-1", protocol: "openai-completions", baseUrl: "https://api.example.com/v1", apiKey: "" });

    expect(f.request).toHaveBeenCalledWith("proxy", expect.objectContaining({ headers: { Authorization: "Bearer sk-saved" } }));
    await billionContext.dispose();
  });

  it("reports an upstream with no models endpoint so the user can type the models instead", async () => {
    const { f, billionContext } = setup();
    f.request.mockResolvedValue({ ok: false, status: 404, statusText: "Not Found", headers: {}, body: {} });

    await expect(billionContext.fetchModels({ protocol: "openai-completions", baseUrl: "https://api.example.com/v1", apiKey: "k" }))
      .rejects.toThrow("HTTP 404 Not Found");
    await billionContext.dispose();
  });
});
