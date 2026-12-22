import type { FC } from "react";

interface TimestampProps {
  className?: string;
  /** Shown when there is no date, e.g. "Never". */
  fallback?: string;
  value: Date | null;
}

/** A date in the viewer's locale, machine-readable via `<time datetime>`. */
export const Timestamp: FC<TimestampProps> = ({ className, fallback = "—", value }) => {
  if (!value) return <span className={className}>{fallback}</span>;
  return (
    // Server and browser locales/time zones can differ; the browser's rendering wins.
    <time className={className} dateTime={value.toISOString()} suppressHydrationWarning={true}>
      {value.toLocaleString()}
    </time>
  );
};

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "always", style: "short" });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function formatRelative(value: Date): string {
  const age = Date.now() - value.getTime();
  if (age < MINUTE) return "just now";
  if (age < HOUR) return RELATIVE.format(-Math.floor(age / MINUTE), "minute");
  if (age < DAY) return RELATIVE.format(-Math.floor(age / HOUR), "hour");
  if (age < 30 * DAY) return RELATIVE.format(-Math.floor(age / DAY), "day");
  return value.toLocaleDateString();
}

/** How long ago a date was, with the exact time on hover. */
export const RelativeTime: FC<TimestampProps> = ({ className, fallback = "—", value }) => {
  if (!value) return <span className={className}>{fallback}</span>;
  return (
    <time
      className={className}
      dateTime={value.toISOString()}
      suppressHydrationWarning={true}
      title={value.toLocaleString()}
    >
      {formatRelative(value)}
    </time>
  );
};
