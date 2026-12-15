import { repairLabels } from '../../data/repairLabels';
import { RepairTypeSelect } from '../../components/RepairTypeSelect';
import type { RepairType } from '../../api/types';
import { Dropdown } from '../../components/Dropdown';
import { PageHeader } from '../../components/PageHeader';
import { useState } from 'react';
import * as XLSX from 'xlsx';
import { api, type StatusCode, type ReportGroupBy, type ReportQuery, type StreetGroupCode } from '../../api';
import { useReference } from '../../data/useReference';
import { STATUS_LABEL } from '../../data/reference';
import { formatDateTime, reportMonthRange } from '../../utils/format';
import { Pagination } from '../../components/Pagination';
import { IconSelect } from '../../components/IconSelect';
import { Icon } from '../../components/Icon';

const GROUPINGS: Record<ReportGroupBy, { label: string; column: string; missing: string }> = {
  district: { label: 'По районам', column: 'Район', missing: 'Без района' },
  contractor: { label: 'По подрядчикам', column: 'Подрядчик', missing: 'Без подрядчика' },
  street_group: { label: 'По категориям дорог', column: 'Категория дороги', missing: 'Категория не указана' },
};

const statuses: StatusCode[] = ['on_review', 'needs_clarification', 'accepted', 'in_progress', 'done', 'rejected'];
const views = ['Сводка', 'По статусам', 'Сроки ремонта'] as const;
type View = typeof views[number];
const fmt = (n: number) => n.toLocaleString('ru-RU');
const pct = (n: number, total: number) => total ? Math.round(n / total * 1000) / 10 : null;
const monthLabel = (month: string) => new Date(month + '-01T00:00:00Z')
  .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });

type SortMetric = 'count' | 'overdue' | 'time';

type ReportFilters = {
  repairType: RepairType;
  period: string;
  through: string;
  category: '' | StreetGroupCode;
  district: string;
  contractor: string;
  grouping: ReportGroupBy;
};

const DEFAULT_FILTERS: ReportFilters = {
  repairType: 'all', period: '', through: '', category: '', district: '', contractor: '', grouping: 'district',
};

type ReportResult = {
  appeals: number;
  filters: ReportFilters;
  generatedAt: string;
  rows: ReportRow[];
};

type ReportRow = {
  key: string | number;
  name: string;
  contractorNames: string;
  totalDefects: number;
  planned: number;
  withDue: number;
  totalHours: number;
  inTime: number;
  overdue: number;
  done: number;
  avgTime: number | null;
  minTime: number | null;
  maxTime: number | null;
  status: Record<StatusCode,number>;
  open: number;
};

