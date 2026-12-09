import { type TextareaHTMLAttributes, useId } from "react";

import { cn } from "~/lib/cn";

import { controlClassName } from "./field-styles";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref: React.RefCallback<HTMLTextAreaElement> | React.RefObject<HTMLTextAreaElement>;
}

/** Monospace by default: textareas in this app hold config snippets and scripts. */
export const Textarea = ({ className, ref, ...props }: TextareaProps) => {
  const id = useId();
  return (
    <textarea
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      className={cn(controlClassName, "min-h-16 py-2 font-mono text-caption leading-[18px]", className)}
      id={id}
      ref={ref}
      role="presentation"
      rows={2}
      spellCheck="false"
      {...props}
    />
  );
};

Textarea.displayName = "Textarea";
