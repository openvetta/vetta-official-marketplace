import { definePlugin, useTranslation } from "@vetta-org/plugin-sdk";
import { logger } from "@vetta-org/plugin-sdk/logger";
import { SideChatPanel } from "./features/side-chat/components/side-chat-panel";
import { SideChatStore } from "./features/side-chat/services/side-chat-store";
import { SolarIcon } from "./shared/components/solar-icon";
import type { SideChatDeps } from "./shared/state/side-chat-deps";
import type { TextStorage } from "./features/side-chat/services/side-chat-store";
// Tailwind pipeline only — business CSS here would leak into the host page.
import "./style.css";

const TAB_ID = "chat";
const log = logger.child("side-chat");

const DECLARED = [
	"ui.slot.activity-tab",
	"ui.slot.header-action",
	"agent.session.read",
	"agent.session.write",
	"ai.complete",
	"storage.read",
	"storage.write",
	"shell.openExternal",
] as const;

/** Keeps history for this run only, used when storage was not granted. */
function memoryStorage(): TextStorage {
	const files = new Map<string, string>();
	return {
		readFile: async (path) => files.get(path) ?? null,
		writeFile: async (path, data) => {
			files.set(path, data);
		},
	};
}

export default definePlugin({
	activate(ctx) {
		const t = (key: string, params?: Record<string, string | number>) => ctx.i18n.t(key, params);

		// A declared but ungranted permission must not take the whole plugin down: say what is
		// missing once and keep everything that still works.
		const missing = DECLARED.filter((permission) => !ctx.permissions.has(permission));
		if (missing.length) {
			log.warn("Permissions not granted", { missing });
			ctx.ui.notify({ variant: "warning", durationMs: 0, message: t("permissions.missing", { list: missing.join(", ") }) });
		}
		const canStore = ctx.permissions.has("storage.read") && ctx.permissions.has("storage.write");

		const store = new SideChatStore({
			stream: (request, options) => ctx.ai.stream(request, options),
			getMainMessages: () => ctx.conversation.getMessages?.() ?? [],
			storage: canStore ? ctx.storage : memoryStorage(),
			notify: (options) => ctx.ui.notify(options),
			insertText: (text) => ctx.conversation.insertText(text),
			t,
		});

		const deps: SideChatDeps = {
			store,
			openExternal: (url) => {
				void ctx.ui.openExternal(url).catch((error: unknown) => ctx.ui.notify({ message: t("error.openLink"), error }));
			},
			copy: async (text) => {
				try {
					await navigator.clipboard.writeText(text);
					return true;
				} catch (error) {
					ctx.ui.notify({ message: t("error.copy"), error });
					return false;
				}
			},
		};

		const disposables = [
			ctx.ui.registerActivityTab({
				id: TAB_ID,
				label: "%tab.label%",
				icon: <SolarIcon name="chat" />,
				component: () => <SideChatPanel deps={deps} />,
				scope_use: ["conversation", "project"],
				defaultWidth: 380,
			}),
			ctx.ui.registerHeaderAction({
				id: "open",
				order: 200,
				useAction: () => {
					const { t: translate } = useTranslation();
					return {
						title: translate("header.open"),
						icon: <SolarIcon name="chat" />,
						onClick: () => ctx.ui.openActivityTab(TAB_ID),
					};
				},
			}),
		];

		void store.load().catch((error: unknown) => {
			log.warn("Could not load side chat data", { error });
			ctx.ui.notify({ message: t("error.load"), error });
		});

		return () => {
			store.dispose();
			for (const disposable of disposables) disposable.dispose();
		};
	},
});
