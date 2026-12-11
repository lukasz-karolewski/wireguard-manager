"use client";

import type { FC } from "react";
import { toast } from "react-hot-toast";

import { Button } from "../ui/button";

interface Props {
  command: string;
  /** Accessible name of the copy button, e.g. "Copy install command". */
  copyLabel: string;
}

/** A one-line shell command in a scrollable code box, with a button that copies it. */
export const CopyableCommand: FC<Props> = ({ command, copyLabel }) => (
  <div className="flex items-center gap-2">
    <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-caption">
      {command}
    </code>
    <Button
      aria-label={copyLabel}
      onClick={() => {
        void navigator.clipboard.writeText(command);
        toast.success("Copied to clipboard");
      }}
      size="sm"
      variant="ghost"
    >
      Copy
    </Button>
  </div>
);
