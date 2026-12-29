import type { DiskUsage } from "../../../domain/docker-types";

export interface StorageBreakdown {
  images: number;
  volumes: number;
  containers: number;
  buildCache: number;
  total: number;
}

/** Bytes each kind of Docker data occupies, using the deduplicated totals from `docker system df`. */
export function storageBreakdown(disk: DiskUsage): StorageBreakdown {
  const images = Math.max(disk.totals.images.sizeBytes, 0);
  const volumes = Math.max(disk.totals.volumes.sizeBytes, 0);
  const containers = Math.max(disk.totals.containers.sizeBytes, 0);
  const buildCache = Math.max(disk.totals.buildCache.sizeBytes, 0);
  return { images, volumes, containers, buildCache, total: images + volumes + containers + buildCache };
}
