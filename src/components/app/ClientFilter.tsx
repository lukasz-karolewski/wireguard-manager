"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { cn } from "~/lib/cn";

export function ClientFilter() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const showOnlyMine = searchParams.get("showOnlyMine") !== "false"; // default to true

  const updateFilter = useCallback(
    (newShowOnlyMine: boolean) => {
      const params = new URLSearchParams(searchParams.toString());

      if (newShowOnlyMine) {
        params.delete("showOnlyMine"); // default is true, so remove param
      } else {
        params.set("showOnlyMine", "false");
      }

      router.push(`/?${params.toString()}`);
    },
    [router, searchParams],
  );

  const option = (active: boolean) =>
    cn(
      "h-[30px] rounded-[7px] px-3 text-label font-medium transition-colors duration-150",
      "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
      active ? "bg-surface-1 text-ink shadow-sm" : "text-ink-muted hover:text-ink",
    );

  return (
    <div aria-label="Filter clients" className="inline-flex rounded-md bg-surface-2 p-[3px]" role="group">
      <button
        aria-pressed={showOnlyMine}
        className={option(showOnlyMine)}
        onClick={() => {
          updateFilter(true);
        }}
        type="button"
      >
        My clients
      </button>
      <button
        aria-pressed={!showOnlyMine}
        className={option(!showOnlyMine)}
        onClick={() => {
          updateFilter(false);
        }}
        type="button"
      >
        All clients
      </button>
    </div>
  );
}
