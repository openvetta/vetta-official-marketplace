/** 工具写完演示文稿后通知视图刷新；与视图侧的事件名保持单一来源。 */
export const PPT_TOOLBOX_REFRESH_EVENT = "ppt-toolbox:refresh";

export function announcePptToolboxRefresh(): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(PPT_TOOLBOX_REFRESH_EVENT));
}
