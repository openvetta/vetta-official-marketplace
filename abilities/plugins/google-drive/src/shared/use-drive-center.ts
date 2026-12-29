import { useSyncExternalStore } from "react";
import type { DriveCenter, DriveCenterState } from "../domain/drive-center";

export function useDriveCenter(center: DriveCenter): DriveCenterState {
  return useSyncExternalStore(center.subscribe, center.getState);
}
