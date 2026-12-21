"use client";

import { useState, useEffect, useCallback, useRef } from "react";

import { GITHUB_REPO } from "@/lib/project-info";
const GITHUB_RELEASES_URL =
  `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=5`;
const GITHUB_API_URL =
  `https://api.github.com/repos/${GITHUB_REPO}`;
const CHECK_INTERVAL = 30 * 60 * 1000; // Check every 30 minutes
const FETCH_TIMEOUT = 10000; // 10 seconds

type CachedVersionPayload = {
  latestVersion: string | null;
  stars: number | null;
  noRelease: boolean;
  fetchedAt: number;
};

let versionCache: CachedVersionPayload | null = null;
let inFlightCheck: Promise<CachedVersionPayload> | null = null;

async function fetchVersionPayload(force = false): Promise<CachedVersionPayload> {
  if (!force && versionCache && Date.now() - versionCache.fetchedAt < CHECK_INTERVAL) {
    return versionCache;
  }
  if (!force && inFlightCheck) {
    return inFlightCheck;
  }

  const run = (async (): Promise<CachedVersionPayload> => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
    let latestVersion: string | null = versionCache?.latestVersion ?? null;
    let stars: number | null = versionCache?.stars ?? null;
    let noRelease = versionCache?.noRelease ?? false;

    try {
      const [relRes, repoRes] = await Promise.allSettled([
        fetch(GITHUB_RELEASES_URL, {
          cache: "no-store",
          signal: controller.signal,
        }),
        fetch(GITHUB_API_URL, {
          cache: "no-store",
          signal: controller.signal,
        }),
      ]);

      if (relRes.status === "fulfilled" && relRes.value.ok) {
        const releases = (await relRes.value.json()) as Array<{
          tag_name?: string;
          draft?: boolean;
          prerelease?: boolean;
        }>;
        const latest = Array.isArray(releases)
          ? releases.find((r) => !r.draft && !r.prerelease && typeof r.tag_name === "string") ??
            releases.find((r) => !r.draft && typeof r.tag_name === "string")
          : undefined;
        if (latest?.tag_name) {
          latestVersion = latest.tag_name.replace(/^v/, "");
          noRelease = false;
        } else {
          latestVersion = null;
          noRelease = true;
        }
      }

      if (repoRes.status === "fulfilled" && repoRes.value.ok) {
        const repo = await repoRes.value.json();
        if (typeof repo.stargazers_count === "number") {
          stars = repo.stargazers_count;
        }
      }
    } catch {
      // Silently fail — network errors, timeouts, CORS issues, etc.
    } finally {
      clearTimeout(timeoutId);
    }

    const payload: CachedVersionPayload = {
      latestVersion,
      stars,
      noRelease,
      fetchedAt: Date.now(),
    };
    versionCache = payload;
    return payload;
  })();

  inFlightCheck = run.finally(() => {
    if (inFlightCheck === run) {
      inFlightCheck = null;
    }
  });
  return inFlightCheck;
}

/**
 * Compare two semver version strings.
 * Returns > 0 if remote is newer, 0 if equal, < 0 if current is newer.
 */
function compareVersions(current: string, remote: string): number {
  const a = current.replace(/^v/, "").split(".").map(Number);
  const b = remote.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (b[i] || 0) - (a[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface VersionCheckResult {
  /** The latest version from GitHub, null if not yet checked or failed */
  latestVersion: string | null;
  /** Whether a newer version is available */
  hasUpdate: boolean;
  /** Whether the check is currently in progress */
  isChecking: boolean;
  /** GitHub stars count, null if not yet fetched or failed */
  stars: number | null;
  noRelease: boolean;
  /** Manually trigger a version check */
  checkNow: () => void;
}

export function useVersionCheck(currentVersion: string): VersionCheckResult {
  const [latestVersion, setLatestVersion] = useState<string | null>(
    () => versionCache?.latestVersion ?? null,
  );
  const [hasUpdate, setHasUpdate] = useState(() =>
    versionCache?.latestVersion
      ? compareVersions(currentVersion, versionCache.latestVersion) > 0
      : false,
  );
  const [isChecking, setIsChecking] = useState(false);
  const [stars, setStars] = useState<number | null>(() => versionCache?.stars ?? null);
  const [noRelease, setNoRelease] = useState(() => versionCache?.noRelease ?? false);
  const mountedRef = useRef(true);

  const runCheck = useCallback(
    async (force = false) => {
      setIsChecking(true);
      try {
        const payload = await fetchVersionPayload(force);
        if (!mountedRef.current) return;
        setLatestVersion(payload.latestVersion);
        setNoRelease(payload.noRelease);
        setHasUpdate(
          payload.latestVersion
            ? compareVersions(currentVersion, payload.latestVersion) > 0
            : false,
        );
        setStars(payload.stars);
      } finally {
        if (mountedRef.current) {
          setIsChecking(false);
        }
      }
    },
    [currentVersion],
  );

  const checkNow = useCallback(() => {
    void runCheck(true);
  }, [runCheck]);

  useEffect(() => {
    mountedRef.current = true;
    const initialTimer = setTimeout(() => {
      void runCheck(false);
    }, 3000);

    const interval = setInterval(() => {
      void runCheck(true);
    }, CHECK_INTERVAL);

    return () => {
      mountedRef.current = false;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [runCheck]);

  return { latestVersion, hasUpdate, isChecking, stars, noRelease, checkNow };
}
