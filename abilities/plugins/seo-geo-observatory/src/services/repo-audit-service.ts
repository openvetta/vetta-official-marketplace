import type { PluginContext } from "@vetta-org/plugin-sdk";
import type { RepoSeoCheckReport } from "../domain/observatory-types";

export async function auditLocalRepoSeo(ctx: PluginContext, rootPath: string): Promise<RepoSeoCheckReport> {
  const checkedAt = new Date().toISOString();
  if (!ctx.permissions.has("fs.read")) {
    throw new Error("Missing fs.read permission to inspect bound local repository.");
  }

  const allFiles = await ctx.fs.listFilesRecursive(rootPath);
  const robotsPaths = allFiles.filter((f) => /(?:^|\/)robots\.(?:txt|ts|js|mjs)$/i.test(f.relPath)).map((f) => f.relPath);
  const sitemapPaths = allFiles.filter((f) => /(?:^|\/)sitemap.*\.(?:xml|ts|js|mjs)$/i.test(f.relPath)).map((f) => f.relPath);
  const llmsPaths = allFiles.filter((f) => /(?:^|\/)llms(?:-full)?\.txt$/i.test(f.relPath)).map((f) => f.relPath);
  const indexNowFiles = allFiles.filter((f) => /public\/[a-zA-Z0-9-]{8,128}\.txt$/i.test(f.relPath));

  const candidateTemplateFiles = allFiles
    .filter((f) => /\.(?:tsx|jsx|html|astro|vue|svelte|mdx|ts|js)$/i.test(f.relPath))
    .filter((f) => !/(?:test|spec|node_modules|dist|build)\//i.test(f.relPath))
    .slice(0, 80);

  const jsonLdFiles: string[] = [];
  const metaFiles: string[] = [];
  const issues: RepoSeoCheckReport["issues"] = [];

  for (const ref of candidateTemplateFiles) {
    try {
      const file = await ctx.fs.readFile(ref.path);
      const text = file.content;
      if (/application\/ld\+json|schema\.org/i.test(text)) {
        jsonLdFiles.push(ref.relPath);
      }
      if (/canonical|og:title|generateMetadata|export const metadata|<meta\s+name=/i.test(text)) {
        metaFiles.push(ref.relPath);
      }
      if (/noindex/i.test(text) && !/dev|staging|preview|draft/i.test(text)) {
        issues.push({
          severity: "major",
          title: "Hardcoded noindex found in source file",
          detail: "Verify this noindex directive is intentional and does not affect production indexable routes.",
          filePath: ref.relPath,
        });
      }
    } catch {
      // ignore unreadable/binary files
    }
  }

  if (robotsPaths.length === 0) {
    issues.push({
      severity: "major",
      title: "No robots.txt or dynamic robots route found in repository",
      detail: "Add public/robots.txt or framework robots route (e.g. app/robots.ts) to manage Search & AI crawlers explicitly.",
    });
  }
  if (sitemapPaths.length === 0) {
    issues.push({
      severity: "major",
      title: "No sitemap.xml or sitemap generator found in repository",
      detail: "Add sitemap generation so Google, Bing, and Baidu discover canonical URLs reliably.",
    });
  }
  if (jsonLdFiles.length === 0) {
    issues.push({
      severity: "minor",
      title: "No Schema.org JSON-LD template detected",
      detail: "Add Organization / WebSite / Article JSON-LD structured data to clarify entity identity for Search & GEO.",
    });
  }
  if (llmsPaths.length === 0) {
    issues.push({
      severity: "minor",
      title: "No llms.txt found (optional agent readability improvement)",
      detail: "Consider publishing public/llms.txt summarizing core docs and product pages for AI agents.",
    });
  }

  return {
    rootPath,
    checkedAt,
    totalFilesScanned: allFiles.length,
    hasRobotsFile: robotsPaths.length > 0,
    robotsPaths,
    hasSitemapFile: sitemapPaths.length > 0,
    sitemapPaths,
    hasLlmsTxt: llmsPaths.length > 0,
    llmsPaths,
    hasIndexNowKeyFile: indexNowFiles.length > 0,
    jsonLdFiles,
    metaFiles,
    issues,
  };
}
