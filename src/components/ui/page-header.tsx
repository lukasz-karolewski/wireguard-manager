import Link from "next/link";
import type React from "react";

interface PageHeaderProps {
  /** Shown right after the title, e.g. a status badge. */
  badge?: React.ReactNode;
  children?: React.ReactNode;
  description?: React.ReactNode;
  /** The pages above this one, outermost first. */
  parents?: { href: string; label: string }[];
  title: string;
}

/** The title with its parent pages in front of it, one line of context, and actions on the right. */
const PageHeader: React.FC<PageHeaderProps> = ({ badge, children, description, parents = [], title }) => (
  <div className="mb-8 flex flex-wrap items-center gap-4">
    <div className="min-w-0 grow">
      <div className="flex flex-wrap items-center gap-x-2">
        {parents.length > 0 ? (
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap gap-x-2 text-heading text-ink-muted">
              {parents.map(({ href, label }) => (
                <li className="flex gap-x-2" key={href}>
                  <Link
                    className="rounded-sm transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    href={href}
                  >
                    {label}
                  </Link>
                  <span aria-hidden="true">/</span>
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        <h1 className="min-w-0 truncate">{title}</h1>
        {badge}
      </div>
      {description ? <p className="mt-1 text-body text-ink-muted">{description}</p> : null}
    </div>
    {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
  </div>
);

export default PageHeader;
