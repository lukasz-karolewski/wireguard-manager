import type React from "react";
import { type InputHTMLAttributes, useId } from "react";

import { cn } from "~/lib/cn";

interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  ref: React.RefCallback<HTMLInputElement> | React.RefObject<HTMLInputElement>;
}

export const Checkbox = ({ className, ref, ...props }: CheckboxProps) => {
  const id = useId();
  return (
    <input
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      className={cn(
        "size-4 cursor-pointer rounded-[4px] accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        className,
      )}
      id={id}
      ref={ref}
      role="presentation"
      spellCheck="false"
      type="checkbox"
      {...props}
    />
  );
};

Checkbox.displayName = "Checkbox";
