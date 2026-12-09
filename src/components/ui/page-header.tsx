import Link from "next/link";
import type React from "react";

interface PageHeaderProps {
  children?: React.ReactNode;
  description?: React.ReactNode;
  parent?: string | string[];
  parentHref?: string;
  title: string;
}

/** Breadcrumb (caption), title (heading), one line of context, and actions on the right. */
const PageHeader: React.FC<PageHeaderProps> = ({ children, description, parent, parentHref, title }) => {
  const crumbs = parent ? (Array.isArray(parent) ? parent : [parent]) : [];

  return (
    <div className="mb-8 flex flex-wrap items-end gap-4">
      <div className="min-w-0 grow">
        {crumbs.length > 0 && parentHref && (
          <nav aria-label="Breadcrumb" className="mb-1 text-caption text-ink-muted">
            <Link className="transition-colors hover:text-ink" href={parentHref}>
              {crumbs.join(" / ")}
            </Link>
            <span aria-hidden="true" className="mx-1.5">
              /
            </span>
          </nav>
        )}
        <h1 className="truncate">{title}</h1>
        {description && <p className="mt-1 text-body text-ink-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
};

export default PageHeader;
