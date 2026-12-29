import { useSyncExternalStore } from "react";
import type { MailCenter, MailCenterState } from "../domain/mail-center";

export function useMailCenter(center: MailCenter): MailCenterState {
  return useSyncExternalStore(center.subscribe, center.getState);
}
