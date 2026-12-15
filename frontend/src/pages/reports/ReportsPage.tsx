import { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import { Pagination } from '../../components/Pagination';
import { IconSelect } from '../../components/IconSelect';
import { Icon } from '../../components/Icon';

import { api, type DistrictReportRow } from '../../api';
import { useReference } from '../../data/useReference';
import { reportMonthRange } from '../../utils/format';

export default function ReportsPage() {
  const [reportType, setReportType] = useState<'count' | 'time'>('count');
  // Пустое значение = «не выбрано» (в готовом отчёте это «Все …»)
  const [period, setPeriod] = useState('');
  const [category, setCategory] = useState('');
  const [district, setDistrict] = useState('');
  const [contractor, setContractor] = useState('');
  const reference = useReference();
  const [rows, setRows] = useState<DistrictReportRow[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const serial = useRef(0);
  const isGenerated = rows !== null;
  function invalidate() {
    serial.current++;
    setRows(null);
    setError('');
    setLoading(false);
  }
  async function generate() {
    const id = ++serial.current;
    setLoading(true);
    setError('');
    setPage(1);
    try {
      const result = await api.getDistrictReport({
        ...reportMonthRange(period),
        district_id: district ? Number(district) : undefined,
        contractor_id: contractor ? Number(contractor) : undefined,
        street_group: reference.streetGroups.find((g) => g.code === category)?.code,
      });
      if (id === serial.current) setRows(result);
    } catch (e) {
      if (id === serial.current) {
        setRows(null);
        setError(e instanceof Error ? e.message : 'Ошибка загрузки отчёта');
      }
    } finally {
      if (id === serial.current) setLoading(false);
    }
  }

  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10; // как в макете: «Показано 10 из 10 записей»

  const filteredRows = useMemo(() => reportType === 'time'
    ? [...(rows ?? [])].sort((a, b) => (b.avg_hours ?? -1) - (a.avg_hours ?? -1))
    : rows ?? [], [rows, reportType]);
  const totalDefects = filteredRows.reduce((sum, r) => sum + r.total, 0);
  const done = filteredRows.reduce((sum, r) => sum + r.done, 0);
  const inTime = filteredRows.reduce((sum, r) => sum + r.done_on_time, 0);
  const overdue = filteredRows.reduce((sum, r) => sum + r.overdue, 0);
  const avgTime = done ? Math.round(filteredRows.reduce((sum, r) => sum + (r.avg_hours ?? 0) * r.done, 0) / done * 10) / 10 : null;
  const inTimePct = totalDefects ? Math.round(inTime / totalDefects * 1000) / 10 : 0;

  const maxPage = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, maxPage);
  const currentRows = filteredRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const fmt = (n: number) => n.toLocaleString('en-US');
  const fileName = `Отчёт_${period.replace(/\s+/g, '_')}.xlsx`;

  const handleExportExcel = () => {
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Отчётный месяц', period],
      ['Категория улицы', category || 'Все категории'],
      ['Подрядчик', reference.contractors.find((c) => String(c.id) === contractor)?.name ?? 'Все подрядчики'],
      ['Район', 'Выполнено', 'Всего заявок', 'В срок', 'Просрочено сейчас', 'Среднее время (ч)'],
      ...filteredRows.map((r) => [r.key.name, r.done, r.total, r.done_on_time, r.overdue, r.avg_hours]),
      ['ИТОГО', done, totalDefects, inTime, overdue, avgTime],
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Сводная ведомость');
    XLSX.writeFile(workbook, fileName);
  };

  const resetAll = () => {
    setPeriod('');
    setCategory('');
    setDistrict('');
    setContractor('');
    setPage(1);
    invalidate();
  };

  const allCategories = isGenerated ? 'Все категории' : 'Выберите категорию...';
  const allDistricts = isGenerated ? 'Все районы' : 'Выберите район...';
  const allContractors = isGenerated ? 'Все подрядчики' : 'Выберите подрядчика...';

  const fields = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-neutral-600">
            Отчётный период <span className="text-red-700">*</span>
          </span>
          {!isGenerated && <span className="text-xs text-neutral-600">Месяц и год</span>}
        </div>
        <input
        type="month"
        aria-label="Отчётный период"
        value={period}
        onChange={(event) => {
          setPeriod(event.target.value);
          setPage(1);
          invalidate();
         }}
  className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-800"
/>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Категория улицы / группа</span>
        <IconSelect iconName="field-category" ariaLabel="Категория улицы" value={category} onChange={(v) => { setCategory(v); invalidate(); setPage(1); }} placeholder={allCategories}>
          {reference.streetGroups.map(({ code }) => <option key={code} value={code}>Категория {code}</option>)}
        </IconSelect>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Административный округ</span>
        <IconSelect iconName="field-district" ariaLabel="Административный округ" value={district} onChange={(v) => { setDistrict(v); invalidate(); setPage(1); }} placeholder={allDistricts}>
          {reference.districts.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </IconSelect>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-bold text-neutral-600">Подрядная организация</span>
        <IconSelect iconName="field-contractor" ariaLabel="Подрядная организация" value={contractor} onChange={(v) => { setContractor(v); invalidate(); setPage(1); }} placeholder={allContractors}>
          {reference.contractors.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </IconSelect>
      </div>
    </div>
  );

  const tab = (id: 'count' | 'time', label: string, iconName: string) => {
    const active = reportType === id;
    return (
      <button
        type="button"
        onClick={() => { setReportType(id); setPage(1); }}
        className={`flex items-center gap-2 rounded-lg px-4 py-2 cursor-pointer transition-colors ${
          active ? 'bg-white shadow-[0_1px_1px_rgba(0,0,0,0.05)]' : 'hover:bg-white/60'
        }`}
      >
        {/* Горит только иконка активной вкладки, текст остаётся обычным */}
        <Icon name={iconName} className={`h-3.5 w-3.5 ${active ? 'text-red-700' : 'text-neutral-600'}`} />
        <span className={`text-sm ${active ? 'font-bold text-neutral-800' : 'font-normal text-neutral-600'}`}>{label}</span>
      </button>
    );
  };

  // Макет «Веб/Отчеты»: поля 16, зазор между блоками 16
  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-neutral-100 text-neutral-800 antialiased p-4 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="page-title">Аналитические отчёты</h1>
          <p className="page-subtitle">Статистика выполнения заявок ямочного ремонта и соблюдения нормативных сроков</p>
        </div>

        <div className="flex items-center rounded-xl bg-neutral-100 p-1.5 shadow-[0_1px_4px_rgba(0,0,0,0.15)]">
          {tab('count', 'Количество заявок', 'tab-chart')}
          {tab('time', 'Среднее время устранения', 'tab-timer')}
        </div>
      </div>

      {(error || reference.error) && <p role="alert" className="text-red-700">{error || reference.error}</p>}
      {loading && <p role="status">Загрузка отчёта…</p>}
      {!isGenerated ? (
        <>
          <div className="flex flex-col gap-4 rounded-xl bg-white p-4 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Icon name="sliders" className="h-[15px] w-[15px] text-neutral-800" />
                <span className="block-title">Параметры выборки</span>
              </div>
              <button type="button" onClick={resetAll} className="h-9 px-3 rounded-lg border border-neutral-300 bg-white flex items-center gap-1.5 text-sm font-bold text-neutral-700 hover:bg-neutral-100 transition-colors cursor-pointer">
                <Icon name="reset-small" className="h-3.5 w-3.5" />
                <span>Сбросить значения</span>
              </button>
            </div>

            {fields}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs text-neutral-600">
                <Icon name="info" className="h-[15px] w-[15px]" />
                <span>Обязательное условие для запуска расчета: выбор месяца</span>
              </div>
              <button
                type="button"
                onClick={generate}
                disabled={!period || loading}
                className={`flex h-11 items-center justify-center gap-2 rounded-xl px-6 text-sm font-bold text-white transition-colors ${
                  period ? 'bg-red-700 hover:bg-red-800 cursor-pointer' : 'bg-neutral-400 opacity-60 cursor-not-allowed'
                }`}
              >
                <Icon name="report-chart" className="h-[14px] w-[14px]" />
                <span>Сформировать отчёт</span>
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
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-600 hover:bg-neutral-200 cursor-pointer transition-colors"
            >
              <Icon name="reset-small" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={generate}
              className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-red-700 px-6 text-sm font-bold text-white hover:bg-red-800 cursor-pointer transition-colors"
            >
              <Icon name="refresh" className="h-3 w-3" />
              <span>Сформировать</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <div className="flex items-center gap-3 text-sm text-neutral-800">
              <Icon name="file" />
              <span>
                <span className="font-bold">Файл готов к скачиванию:</span> {fileName}
              </span>
            </div>
            <button type="button" onClick={handleExportExcel} className="flex h-9 items-center gap-1.5 rounded-lg bg-neutral-100 px-4 text-xs font-bold text-neutral-800 hover:bg-neutral-200 cursor-pointer transition-colors">
              <Icon name="download" className="h-3 w-3" />
              <span>Скачать файл</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Всего дефектов</div>
                <div className="text-[32px] font-bold leading-10 text-neutral-800">{fmt(totalDefects)}</div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
                <Icon name="kpi-total" className="h-[15px] w-[15px]" />
              </div>
            </div>

            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Устранено в срок</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[32px] font-bold leading-10 text-red-700">{fmt(inTime)}</span>
                  <span className="text-xs text-neutral-600">({inTimePct}%)</span>
                </div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-700">
                <Icon name="kpi-on-time" className="h-[18px] w-[18px]" />
              </div>
            </div>

            <div className="flex h-[88px] items-center justify-between rounded-xl bg-white px-5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <div>
                <div className="section-label">Ср. время устранения</div>
                <div className="text-[32px] font-bold leading-10 text-neutral-800">{avgTime === null ? '—' : `${avgTime} ч`}</div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
                <Icon name="kpi-time" className="h-[17px] w-[17px]" />
              </div>
            </div>
          </div>

          {/* Таблица: серая шапка #F5F5F5, серая строка «ИТОГО» и серая нижняя полоса с пагинацией */}
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <div className="flex min-h-[69px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-red-700" />
                <h3 className="text-base font-bold text-neutral-800">Сводная ведомость по районам</h3>
                <span className="ml-2 text-xs font-light text-neutral-600">{filteredRows.length} районов</span>
              </div>
              <button type="button" onClick={handleExportExcel} className="flex h-9 items-center gap-2 rounded-lg bg-neutral-100 px-4 text-xs font-bold text-neutral-800 hover:bg-neutral-200 cursor-pointer transition-colors">
                <Icon name="export-excel" className="h-[15px] w-[15px]" />
                <span>Экспорт в Excel (.xlsx)</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-100 section-label">
                    <th className="px-4 py-3 text-center w-14">№</th>
                    <th className="px-4 py-3">Район / Округ</th>
                    <th className="px-4 py-3">Выполнено</th>
                    <th className="px-4 py-3 text-right">Всего<br />дефектов</th>
                    <th className="px-4 py-3 text-right">Устранено в<br />срок</th>
                    <th className="px-4 py-3 text-right">Просрочено<br />сейчас</th>
                    <th className="px-4 py-3 text-right">Ср. время<br />(ч)</th>
                  </tr>
                </thead>
                <tbody>
                  {currentRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-neutral-600">
                        По выбранным параметрам данных нет
                      </td>
                    </tr>
                  )}
                  {currentRows.map((row, i) => (
                    <tr key={row.key.id ?? 'unknown'} className="border-b border-neutral-200 transition-colors hover:bg-neutral-100/50">
                      <td className="px-4 py-5 text-center text-neutral-600">{(currentPage - 1) * PAGE_SIZE + i + 1}</td>
                      <td className="px-4 py-5 text-neutral-800">{row.key.name}</td>
                      <td className="px-4 py-5 text-neutral-800">{row.done}</td>
                      <td className="px-4 py-5 text-right text-neutral-800">{row.total}</td>
                      <td className="px-4 py-5 text-right font-bold text-red-700">{row.done_on_time}</td>
                      <td className="px-4 py-5 text-right font-bold text-red-700">{row.overdue}</td>
                      <td className={`px-4 py-5 text-right text-neutral-800 ${reportType === 'time' ? 'font-bold' : ''}`}>{row.avg_hours ?? '—'}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-neutral-200 bg-neutral-100">
                    <td className="px-4 py-3.5 text-center text-sm font-bold text-neutral-600">∑</td>
                    <td className="px-4 py-3.5 text-sm font-bold text-neutral-800">ИТОГО</td>
                    <td className="px-4 py-3.5 text-xs text-neutral-600">{done}</td>
                    <td className="px-4 py-3.5 text-right text-sm font-extrabold text-neutral-800">{fmt(totalDefects)}</td>
                    <td className="px-4 py-3.5 text-right text-sm font-extrabold text-red-700">{fmt(inTime)}</td>
                    <td className="px-4 py-3.5 text-right text-sm font-extrabold text-red-700">{fmt(overdue)}</td>
                    <td className="px-4 py-3.5 text-right text-sm font-extrabold text-neutral-800">{avgTime ?? '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <Pagination
              variant="footer"
              currentPage={currentPage}
              totalItems={filteredRows.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="записей"
              note="По дате обнаружения заявки"
            />
          </div>
        </>
      )}
    </div>
  );
}
