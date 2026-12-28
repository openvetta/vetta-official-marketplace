import { describe, expect, it } from "vitest";
import {
  parseBochaResults,
  parseBraveResults,
  parseDeepSeekPage,
  parseDeepSeekResults,
  parseExaMcpText,
  parseExaResults,
  parseKeenablePage,
  parseKeenableResults,
  parseSearxngResults,
  parseTavilyResults
} from "../domain/provider-responses";

describe("provider responses", () => {
  it("reads Brave results and strips highlight markup", () => {
    const hits = parseBraveResults({
      web: {
        results: [
          { title: "Vetta", url: "https://openvetta.com", description: "An <strong>open</strong> agent &amp; tools" }
        ]
      }
    });
    expect(hits).toEqual([
      { title: "Vetta", url: "https://openvetta.com", snippet: "An open agent & tools", published: undefined }
    ]);
  });

  it("reads Tavily results", () => {
    const hits = parseTavilyResults({
      results: [{ title: "Docs", url: "https://example.com/docs", content: "How it works", published_date: "2026-01-02" }]
    });
    expect(hits[0]).toMatchObject({ title: "Docs", url: "https://example.com/docs", published: "2026-01-02" });
  });

  it("reads Bocha web pages", () => {
    const hits = parseBochaResults({
      data: { webPages: { value: [{ name: "博查", url: "https://bochaai.com", snippet: "s", summary: "摘要内容" }] } }
    });
    expect(hits[0]).toMatchObject({ title: "博查", url: "https://bochaai.com", snippet: "摘要内容" });
  });

  it("reads SearXNG results", () => {
    const hits = parseSearxngResults({
      results: [{ title: "A", url: "https://a.example", content: "text", publishedDate: "2025-01-01" }]
    });
    expect(hits[0]).toMatchObject({ title: "A", url: "https://a.example", published: "2025-01-01" });
  });

  it("reads Exa API results", () => {
    const hits = parseExaResults({ results: [{ title: "Exa", url: "https://exa.ai", text: "Semantic search" }] });
    expect(hits[0]).toMatchObject({ title: "Exa", url: "https://exa.ai", snippet: "Semantic search" });
  });

  it("parses the free Exa MCP answer format", () => {
    const text = [
      "Title: Vetta — Open-Source Agents",
      "URL: https://www.openvetta.com/",
      "Published: N/A",
      "Author: N/A",
      "Highlights:",
      "Vetta is built for work and coding.",
      "",
      "Title: Second page",
      "URL: https://example.com/second",
      "Published: 2026-02-01",
      "Author: Jane",
      "Highlights:",
      "Snippet here."
    ].join("\n");
    const hits = parseExaMcpText(text);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({ title: "Vetta — Open-Source Agents", url: "https://www.openvetta.com/" });
    expect(hits[0].published).toBeUndefined();
    expect(hits[1].published).toBe("2026-02-01");
  });

  it("drops duplicates and non-http URLs", () => {
    const hits = parseSearxngResults({
      results: [
        { title: "A", url: "https://a.example", content: "" },
        { title: "A again", url: "https://a.example", content: "" },
        { title: "Bad", url: "javascript:alert(1)", content: "" }
      ]
    });
    expect(hits).toHaveLength(1);
  });

  it("survives a provider returning an unexpected shape", () => {
    expect(parseBraveResults({ web: "nope" })).toEqual([]);
    expect(parseTavilyResults(null)).toEqual([]);
    expect(parseBochaResults({ data: null })).toEqual([]);
    expect(parseDeepSeekResults({ results: "nope" })).toEqual([]);
    expect(parseDeepSeekPage(null)).toEqual({ title: "", content: "" });
    expect(parseKeenableResults({ results: "nope" })).toEqual([]);
    expect(parseKeenablePage(null)).toEqual({ title: "", content: "" });
  });

  it("reads DeepSeek results, preferring the longer summary", () => {
    const hits = parseDeepSeekResults({
      results: [
        {
          rerank_score: 2.4,
          title: "DeepSeek V4 模型发布",
          url: "https://example.com/deepseek-v4",
          snippet: "短摘要",
          summary: "长摘要，适合模型阅读。",
          content: "",
          site_name: null,
          date: "2026-06-01T00:00:00+00:00",
          authority: 3
        },
        { title: "No summary", url: "https://example.com/plain", snippet: "Only the short one", summary: null, date: null }
      ]
    });
    expect(hits).toEqual([
      {
        title: "DeepSeek V4 模型发布",
        url: "https://example.com/deepseek-v4",
        snippet: "长摘要，适合模型阅读。",
        published: "2026-06-01T00:00:00+00:00"
      },
      { title: "No summary", url: "https://example.com/plain", snippet: "Only the short one", published: undefined }
    ]);
  });

  it("reads a DeepSeek page", () => {
    expect(parseDeepSeekPage({ title: " Example ", content: "# Example\n\nBody\n" })).toEqual({
      title: "Example",
      content: "# Example\n\nBody"
    });
  });

  it("reads Keenable results from snippet, not the empty description", () => {
    const hits = parseKeenableResults({
      query: "vetta",
      results: [
        {
          title: "GitHub - openvetta/open-vetta",
          url: "https://github.com/openvetta/open-vetta",
          description: "",
          snippet: "# Open Vetta\nAn open-source desktop AI agent\n\nfor real work.",
          acquired_at: "2026-12-11T08:02:46Z"
        },
        { title: "", url: "https://example.com/untitled", description: "", snippet: "x".repeat(900) }
      ]
    });
    expect(hits[0]).toEqual({
      title: "GitHub - openvetta/open-vetta",
      url: "https://github.com/openvetta/open-vetta",
      snippet: "# Open Vetta An open-source desktop AI agent for real work."
    });
    expect(hits[1].title).toBe("example.com");
    expect(hits[1].snippet).toHaveLength(600);
  });

  it("reads a Keenable page, or the reason it could not be read", () => {
    expect(
      parseKeenablePage({ results: [{ url: "https://example.com/", title: " Example ", content: "# Example\n\nBody\n", status: "ok" }] })
    ).toEqual({ title: "Example", content: "# Example\n\nBody" });
    expect(
      parseKeenablePage({
        results: [{ url: "https://example.invalid/", status: "failed", error: { status: 502, message: "The target page could not be reached." } }]
      })
    ).toEqual({ title: "", content: "", error: "The target page could not be reached." });
  });
});
