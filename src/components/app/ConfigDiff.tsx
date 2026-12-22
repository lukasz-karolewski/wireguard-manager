"use client";

import { clsx } from "clsx";
import { diffLines } from "diff";
import { type FC, type ReactNode, useMemo, useState } from "react";

interface ConfigDiffProps {
  leftLabel?: ReactNode;
  newValue: string;
  oldValue: string;
  rightLabel?: ReactNode;
  /**
   * When false, unchanged lines are hidden and only additions/removals are shown.
   * Defaults to true to preserve existing behavior.
   */
  showUnchanged?: boolean;
}

export const ConfigDiff: FC<ConfigDiffProps> = ({
  leftLabel = "Current",
  newValue,
  oldValue,
  rightLabel = "Proposed",
  showUnchanged = false,
}) => {
  const parts = useMemo(() => diffLines(oldValue, newValue), [newValue, oldValue]);
  const hasChanges = useMemo(() => parts.some((p) => p.added || p.removed), [parts]);
  const keyedParts = useMemo(() => {
    const partOccurrences = new Map<string, number>();

    return parts.map((part) => {
      const symbol = part.added ? "+" : part.removed ? "-" : " ";
      const partIdentity = `${symbol}:${part.value}`;
      const partOccurrence = partOccurrences.get(partIdentity) ?? 0;
      partOccurrences.set(partIdentity, partOccurrence + 1);

      const lines = part.value.split("\n");
      if (lines.length > 0 && lines.at(-1) === "") {
        lines.pop();
      }

      const lineOccurrences = new Map<string, number>();
      const keyedLines = lines.map((line) => {
        const lineOccurrence = lineOccurrences.get(line) ?? 0;
        lineOccurrences.set(line, lineOccurrence + 1);

        return {
          key: `${partIdentity}:${partOccurrence}:${line}:${lineOccurrence}`,
          line,
        };
      });

      return {
        key: `${partIdentity}:${partOccurrence}`,
        lines: keyedLines,
        part,
        symbol,
      };
    });
  }, [parts]);
  // Local toggle: whether to include unchanged lines (default from prop)
  const [includeUnchanged, setIncludeUnchanged] = useState<boolean>(showUnchanged);

  const option = (active: boolean) =>
    clsx(
      "rounded-sm px-2 py-0.5 font-medium transition-colors duration-150",
      "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
      active ? "bg-surface-1 text-ink shadow-sm" : "text-ink-muted hover:text-ink",
    );

  return (
    <div className="overflow-hidden rounded-md border border-border bg-surface-1">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2 text-caption text-ink-muted">
        <div className="min-w-0">
          {leftLabel} → {rightLabel}
        </div>
        <div aria-label="Lines to show" className="inline-flex items-center gap-0.5" role="group">
          <button
            aria-pressed={!includeUnchanged}
            className={option(!includeUnchanged)}
            onClick={() => setIncludeUnchanged(false)}
            type="button"
          >
            Only changes
          </button>
          <button
            aria-pressed={includeUnchanged}
            className={option(includeUnchanged)}
            onClick={() => setIncludeUnchanged(true)}
            type="button"
          >
            All lines
          </button>
        </div>
      </div>
      <div className="py-1 font-mono text-caption leading-5">
        {!includeUnchanged && !hasChanges ? (
          <div className="px-3 py-1 font-sans text-label text-ink-muted">No changes</div>
        ) : (
          keyedParts.map(({ key, lines, part, symbol }) => {
            if (!includeUnchanged && !(part.added || part.removed)) {
              return null;
            }

            const cls = clsx("flex whitespace-pre-wrap px-3", {
              "bg-accent-soft text-accent": part.added,
              "bg-danger/10 text-danger": part.removed,
              "text-ink-muted": !part.added && !part.removed,
            });

            return lines.map(({ key: lineKey, line }) => (
              <div className={cls} key={`${key}:${lineKey}`}>
                <span aria-hidden="true" className="w-4 shrink-0 opacity-70 select-none">
                  {symbol === "-" ? "−" : symbol}
                </span>
                <span className="sr-only">{part.added ? "Added: " : part.removed ? "Removed: " : ""}</span>
                <span className="min-w-0">{line}</span>
              </div>
            ));
          })
        )}
      </div>
    </div>
  );
};
