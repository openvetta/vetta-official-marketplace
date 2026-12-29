import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect, SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Input } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { MailAccount } from "../../../domain/account-store";
import { SOFT_INPUT_CLASS } from "../../../shared/input-style";

export interface InboxFilter {
  query: string;
  unread: boolean;
  /** An account id, or "all". */
  account: string;
}

interface InboxToolbarProps {
  accounts: readonly MailAccount[];
  filter: InboxFilter;
  onFilter: (changes: Partial<InboxFilter>) => void;
  loading: boolean;
  onRefresh: () => void;
}

export function InboxToolbar({ accounts, filter, onFilter, loading, onRefresh }: InboxToolbarProps): ReactElement {
  const { t } = useTranslation();
  const [text, setText] = useState(filter.query);
  return (
    <div className="flex flex-col gap-2.5 pb-4">
      <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); onFilter({ query: text.trim() }); }}>
        <span className="relative min-w-0 flex-1">
          <span aria-hidden="true" className="icon-[solar--magnifier-linear] pointer-events-none absolute left-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            className={SOFT_INPUT_CLASS}
            style={{ paddingLeft: "2rem" }}
            placeholder={t("inbox.search")}
            aria-label={t("inbox.search")}
            value={text}
            onChange={(event) => { setText(event.target.value); if (!event.target.value) onFilter({ query: "" }); }}
          />
        </span>
        <Button type="button" variant="ghost" size="icon" aria-label={t("inbox.refresh")} title={t("inbox.refresh")} disabled={loading} onClick={onRefresh}>
          <span aria-hidden="true" className={`icon-[solar--refresh-linear] size-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </form>
      <div className="flex items-center justify-between gap-2">
        <SegmentedControl<"all" | "unread">
          items={[{ key: "all", label: t("inbox.all") }, { key: "unread", label: t("inbox.unread") }]}
          value={filter.unread ? "unread" : "all"}
          onChange={(key) => onFilter({ unread: key === "unread" })}
        />
        {accounts.length > 1 ? (
          <MotionSelect
            aria-label={t("inbox.account")}
            triggerClassName="h-7 max-w-[10rem]"
            value={filter.account}
            onValueChange={(account) => onFilter({ account })}
            options={[{ value: "all", label: t("inbox.allAccounts") }, ...accounts.map(({ id, email }) => ({ value: id, label: email }))]}
          />
        ) : null}
      </div>
    </div>
  );
}
