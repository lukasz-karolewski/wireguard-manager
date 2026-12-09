import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

interface FormFieldProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode | ReactNode[];
  error?: string;
  help?: string;
  label: string;
}

/** Label above the control, then help text or an error message underneath. */
const FormField: FC<FormFieldProps> = ({ children, className, error, help, label, ...props }) => (
  <div className={cn("flex flex-col gap-1.5", className)} {...props}>
    {/* Wrapping the control in the label associates them without needing ids. */}
    <label className="flex flex-col gap-1.5">
      <span className="text-label font-medium text-ink">{label}</span>
      {children}
    </label>
    {error ? (
      <p className="text-caption text-danger">{error}</p>
    ) : (
      help && <p className="text-caption text-ink-muted">{help}</p>
    )}
  </div>
);

export default FormField;
