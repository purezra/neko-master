import { NAV_LEAVES, isNavLeafId, type NavLeafId } from "@/lib/nav-catalog";

export const NAV_HISTORY_KEY = "flowlens.nav-history";
export const NAV_HISTORY_MAX = 8;

export function pushNavHistory(prev: readonly string[], id: string, max = NAV_HISTORY_MAX): string[] {
  return [id, ...prev.filter((item) => item !== id)].slice(0, max);
}

export function filterNavLeaves(query: string): NavLeafId[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return NAV_LEAVES.filter((leaf) => {
    if (leaf.id.toLowerCase().includes(q)) return true;
    return leaf.keywords.some((keyword) => keyword.toLowerCase().includes(q));
  }).map((leaf) => leaf.id);
}

export function readNavHistory(): NavLeafId[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(NAV_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is NavLeafId => typeof id === "string" && isNavLeafId(id)).slice(0, NAV_HISTORY_MAX);
  } catch {
    return [];
  }
}

export function rememberNavLeaf(id: string): NavLeafId[] {
  if (!isNavLeafId(id)) return readNavHistory();
  const next = pushNavHistory(readNavHistory(), id).filter((item): item is NavLeafId => isNavLeafId(item));
  try {
    window.localStorage.setItem(NAV_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Private mode can reject storage. The click still navigates.
  }
  return next;
}
