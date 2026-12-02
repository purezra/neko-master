export type BackendSelection = "all" | number[] | null;

export function parseBackendSelection(value: string | null): BackendSelection {
  if (value === "all") return value;
  const ids = value?.split(",").map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
  return ids?.length ? [...new Set(ids)] : null;
}

export function resolveSelectedBackends<T extends { id: number; listening: boolean; is_active: boolean }>(
  backends: T[], selection: BackendSelection,
): T[] {
  const listening = backends.filter(backend => backend.listening);
  if (selection === null || selection === "all") {
    if (listening.length) return listening;
  } else {
    const selected = backends.filter(backend => selection.includes(backend.id));
    if (selected.length) return selected;
  }
  const fallback = backends.find(backend => backend.is_active) ?? listening[0] ?? backends[0];
  return fallback ? [fallback] : [];
}
