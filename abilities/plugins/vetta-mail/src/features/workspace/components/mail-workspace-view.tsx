import { useTranslation, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { MailCenter } from "../../../domain/mail-center";
import { useMailCenter } from "../../../shared/use-mail-center";
import { AccountsPanel } from "../../accounts/components/accounts-panel";
import { ConnectAccountDialog } from "../../accounts/components/connect-account-dialog";
import { WelcomePanel } from "../../accounts/components/welcome-panel";
import { DraftsPanel } from "../../drafts/components/drafts-panel";
import { InboxPanel } from "../../inbox/components/inbox-panel";

const TABS = ["inbox", "drafts", "accounts"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICONS: Record<Tab, string> = { inbox: "icon-[solar--inbox-linear]", drafts: "icon-[solar--pen-new-square-linear]", accounts: "icon-[solar--user-circle-linear]" };

/** The plugin's one page. Tabs and "Add mailbox" sit in Vetta's title bar, so the page has no second bar of its own. */
export function MailWorkspaceView({ center, params = {} }: Partial<PluginWorkspaceViewProps> & { center: MailCenter }): ReactElement | null {
  const { t } = useTranslation();
  const { accounts, drafts = [] } = useMailCenter(center);
  const [connecting, setConnecting] = useState<string>();
  const tab: Tab = TABS.find((candidate) => candidate === params.tab) ?? "inbox";
  const waiting = drafts.filter((draft) => draft.status === "draft").length;
  const hasAccounts = accounts !== undefined && accounts.length > 0;

  useEffect(() => {
    center.setHeader(hasAccounts ? {
      hideTitle: true,
      left: (
        <div className="no-drag">
          <SegmentedControl<Tab>
            items={TABS.map((key) => ({ key, label: t(`tab.${key}`), icon: TAB_ICONS[key], ...(key === "drafts" ? { count: waiting } : {}) }))}
            value={tab}
            onChange={(next) => center.openWorkspace({ tab: next })}
          />
        </div>
      ),
      right: (
        <div className="no-drag">
          <Button variant="secondary" size="sm" onClick={() => setConnecting("")}>
            <span aria-hidden="true" className="icon-[solar--add-circle-linear] size-3.5" />
            {t("accounts.add")}
          </Button>
        </div>
      )
    } : null);
  }, [center, hasAccounts, tab, waiting, t]);
  useEffect(() => () => center.setHeader(null), [center]);

  if (!accounts) return null;
  if (!hasAccounts) return <WelcomePanel center={center} />;
  return (
    <>
      {tab === "inbox" ? <InboxPanel center={center} accounts={accounts} selected={params.message} onSelect={(message) => center.openWorkspace({ tab, message })} /> : null}
      {tab === "drafts" ? <DraftsPanel center={center} selected={params.draft} onSelect={(draft) => center.openWorkspace({ tab, draft })} /> : null}
      {tab === "accounts" ? <AccountsPanel center={center} onConnect={setConnecting} /> : null}
      <ConnectAccountDialog center={center} email={connecting} onClose={() => setConnecting(undefined)} />
    </>
  );
}
