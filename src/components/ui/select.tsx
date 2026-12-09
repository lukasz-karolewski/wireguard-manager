import { forwardRef, type SelectHTMLAttributes, useId } from "react";

import { cn } from "~/lib/cn";

import { controlClassName } from "./field-styles";

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ className, ...props }, ref) => {
  const id = useId();
  return (
    <select
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      className={cn(controlClassName, "h-9 pr-8", className)}
      id={id}
      ref={ref}
      role="presentation"
      spellCheck="false"
      {...props}
    />
  );
});

Select.displayName = "Select";
