import type { ReactElement, ReactNode } from "react";

/**
 * Arranges the panel. Docked and floating: one column, cards above the list. `wide` (standalone
 * mode): a centred page with the list on the left and the cards in a fixed column on the right;
 * a small window falls back to one column. The list keeps its place in the tree in both, so
 * switching layouts does not reset its search and filters.
 *
 * Plugin CSS sits in a layer below the host's utilities, so a plain class the host also generates
 * (`grid-cols-1`) would beat our `@3xl:` override: never set one property both ways.
 */
export function RepoPanelLayout({
    wide,
    header,
    notice,
    cards,
    list,
}: {
    wide: boolean;
    header: ReactNode;
    notice?: ReactNode;
    cards: ReactNode;
    list: ReactNode;
}): ReactElement {
    return (
        <div className="flex h-full min-h-0 flex-col">
            {wide ? null : header}
            {/* Size container: the breakpoint follows the panel, and 100cqh is its visible height. */}
            <div className={wide ? "min-h-0 flex-1 overflow-y-auto [container-type:size]" : "min-h-0 flex-1 overflow-y-auto px-2 pb-6"}>
                <div className={wide ? "mx-auto w-full max-w-6xl px-6 pt-6" : undefined}>
                    {wide ? header : null}
                    {notice}
                    <div className={wide ? "grid items-start gap-8 @max-3xl:grid-cols-[minmax(0,1fr)] @3xl:grid-cols-[minmax(0,1fr)_21rem]" : undefined}>
                        <div
                            className={
                                wide
                                    ? "flex flex-col gap-3 @3xl:sticky @3xl:top-6 @3xl:order-last @3xl:max-h-[calc(100cqh-1.5rem)] @3xl:overflow-y-auto @3xl:pb-6"
                                    : "flex flex-col gap-2"
                            }
                        >
                            {cards}
                        </div>
                        <div className={wide ? "min-w-0 pb-10" : undefined}>{list}</div>
                    </div>
                </div>
            </div>
        </div>
    );
}