export default function ReportsPage() {
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'month' | 'year' | 'range'>('month');
  const range = mode === 'range';
  const [sortBy, setSortBy] = useState<SortMetric>('count');
  const [descending, setDescending] = useState(true);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const { period, through, category, district, contractor, grouping } = filters;
  const invalidRange = !!through && !!period && through < period;
  const invalidYear = (mode === 'year' && !!period && !/^[1-9]\d{3}-01$/.test(period)) || [period, through].some(value => value && (value.length !== 7 || value > '9998-12'));
  const canGenerate = !!period && (!range || !!through) && !invalidRange && !invalidYear && !busy;
  const [report, setReport] = useState<ReportResult | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const { districts, contractors, streetGroups, error: referenceError } = useReference();

  const [error, setError] = useState('');

  const editFilters = (changes: Partial<ReportFilters>) => {
    setFilters((previous) => ({ ...previous, ...changes }));
    setError('');
  };

  const generate = async () => {
    if (!canGenerate) return;
    const appliedFilters = filters;
    const appliedGroup = GROUPINGS[grouping];
    setBusy(true);
    setError('');
    try {
      const params: ReportQuery = {
        detected_from: reportMonthRange(period).detected_from,
        detected_to: reportMonthRange(through || period).detected_to,
        group_by: grouping,
        repair_type: filters.repairType,
        district_id: district ? Number(district) : undefined,
        contractor_id: contractor ? Number(contractor) : undefined,
        street_group: category || undefined,
      };
      const [counts, times] = await Promise.all([api.getCountReport(params), api.getAvgTimeReport(params)]);
      const timesByGroup = new Map(times.rows.map((row) => [row.key.id ?? row.key.name, row]));
      const rows = counts.rows.map((row) => {
        const key = row.key.id ?? row.key.name;
        const timing = timesByGroup.get(key);
        if ((timing?.done ?? 0) !== row.done) throw new Error('Данные изменились во время расчёта. Сформируйте отчёт повторно.');
        return {
          key,
          contractorNames: row.contractor_names.join(', '),
          status: row.by_status,
          open: row.total - row.done - row.by_status.rejected,
          minTime: timing?.min_hours ?? null,
          maxTime: timing?.max_hours ?? null,
          name: row.key.name === 'Не указан' ? appliedGroup.missing : row.key.name,
          totalDefects: row.total,
          planned: row.planned,
          withDue: row.done_with_due,
          totalHours: timing?.total_hours ?? 0,
          inTime: row.done_on_time,
          overdue: row.overdue,
          done: row.done,
          avgTime: timing?.avg_hours ?? null,
        };
      });
      setReport({ appeals: counts.citizen_requests, filters: appliedFilters, generatedAt: counts.generated_at, rows });
      setPage(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сформировать отчёт.');
    } finally {
      setBusy(false);
    }
  };

  const applied = report?.filters;
  const showContractors = applied?.grouping !== 'contractor';
  const group = GROUPINGS[applied?.grouping ?? 'district'];
  const rows = report?.rows ?? [];
  const hasDraftChanges = applied && (
    period !== applied.period || through !== applied.through || category !== applied.category || district !== applied.district
    || contractor !== applied.contractor || grouping !== applied.grouping || filters.repairType !== applied.repairType
  );

  const totalDefects = rows.reduce((sum, row) => sum + row.totalDefects, 0);
  const done = rows.reduce((sum, row) => sum + row.done, 0);
  const inTime = rows.reduce((sum, row) => sum + row.inTime, 0);
  const timed = rows.filter((row) => row.avgTime != null);
  const measured = timed.reduce((sum, row) => sum + row.done, 0);
  const totalHours = timed.reduce((sum, r) => sum + r.totalHours, 0);
  const totals: ReportRow = {
    totalHours,
    planned: rows.reduce((sum, r) => sum + r.planned, 0),
    withDue: rows.reduce((sum, r) => sum + r.withDue, 0),
    key: 'total', name: 'Итого', contractorNames: '',
    open: rows.reduce((sum, r) => sum + r.open, 0),
    status: Object.fromEntries(statuses.map(code => [code,
      rows.reduce((sum, r) => sum + r.status[code], 0)])) as Record<StatusCode, number>,
    minTime: timed.reduce<number | null>((v,r) => r.minTime == null ? v : Math.min(v ?? r.minTime, r.minTime), null),
    maxTime: timed.reduce<number | null>((v,r) => r.maxTime == null ? v : Math.max(v ?? r.maxTime, r.maxTime), null),
    totalDefects,
    done,
    inTime,
    overdue: rows.reduce((sum, row) => sum + row.overdue, 0),
    avgTime: measured ? Math.round(totalHours / measured * 10) / 10 : null,

  };


  type Column = { id: string; title: string; value: (r: ReportRow) => number | null; percent?: boolean };
  const total: Column = { id:'total', title:'Всего', value:r => r.totalDefects };
  const finished: Column = { id:'done', title:'Выполнено', value:r => r.done };
  const onTime: Column = { id:'onTime', title:'В срок', value:r => r.inTime };
  const compliance: Column = { id:'share', title:'В срок, %', value:r => pct(r.inTime, r.withDue), percent:true };
  const avg: Column = { id:'avg', title:'Среднее, ч', value:r => r.avgTime };
  const columns: Record<View,Column[]> = {
    'Сводка': [total, { id:'planned', title:'Из них плановых', value:r => r.planned }, { id:'open', title:'Открыто', value:r => r.open }, finished,
      { id:'rejected', title:'Отклонено', value:r => r.status.rejected },
      { id:'overdue', title:'Просрочено сейчас', value:r => r.overdue }, compliance, avg],
    'По статусам': [total, ...statuses.map(code => ({
      id:code, title:STATUS_LABEL[code], value:(r: ReportRow) => r.status[code],
    }))],
    'Сроки ремонта': [finished, onTime, { id:'late', title:'С опозданием', value:r => r.withDue - r.inTime },
      { id:'unknown', title:'Без срока', value:r => r.done - r.withDue },
      compliance, { id:'min', title:'Минимум, ч', value:r => r.minTime }, avg,
      { id:'max', title:'Максимум, ч', value:r => r.maxTime }],
  };
  const sortedRows = [...rows].sort((a,b) => {
    const value = (row: ReportRow) => sortBy === 'time' ? row.avgTime : sortBy === 'overdue' ? row.overdue : row.totalDefects;
    const x = value(a), y = value(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return descending ? y - x : x - y;
  });
  const maxPage = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, maxPage);
  const currentRows = sortedRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const periodLabel = applied ? monthLabel(applied.period) +
    (applied.through && applied.through !== applied.period ? ' — ' + monthLabel(applied.through) : '') : '';
  const districtName = districts.find(d => String(d.id) === applied?.district)?.name;
  const contractorName = contractors.find(c => String(c.id) === applied?.contractor)?.name;
  const categoryName = applied?.category ? 'Категория ' + applied.category : '';
  const repairLabel = repairLabels[applied?.repairType ?? 'all'];
  const criteria = [periodLabel, repairLabel, districtName, contractorName, categoryName].filter(Boolean).join(' · ');
  const explanation = {
    'Сводка': 'Каждый назначенный участок учитывается один раз за цикл ремонта. Обращения о малых ямах учитываются отдельно.',
    'По статусам': 'Статусы обычных заявок и назначенных участков за период выявления. Объединённые дубликаты исключены.',
    'Сроки ремонта': 'Время от выявления до завершения. Доля в срок рассчитана только по завершённым работам с известным сроком.',
  };
  const handleExportExcel = () => {
    if (!applied || !report || !sortedRows.length) return;
    try {
      const workbook = XLSX.utils.book_new();
      for (const name of views) {
        const cols = showContractors
          ? [{ title: 'Подрядчики', value: (row: ReportRow) => row.contractorNames, percent: false }, ...columns[name]]
          : columns[name];
        const data = (row: ReportRow) => [row.name, ...cols.map(c => {
          const value = c.value(row);
          return c.percent && typeof value === 'number' ? value / 100 : value;
        })];
        const sheet = XLSX.utils.aoa_to_sheet([
          [name + ' · ' + group.label], ['Период выявления', periodLabel, 'Тип ремонта', repairLabel],
          ['Район', districtName || 'Все районы'], ['Подрядчик', contractorName || 'Все подрядчики'],
          ['Категория дороги', categoryName || 'Все категории'],
          ['Сформировано (Томск)', formatDateTime(report.generatedAt), ...(applied.repairType === 'all' ? ['Обращений граждан', report.appeals] : [])], [],
          [group.column, ...cols.map(c => c.title)],
          ...sortedRows.map(data), data(totals), [], [explanation[name]],
        ]);
        sheet['!cols'] = [{ wch: 36 }, ...cols.map((c,i) => ({ wch: Math.max(i === 0 ? 40 : 16, c.title.length + 5) }))];
        sheet['!autofilter'] = { ref: 'A8:' + XLSX.utils.encode_cell({r:7 + rows.length,c:cols.length}) };
        cols.forEach((c,i) => {
          if (!c.percent) return;
          for (let r = 8; r <= 8 + rows.length; r++) {
            const cell = sheet[XLSX.utils.encode_cell({r,c:i+1})];
            if (cell) cell.z = '0.0%';
          }
        });
        XLSX.utils.book_append_sheet(workbook, sheet, name);
      }
      const range = [applied.period, applied.through].filter(Boolean).join('_');
      XLSX.writeFile(workbook, 'Отчёт_' + range + '_' + applied.repairType + '_' + applied.grouping + '.xlsx');
    } catch { setError('Не удалось создать файл Excel. Повторите выгрузку.'); }
  };

  const resetAll = () => {
    setMode('month');
    setFilters(DEFAULT_FILTERS);
    setError('');
  };

  const allCategories = report ? 'Все категории' : 'Выберите категорию...';
  const allDistricts = report ? 'Все районы' : 'Выберите район...';
  const allContractors = report ? 'Все подрядчики' : 'Выберите подрядчика...';

  const fields = (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Отчёт за</span>
        <Dropdown ariaLabel="Тип периода" value={mode} className="h-11 rounded-xl border border-neutral-200 bg-white px-3 text-sm"
          onChange={value => {
            if (value === mode) return;
            setMode(value as typeof mode);
            const year = period.length === 7 ? period.slice(0,4) : String(new Date().getFullYear());
            editFilters(value === 'year' ? { period: year + '-01', through: year + '-12' } : { period: period.length === 7 ? period : '', through: '' });
          }}>
          <option value="month">Месяц</option>
          <option value="range">Период</option>
          <option value="year">Год</option>
        </Dropdown>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">{range ? 'Первый месяц' : mode === 'year' ? 'Год' : 'Месяц'}</span>
        {mode === 'year' ? (
          <input type="number" aria-label="Год" min="1000" max="9998" value={period.slice(0,4)}
            onChange={e => {
              const year = e.target.value;
              editFilters({ period: year.length === 4 ? year + '-01' : year, through: year.length === 4 ? year + '-12' : '' });
            }} className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm" />
        ) : <input type="month" aria-label="Отчётный период" max="9998-12" value={period}
          onChange={event => editFilters({ period: event.target.value })}
          className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm" />}
      </div>
      {range && <label className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Конец периода</span>
        <input type="month" aria-label="Последний месяц" value={through} min={period} max="9998-12"
          onChange={event => editFilters({ through:event.target.value })}
          className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-800"/>
      </label>}
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Тип ремонта</span>
        <RepairTypeSelect value={filters.repairType} onChange={repairType => editFilters({ repairType })} />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Категория улицы / группа</span>
        <IconSelect iconName="field-category" ariaLabel="Категория улицы" value={category} onChange={(value) => editFilters({ category: value as ReportFilters['category'] })} placeholder={allCategories}>
          {streetGroups.map((group) => <option key={group.code} value={group.code}>Категория {group.code}</option>)}
        </IconSelect>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Административный округ</span>
        <IconSelect iconName="field-district" ariaLabel="Административный округ" value={district} onChange={(value) => editFilters({ district: value })} placeholder={allDistricts}>
          {districts.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </IconSelect>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Подрядная организация</span>
        <IconSelect iconName="field-contractor" ariaLabel="Подрядная организация" value={contractor} onChange={(value) => editFilters({ contractor: value })} placeholder={allContractors}>
          {contractors.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </IconSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Группировка</span>
        <IconSelect iconName="sliders" ariaLabel="Группировка" value={grouping === 'district' ? '' : grouping}
          onChange={(value) => editFilters({ grouping: (value || 'district') as ReportGroupBy })}
          placeholder={GROUPINGS.district.label}>
          <option value="contractor">{GROUPINGS.contractor.label}</option>
          <option value="street_group">{GROUPINGS.street_group.label}</option>
        </IconSelect>
      </div>
    </div>
  );

  const sortByMetric = (metric: SortMetric) => {
    setDescending(sortBy !== metric || !descending);
    setSortBy(metric);
    setPage(1);
  };

  // Макет «Веб/Отчеты»: поля 16, зазор между блоками 16
  return (
    <div className="flex-1 min-w-0 flex flex-col h-full overflow-y-auto [&>*]:shrink-0 bg-neutral-100 text-neutral-800 antialiased page-inset pb-4 gap-4">
      <PageHeader title="Аналитические отчёты" subtitle="Статистика выполнения заявок ямочного ремонта и соблюдения нормативных сроков" />

      {(invalidYear || invalidRange) && <p role="alert" className="text-sm text-red-700">Проверьте даты начала и конца периода.</p>}
      {(error || referenceError) && <p role="alert" className="text-sm text-red-700">{error || referenceError}</p>}
      {!report ? (
        <>
          <div className="flex flex-col gap-4 rounded-xl bg-white p-4 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Icon name="sliders" className="h-[15px] w-[15px] text-neutral-800" />
                <span className="block-title">Параметры выборки</span>
              </div>
              <button type="button" onClick={resetAll} className="neo-button neo-button-secondary">
                <Icon name="reset-small" className="h-3.5 w-3.5" />
                <span>Сбросить значения</span>
              </button>
            </div>

            {fields}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs text-neutral-600">
                <Icon name="info" className="h-[15px] w-[15px]" />
                <span>Выберите период, чтобы сформировать отчёт</span>
              </div>
              <button
                type="button"
                onClick={generate}
                disabled={!canGenerate}
                className="neo-button neo-button-primary"
              >
                <Icon name="report-chart" className="h-[14px] w-[14px]" />
                <span>{busy ? 'Загрузка…' : 'Сформировать отчёт'}</span>
              </button>
            </div>
          </div>

          <div className="flex min-h-[460px] flex-1 flex-col items-center justify-center rounded-xl bg-white px-8 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            {/* Плитка и оранжевый значок с воронкой уже нарисованы в файлах SVG */}
            <div className="relative mb-4">
              <Icon name="empty-reports" />
              <Icon name="badge-filter" className="absolute -bottom-2 -right-2" />
            </div>
            <h2 className="text-lg font-bold text-neutral-800">Задайте параметры и сформируйте отчёт</h2>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-4 rounded-xl bg-white p-4 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <div className="min-w-[260px] flex-1">{fields}</div>
            <button
              type="button"
              onClick={resetAll}
              aria-label="Сбросить параметры"
              title="Сбросить параметры"
              className="neo-button neo-button-secondary neo-button-icon"
            >
              <Icon name="reset-small" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={generate}
              disabled={!canGenerate}
              className="neo-button neo-button-primary"
            >
              <Icon name="refresh" className="h-3 w-3" />
              <span>{busy ? 'Загрузка…' : 'Сформировать'}</span>
            </button>
            {hasDraftChanges && (
              <p role="status" className="w-full text-xs text-neutral-600">
                Параметры изменены. Нажмите «Сформировать», чтобы обновить отчёт.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Всего</div>
                <div className="text-[32px] font-bold leading-10 text-red-700">{fmt(totals.totalDefects)}
                  {applied?.repairType === 'all' && <span className="ml-2 text-xs font-normal text-neutral-600">из них плановых {totals.planned}</span>}
                </div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-700">
                <Icon name="kpi-total" className="h-[15px] w-[15px] [&_path]:fill-current" />
              </div>
            </div>

            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Устранено в срок</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[32px] font-bold leading-10 text-red-700">{fmt(totals.inTime)}</span>
                  <span className="text-xs text-neutral-600">
                    {totals.withDue ? `из ${fmt(totals.withDue)} (${fmt(pct(inTime, totals.withDue) ?? 0)}%)` : done ? 'срок не указан' : 'выполненных нет'}
                    {done > totals.withDue && totals.withDue > 0 && ` · без срока ${done - totals.withDue}`}
                  </span>
                </div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-700">
                <Icon name="kpi-on-time" className="h-[18px] w-[18px] [&_path]:fill-current" />
              </div>
            </div>

            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Ср. время устранения</div>
                <div className="text-[32px] font-bold leading-10 text-red-700">{totals.avgTime == null ? '—' : `${fmt(totals.avgTime)} ч`}</div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-700">
                <Icon name="kpi-time" className="h-[17px] w-[17px] [&_path]:fill-current" />
              </div>
            </div>
          </div>

          {applied?.repairType === 'all' && (
            <p className="text-xs text-neutral-600">
              Обращений граждан за период — {report.appeals}. Малые ямы для планового ремонта учтены в обращениях. В сводке каждый назначенный участок считается один раз за цикл ремонта.
            </p>
          )}
          {/* Таблица: серая шапка #F5F5F5, серая строка «ИТОГО» и серая нижняя полоса с пагинацией */}
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <div className="flex min-h-[69px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-red-700" />
                <h3 className="text-base font-bold text-neutral-800">Сводная ведомость {group.label.toLowerCase()}</h3>
              </div>
              <button type="button" onClick={handleExportExcel} disabled={!sortedRows.length} className="neo-button neo-button-secondary">
                <Icon name="export-excel" className="h-[15px] w-[15px]" />
                <span>Экспорт в Excel (.xlsx)</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-100 section-label">
                    <th className="px-4 py-3 text-center w-14">№</th>
                    <th scope="col" className="px-4 py-3">{group.column}</th>
                    {showContractors && <th scope="col" className="px-4 py-3">Подрядчики</th>}
                    <th className="px-4 py-3 text-right" aria-sort={sortBy === 'count' ? descending ? 'descending' : 'ascending' : 'none'}>
                      <button type="button" className="inline-flex items-center gap-1 [font:inherit] hover:text-red-700"
                        onClick={() => sortByMetric('count')} aria-label="Сортировать по количеству заявок">
                        Всего <span aria-hidden="true">{sortBy === 'count' ? descending ? '↓' : '↑' : '↕'}</span>
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">Выполнено</th>
                    <th scope="col" className="px-4 py-3 text-right">В срок</th>
                    <th scope="col" className="px-4 py-3 text-right" aria-sort={sortBy === 'overdue' ? descending ? 'descending' : 'ascending' : 'none'}>
                      <button type="button" className="inline-flex items-center gap-1 [font:inherit] hover:text-red-700"
                        onClick={() => sortByMetric('overdue')} aria-label="Сортировать по текущей просрочке">
                        Просрочено сейчас <span aria-hidden="true">{sortBy === 'overdue' ? descending ? '↓' : '↑' : '↕'}</span>
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right" aria-sort={sortBy === 'time' ? descending ? 'descending' : 'ascending' : 'none'}>
                      <button type="button" className="inline-flex items-center gap-1 [font:inherit] hover:text-red-700"
                        onClick={() => sortByMetric('time')} aria-label="Сортировать по среднему времени устранения">
                        Ср. время (ч) <span aria-hidden="true">{sortBy === 'time' ? descending ? '↓' : '↑' : '↕'}</span>
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentRows.length === 0 && (
                    <tr>
                      <td colSpan={showContractors ? 8 : 7} className="py-10 text-center text-neutral-600">
                        По выбранным параметрам данных нет
                      </td>
                    </tr>
                  )}
                  {currentRows.map((row, index) => (
                    <tr key={row.key} className="border-b border-neutral-200 transition-colors hover:bg-neutral-100/50">
                      <td className="px-4 py-5 text-center text-neutral-600">{(currentPage - 1) * PAGE_SIZE + index + 1}</td>
                      <td className="px-4 py-5 text-neutral-800">{row.name}</td>
                      {showContractors && <td className="min-w-44 max-w-xs whitespace-normal break-words px-4 py-5">{row.contractorNames}</td>}
                      <td className="px-4 py-5 text-right text-neutral-800">{fmt(row.totalDefects)}</td>
                      <td className="px-4 py-5 text-right text-neutral-800">{fmt(row.done)}</td>
                      <td className="px-4 py-5 text-right text-neutral-800">{fmt(row.inTime)}</td>
                      <td className={`px-4 py-5 text-right ${row.overdue ? 'font-bold text-red-700' : 'text-neutral-800'}`}>{fmt(row.overdue)}</td>
                      <td className="px-4 py-5 text-right text-neutral-800">{row.avgTime == null ? '—' : fmt(row.avgTime)}</td>
                    </tr>
                  ))}
                  {sortedRows.length > 0 && (
                    <tr className="border-t border-neutral-200 bg-neutral-100 text-sm font-bold">
                      <td className="px-4 py-3.5 text-center text-neutral-600">∑</td>
                      <td className="px-4 py-3.5 text-neutral-800">ИТОГО</td>
                      {showContractors && <td />}
                      <td className="px-4 py-3.5 text-right">{fmt(totals.totalDefects)}</td>
                      <td className="px-4 py-3.5 text-right">{fmt(totals.done)}</td>
                      <td className="px-4 py-3.5 text-right">{fmt(totals.inTime)}</td>
                      <td className={`px-4 py-3.5 text-right ${totals.overdue ? 'text-red-700' : ''}`}>{fmt(totals.overdue)}</td>
                      <td className="px-4 py-3.5 text-right">{totals.avgTime == null ? '—' : fmt(totals.avgTime)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              variant="footer"
              currentPage={currentPage}
              totalItems={sortedRows.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="записей"
              note={criteria + ' · На ' + formatDateTime(report.generatedAt)}
            />
          </div>
        </>
      )}
    </div>
  );
}
