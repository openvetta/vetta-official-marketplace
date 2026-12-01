import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

/**
 * GitHub-flavoured Markdown as GitHub shows it: tables, task lists, `<details>`, images.
 * Raw HTML is parsed and then sanitized with GitHub's own allow-list, so PR templates render
 * but scripts, styles and event handlers never reach the page. Links open in the browser.
 */
export default function MarkdownRenderer({ source, onOpenLink, className }: { source: string; onOpenLink: (url: string) => void; className?: string }): ReactElement {
    const components: Components = {
        a: ({ href, children }) => (
            <a
                href={href}
                className="text-primary underline-offset-2 hover:underline"
                onClick={(event) => {
                    event.preventDefault();
                    if (href && /^https?:/i.test(href)) onOpenLink(href);
                }}
            >
                {children}
            </a>
        ),
        h1: ({ children }) => <h1 className="mt-4 mb-2 border-b border-border/60 pb-1 text-base font-semibold first:mt-0">{children}</h1>,
        h2: ({ children }) => <h2 className="mt-4 mb-2 border-b border-border/60 pb-1 text-[15px] font-semibold first:mt-0">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>,
        h4: ({ children }) => <h4 className="mt-3 mb-1 text-[13px] font-semibold first:mt-0">{children}</h4>,
        p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
        ul: ({ children, className: listClass }) => (
            <ul className={cn("my-2 pl-5", listClass?.includes("contains-task-list") ? "list-none pl-1" : "list-disc")}>{children}</ul>
        ),
        ol: ({ children }) => <ol className="my-2 list-decimal pl-5">{children}</ol>,
        li: ({ children }) => <li className="my-0.5 [&>input]:mr-1.5 [&>input]:align-middle">{children}</li>,
        blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>,
        hr: () => <hr className="my-4 border-border/60" />,
        pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-lg bg-muted px-3 py-2 text-[12px] leading-relaxed">{children}</pre>,
        code: ({ children, className: codeClass }) => (
            <code className={cn("font-mono text-[0.92em]", !codeClass && "rounded bg-muted px-1 py-0.5")}>{children}</code>
        ),
        table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">{children}</table>
            </div>
        ),
        th: ({ children }) => <th className="border border-border/60 bg-muted/60 px-2 py-1 text-left font-semibold">{children}</th>,
        td: ({ children }) => <td className="border border-border/60 px-2 py-1 align-top">{children}</td>,
        img: ({ src, alt }) => (typeof src === "string" ? <img src={src} alt={alt ?? ""} loading="lazy" className="my-2 inline-block max-h-[480px] max-w-full rounded-lg" /> : null),
        details: ({ children }) => <details className="my-2 rounded-lg bg-muted/50 px-3 py-2 [&>summary]:cursor-pointer [&>summary]:font-medium">{children}</details>,
    };
    return (
        <div className={cn("min-w-0 text-[13px] leading-relaxed break-words text-foreground", className)}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitize]} components={components}>
                {source}
            </ReactMarkdown>
        </div>
    );
}
