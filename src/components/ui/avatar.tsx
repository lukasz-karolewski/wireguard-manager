import Image from "next/image";
import type { FC } from "react";

import { cn } from "~/lib/cn";

interface AvatarProps {
  className?: string;
  email?: null | string;
  image?: null | string;
  name?: null | string;
  size?: number;
}

function initials(name?: null | string, email?: null | string) {
  const source = name?.trim() || email?.split("@")[0] || "?";
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts.at(-1)?.[0] ?? ""}` : source.slice(0, 2);
  return letters.toUpperCase();
}

/** A round avatar: the user's photo, or initials in accent on accent-soft. No gradients. */
export const Avatar: FC<AvatarProps> = ({ className, email, image, name, size = 40 }) => {
  if (image) {
    return (
      <Image
        alt={name ?? email ?? "User"}
        className={cn("shrink-0 rounded-full object-cover", className)}
        height={size}
        src={image}
        style={{ height: size, width: size }}
        width={size}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent",
        size <= 32 ? "text-caption" : "text-label",
        className,
      )}
      style={{ height: size, width: size }}
    >
      {initials(name, email)}
    </span>
  );
};
