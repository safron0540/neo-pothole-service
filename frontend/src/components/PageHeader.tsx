import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: string | null;
  children?: ReactNode;
}

export function PageHeader({ title, subtitle, children }: PageHeaderProps) {
  return (
    <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-neutral-200 pt-4 pb-3">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}
