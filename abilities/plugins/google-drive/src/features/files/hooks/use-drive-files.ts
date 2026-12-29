import { useCallback, useEffect, useRef, useState } from "react";
import type { DriveCenter } from "../../../domain/drive-center";
import type { DriveFile } from "../../../domain/drive-client";

/** The files Vetta can see, loaded again whenever that set may have changed. */
export function useDriveFiles(center: DriveCenter, revision: number, query: string) {
  const [files, setFiles] = useState<DriveFile[]>();
  const [nextPage, setNextPage] = useState<string>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (pageToken?: string) => {
    const run = ++latest.current;
    setLoading(true);
    setError(undefined);
    try {
      const page = await center.client.list({ query, pageToken });
      if (run !== latest.current) return;
      setFiles((current) => (pageToken ? [...(current ?? []), ...page.files] : page.files));
      setNextPage(page.nextPageToken);
    } catch (reason) {
      if (run === latest.current) setError(center.explain(reason));
    } finally {
      if (run === latest.current) setLoading(false);
    }
  }, [center, query]);

  useEffect(() => { void load(); }, [load, revision]);
  return { files, error, loading, refresh: () => void load(), loadMore: nextPage ? () => void load(nextPage) : undefined };
}
