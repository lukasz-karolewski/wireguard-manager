import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Teach tailwind-merge the design system's type scale, otherwise `text-heading`
// (a font size) and `text-ink` (a colour) would be treated as conflicting colours.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display", "heading", "subheading", "body", "label", "caption", "code"],
    },
  },
});

/**
 * Join class names and let later Tailwind utilities override earlier ones,
 * so callers can pass `className` to a primitive without fighting its defaults.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
