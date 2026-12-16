import { Icon } from './Icon';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  note?: string;
  variant?: 'plain' | 'footer';
}

export function Pagination({
  currentPage, totalItems, pageSize, onPageChange, itemLabel, note, variant = 'plain',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const shown = Math.min(currentPage * pageSize, totalItems);
  const first = Math.max(1, Math.min(currentPage - 1, totalPages - 2));
  const pages = Array.from({ length: Math.min(3, totalPages) }, (_, index) => first + index);
  const button = 'inline-flex h-9 min-w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-base font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 disabled:cursor-default disabled:opacity-60';
  const arrow = button + ' enabled:hover:bg-neutral-100';

  return (
    <nav aria-label="Переключение страниц"
      className={'flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-white ' +
        (variant === 'footer' ? 'px-4 py-3' : '')}>
      <div className={note ? 'min-w-32 flex-1 text-sm text-neutral-600' : 'shrink-0 text-sm text-neutral-600'}>
        <span className="whitespace-nowrap" aria-live="polite" title={itemLabel}>
          {totalItems ? 'Показано ' + shown.toLocaleString('ru-RU') + ' из ' + totalItems.toLocaleString('ru-RU') : 'Нет записей'}
        </span>
        {note && <span className="block truncate text-xs text-neutral-500" title={note}>{note}</span>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button type="button" className={arrow} aria-label="Предыдущая страница"
          disabled={currentPage <= 1} onClick={() => onPageChange(currentPage - 1)}>
          <Icon name="pagination-prev" className="size-9" />
        </button>
        {pages.map(page => (
          <button type="button" key={page} aria-current={page === currentPage ? 'page' : undefined}
            className={button + (page === currentPage ? ' bg-[#C42915] text-white' : ' text-[#131B2E] hover:bg-neutral-100')}
            onClick={() => { if (page !== currentPage) onPageChange(page); }}>
            {page}
          </button>
        ))}
        <button type="button" className={arrow} aria-label="Следующая страница"
          disabled={currentPage >= totalPages} onClick={() => onPageChange(currentPage + 1)}>
          <Icon name="pagination-next" className="size-9" />
        </button>
      </div>
    </nav>
  );
}
