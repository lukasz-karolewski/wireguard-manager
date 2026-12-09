/** Shared chrome for text inputs, selects and textareas (FormField control). */
export const controlClassName = [
  "w-full rounded-md border border-border-strong bg-surface-1 px-3 text-label text-ink",
  "placeholder:text-ink-muted/70 transition-colors duration-150",
  "focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/20",
  "aria-invalid:border-danger aria-invalid:focus:ring-danger/20",
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-muted",
].join(" ");
