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
