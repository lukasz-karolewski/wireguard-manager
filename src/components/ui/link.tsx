"use client";

import { clsx } from "clsx";
import Link, { type LinkProps } from "next/link";
import { usePathname } from "next/navigation";
import type { PropsWithChildren } from "react";

type ActiveLinkProps = LinkProps & {
  activeClassName?: string;
  /** Extra path prefixes that also mark this link active (e.g. detail pages under another route). */
  activePrefixes?: string[];
  className?: string;
};

const ActiveLink = ({
  activeClassName = "text-ink",
  activePrefixes = [],
  children,
  className,
  ...props
}: PropsWithChildren<ActiveLinkProps>) => {
  const pathname = usePathname();
  const href = typeof props.href === "string" ? props.href : (props.href.pathname ?? "");
  const isActive =
    href !== "" &&
    (pathname === href ||
      (href !== "/" && pathname.startsWith(`${href}/`)) ||
      activePrefixes.some((prefix) => pathname.startsWith(prefix)));

  return (
    <Link
      aria-current={isActive && activeClassName ? "page" : undefined}
      className={clsx(className, { [activeClassName]: isActive })}
      data-active={isActive || undefined}
      {...props}
    >
      {children}
    </Link>
  );
};

export default ActiveLink;
