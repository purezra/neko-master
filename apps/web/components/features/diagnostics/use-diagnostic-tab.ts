import { useSearchParams } from "next/navigation";

// Native history integrates with the App Router and preserves the dashboard's
// selected backends. The default connections panel keeps old URLs valid.
export function useDiagnosticTab(panels: readonly string[]) {
  const params = useSearchParams();
  const requested = params.get("panel");
  const tab = requested && panels.includes(requested) ? requested : "connections";
  function setTab(next: string) {
    if (next === tab) return;
    const url = new URL(window.location.href);
    if (next === "connections") url.searchParams.delete("panel");
    else url.searchParams.set("panel", next);
    window.history.pushState(null, "", url);
  }
  return [tab, setTab] as const;
}
