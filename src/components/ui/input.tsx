import { type InputHTMLAttributes, useId } from "react";

import { cn } from "~/lib/cn";

import { controlClassName } from "./field-styles";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: React.RefCallback<HTMLInputElement> | React.RefObject<HTMLInputElement>;
}

export const Input = ({ className, ref, ...props }: InputProps) => {
  const id = useId();
  return (
    <input
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      className={cn(controlClassName, "h-9", className)}
      id={id}
      ref={ref}
      role="presentation"
      spellCheck="false"
      type="text"
      {...props}
    />
  );
};

Input.displayName = "Input";
