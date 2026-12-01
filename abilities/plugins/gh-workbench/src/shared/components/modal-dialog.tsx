import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, cn } from "@vetta-org/ui";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Octicon, type OcticonName } from "./octicon";
import { PLUGIN_SCOPE_PROPS } from "../state/plugin-scope";

export type ModalSize = "sm" | "md" | "lg" | "xl";

const MAX_WIDTH: Record<ModalSize, string> = {
    sm: "min(28rem, calc(100vw - 2rem))",
    md: "min(36rem, calc(100vw - 2rem))",
    lg: "min(48rem, calc(100vw - 3rem))",
    xl: "min(64rem, calc(100vw - 4rem))",
};

/** The full-height column inside the dialog; it is the plugin's scoping root (see below). */
const SCOPE_ROOT_STYLE: CSSProperties = { display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: 0 };

/**
 * Shell for every dialog in the workbench: the host's own modal (focus trap, Escape, overlay),
 * with an icon header, a scrolling body and a separate footer.
 */
export function ModalDialog({
    title,
    description,
    icon,
    closeLabel,
    onClose,
    children,
    footer,
    size = "md",
    fixedHeight = false,
    bodyClassName,
    headerExtra,
}: {
    title: ReactNode;
    description?: ReactNode;
    icon?: OcticonName;
    closeLabel: string;
    onClose: () => void;
    children?: ReactNode;
    footer?: ReactNode;
    size?: ModalSize;
    /** Keep the same height while content changes (tabs, loading). */
    fixedHeight?: boolean;
    bodyClassName?: string;
    /** Extra content under the title row (badges, meta). */
    headerExtra?: ReactNode;
}): ReactElement {
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            {/*
              The host Dialog portals to <body>, outside the plugin's CSS scope, and its own size
              classes win the cascade. So the panel's box is set with inline styles, and the
              plugin scope starts one level inside: scoped rules match an element's descendants,
              not the scoping root itself.
            */}
            <DialogContent
                showCloseButton={false}
                aria-describedby={undefined}
                style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 0,
                    padding: 0,
                    overflow: "hidden",
                    width: "100%",
                    maxWidth: MAX_WIDTH[size],
                    ...(fixedHeight ? { height: "min(82vh, 760px)" } : { maxHeight: "min(85vh, 820px)" }),
                }}
            >
                <div {...PLUGIN_SCOPE_PROPS} style={SCOPE_ROOT_STYLE}>
                <header className="flex shrink-0 items-start gap-3 px-6 pt-5 pb-4">
                    {icon ? (
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                            <Octicon name={icon} className="size-[18px]" />
                        </span>
                    ) : null}
                    <div className="min-w-0 flex-1 pr-8">
                        <DialogTitle className="text-[15px] leading-snug font-semibold">{title}</DialogTitle>
                        {description ? <DialogDescription className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</DialogDescription> : null}
                        {headerExtra ? <div className="mt-2">{headerExtra}</div> : null}
                    </div>
                    <DialogClose asChild>
                        <Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label={closeLabel}>
                            <Octicon name="x" />
                        </Button>
                    </DialogClose>
                </header>
                {children ? <div className={cn("min-h-0 flex-1 overflow-y-auto px-6 pb-5", bodyClassName)}>{children}</div> : null}
                {footer ? <footer className="flex shrink-0 items-center justify-end gap-2 bg-muted/40 px-6 py-3">{footer}</footer> : null}
                </div>
            </DialogContent>
        </Dialog>
    );
}
