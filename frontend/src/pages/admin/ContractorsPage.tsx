import { useState, useMemo, useEffect, type FormEvent } from 'react';
import { Pagination } from '../../components/Pagination';
import { api } from '../../api';
import type { ContractorIn, ContractorOut, ContractorRating, DispatcherRequestSummary, GeoMultiPolygon } from '../../api';
import { useReference } from '../../data/useReference';
import { useContractorDistricts } from '../../data/contractorDistricts';
import { useContractorContacts } from '../../data/useContractorContacts';
import { formatDateTime, formatHM, reportMonthRange, shortDistrict, TOMSK_TZ } from '../../utils/format';

import { Icon } from '../../components/Icon';
import { STATUS_COLOR } from '../../data/reference';
import { CloseIcon } from '../../components/UiIcons';
const PAGE_SIZE = 4;
type Task = DispatcherRequestSummary & { completed_at: string | null };

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Неизвестная ошибка');

// Зона вводится как GeoJSON MultiPolygon, координаты [долгота, широта]
function parseZone(raw: string): { zone: GeoMultiPolygon | null } | { error: string } {
  if (!raw.trim()) return { zone: null };
  try {
    const value = JSON.parse(raw) as Partial<GeoMultiPolygon>;
    if (value.type !== 'MultiPolygon' || !Array.isArray(value.coordinates)) {
      return { error: 'Зона должна быть GeoJSON-объектом типа MultiPolygon.' };
    }
    return { zone: value as GeoMultiPolygon };
  } catch {
    return { error: 'Зона: некорректный JSON.' };
  }
}

export default function ContractorsPage() {
  const { contractors, districts, isLoading: loadingReference, error: referenceError, reload } = useReference();

  const [period, setPeriod] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: TOMSK_TZ, year: 'numeric', month: '2-digit' }).format(new Date()));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [page, setPage] = useState(1);


  // Пока подрядчик не выбран, справа подсказка «Выберите подрядчика из списка слева» (как в макете)
  const selected: ContractorOut | null = contractors.find((c) => c.id === selectedId) ?? null;
  const { assignments } = useContractorDistricts();
  const contacts = useContractorContacts();

  const range = useMemo(() => /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(period) ? reportMonthRange(period) : null, [period]);
  const [ratings, setRatings] = useState<{ period: string; rows: ContractorRating[]; error?: string }>();
  const historyKey = `${selectedId}/${period}/${page}`;
  const [history, setHistory] = useState<{ key: string; tasks: Task[]; total: number; error?: string }>();
  useEffect(() => {
    if (!range) return;
    let active = true;
    api.getContractorRatings(range)
      .then((rows) => { if (active) setRatings({ period, rows }); })
      .catch((err) => { if (active) setRatings({ period, rows: [], error: errorText(err) }); });
    return () => { active = false; };
  }, [period, range]);

  useEffect(() => {
    if (!selectedId || !range) return;
    let active = true;
    async function load() {
      const result = await api.getRequests({ ...range, contractor_id: selectedId!, sort: 'detected_at',
        limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      if (!active) return;
      if (page > 1 && !result.items.length) {
        setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE)));
        return;
      }
      const tasks = await Promise.all(result.items.map(async (row) => ({
        ...row, completed_at: row.status.code === 'done' ? (await api.getRequestById(row.id)).completed_at : null,
      })));
      if (active) setHistory({ key: historyKey, tasks, total: result.total });
    }
    load().catch((err) => { if (active) setHistory({ key: historyKey, tasks: [], total: 0, error: errorText(err) }); });
    return () => { active = false; };
  }, [historyKey, selectedId, range, page]);

  const rating = ratings?.period === period ? ratings.rows.find((row) => row.contractor.id === selectedId) : undefined;
  const result = history?.key === historyKey ? history : undefined;
  const loadError = (ratings?.period === period && ratings.error) || result?.error;

  // ---- Форма подрядчика ----
  const [modal, setModal] = useState(false); // окно «Новый подрядчик»
  const [form, setForm] = useState({ name: '', phone: '', email: '', zone: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Подтягиваем справочник при открытии страницы, чтобы видеть изменения других администраторов
  useEffect(() => {
    void reload();
  }, [reload]);

  const openModal = () => {
    setFormError(null);
    setForm({ name: '', phone: '', email: '', zone: '' });
    setModal(true);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setFormError('Введите название организации.');
    const parsed = parseZone(form.zone);
    if ('error' in parsed) return setFormError(parsed.error);

    const body: ContractorIn = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      zone: parsed.zone,
    };
    setSaving(true);
    try {
      const created = await api.createContractor(body);
      setPage(1);
      setSelectedId(created.id);
      await reload();
      setModal(false);
    } catch (err) {
      setFormError(errorText(err)); // например 422: зона пересекается с чужой
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full h-10 px-3 bg-neutral-50 border border-neutral-200 rounded-xl outline-none';
  const districtName = (c: ContractorOut) =>
    assignments[c.id] != null ? shortDistrict(districts.find((d) => d.id === assignments[c.id])?.name) : null;

  // Макет «Веб/Управ_Общий» и «Веб/Управ_Открытое»: поля 16, заголовок 32 px, колонки 4/8 с зазором 24
  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-neutral-100 text-neutral-800 antialiased px-4 pb-4">
      <div className="border-b border-neutral-200 py-4 sm:py-6 flex flex-wrap items-center justify-between gap-4 sm:gap-6 shrink-0">
        <div>
          <h1 className="page-title">Управление подрядчиками</h1>
          <p className="page-subtitle">
            Рейтинг эффективности, соблюдение регламентных сроков
            <br />и история выполнения заявок
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={openModal}
            className="h-10 rounded-lg bg-white px-4 text-sm font-bold text-neutral-800 shadow-[0_1px_1px_rgba(0,0,0,0.05)] hover:bg-neutral-200 cursor-pointer transition-colors"
          >
            + Добавить подрядчика
          </button>
          <label className="flex h-[52px] items-center gap-[13px] rounded-lg bg-white px-4 py-2.5 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <Icon name="calendar" className="h-4 w-[15px] shrink-0 text-red-700" />
            <span className="flex flex-col">
              <span className="text-xs font-light text-neutral-600">Отчётный период</span>
              <input aria-label="Отчётный период" type="month" value={period}
                onChange={(e) => { setPeriod(e.target.value); setPage(1); }} />
            </span>
          </label>
        </div>
      </div>

      {referenceError && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          Не удалось загрузить подрядчиков: {referenceError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 items-start gap-x-6 gap-y-4 py-4">
        <section className="lg:col-span-4 flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <span className="section-label">Подрядные организации</span>
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-bold text-neutral-800">{contractors.length}</span>
          </div>

          <div className="flex flex-col gap-2">
            {contractors.map((c) => {
              const isSelected = selected?.id === c.id;
              const district = districtName(c);
              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setSelectedId(c.id);
                    setPage(1);
                  }}
                  className={`flex flex-col gap-3 rounded-xl border bg-white p-4 shadow-[0_1px_1px_rgba(0,0,0,0.05)] cursor-pointer transition-colors ${
                    isSelected ? 'border-red-700' : 'border-transparent hover:border-neutral-300'
                  } ${c.is_active ? '' : 'opacity-80'}`}
                >
                  <div>
                    <h3 className="block-title truncate">{c.name}</h3>
                    <div className="flex items-center gap-1 pt-0.5 text-xs text-neutral-600">
                      <Icon name="map-pin" className="h-[13px] w-[9px] shrink-0 text-red-700" />
                      <span className="truncate">{district ?? 'Район не назначен'}</span>
                    </div>
                  </div>

                  {!c.is_active && (
                    <div className="flex items-center justify-between rounded-lg bg-neutral-100 px-[10px] pb-[10px] pt-3">
                      <div className="flex items-center gap-2 text-xs text-neutral-600">
                        <Icon name="info" className="h-[15px] w-[15px] shrink-0" />
                        <span>Подрядчик неактивен</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {loadingReference && <p role="status">Загрузка подрядчиков…</p>}
            {!loadingReference && !referenceError && contractors.length === 0 && (
              <div className="rounded-xl bg-white p-6 text-center text-xs text-neutral-600 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">Подрядчиков пока нет</div>
            )}
          </div>
        </section>

        <main className="lg:col-span-8 min-w-0">
          {!selected ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl lg:min-h-[640px] bg-white px-8 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              {/* В файлах SVG уже есть и серый круг, и красный значок-галочка */}
              <div className="relative mb-6">
                <Icon name="empty-contractor" />
                <Icon name="badge-check" className="absolute -bottom-1 -right-1" />
              </div>
              <h2 className="mb-2 text-lg font-bold text-neutral-800">Выберите подрядчика из списка слева</h2>
              <p className="max-w-[512px] text-center text-base leading-[26px] text-neutral-600">
                Нажмите на организацию для просмотра детальных показателей KPI (число заявок, доля в срок, среднее время устранения) и журнала выполненных работ за
                выбранный период
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-4 rounded-xl bg-white px-6 pb-4 pt-6 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-2">
                  <div>
                    <h2 className="text-xl font-bold leading-tight text-neutral-800">{selected.name}</h2>
                  </div>
                  <div className="text-right text-base leading-6 text-neutral-800">
                    <div>Контакт подрядчика: {contacts[selected.id] ?? '—'}</div>
                    <div className="text-red-700">{selected.phone || '—'}</div>
                  </div>
                </div>

                {loadError && <p role="alert" className="text-red-700">{loadError}</p>}
                {!range && <p>Выберите отчётный месяц</p>}
                {range && !loadError && (!result || ratings?.period !== period) && <p role="status">Загрузка данных…</p>}
                <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-3">
                  <div className="flex h-44 flex-col justify-between rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start justify-between text-sm leading-[normal] text-neutral-600">
                      <span>ВСЕГО ЗАЯВОК ЗА<br />ПЕРИОД</span>
                      <Icon name="ctr-kpi-requests" className="h-4 w-[15px] text-red-700" />
                    </div>
                    <div className="text-[32px] font-bold leading-[38px] text-neutral-800">{result && !result.error ? result.total : '—'}</div>
                    <div className="flex items-center justify-between text-xs text-neutral-600">
                      <span>{rating?.done ?? '—'} закрыто</span>
                      <span className="text-red-700">{rating?.in_progress ?? '—'} в работе</span>
                    </div>
                  </div>

                  <div className="flex h-44 flex-col justify-between rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start justify-between text-sm leading-[normal] text-neutral-600">
                      <span>ДОЛЯ ВЫПОЛНЕННЫХ<br />В СРОК</span>
                      <Icon name="ctr-kpi-on-time" className="h-[18px] w-3 text-red-700" />
                    </div>
                    <div className="text-[32px] font-bold leading-[38px] text-neutral-800">{rating?.on_time_share == null ? '—' : (rating.on_time_share * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%'}</div>
                    <div className="flex items-center justify-between text-xs text-neutral-600">
                      <span>{rating?.done_on_time ?? '—'} вовремя</span>
                      <span className="text-red-700">{rating?.overdue_now ?? '—'} просрочено сейчас</span>
                    </div>
                  </div>

                  <div className="flex h-44 flex-col justify-between rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start justify-between text-sm leading-[normal] text-neutral-600">
                      <span>СРЕДНЕЕ ВРЕМЯ<br />РЕМОНТА</span>
                      <Icon name="ctr-kpi-time" className="h-[13px] w-4 text-red-700" />
                    </div>
                    <div className="text-2xl font-bold leading-normal text-neutral-800">{rating?.avg_hours == null ? '—' : rating.avg_hours.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' ч'}</div>
                    <div />
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-4 rounded-xl bg-white p-6 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-lg font-bold leading-6 text-neutral-800">
                    История заявок
                    <br />
                    подрядчика
                  </h3>
                  <span className="text-sm text-neutral-600">{period}</span>
                </div>

                <div className="overflow-x-auto">
                  <div className="flex min-w-[680px] flex-col gap-2">
                    <div className="grid grid-cols-10 rounded-lg bg-neutral-100 px-4 py-2 section-label">
                      <div className="col-span-3">ID и дата обнаружения</div>
                      <div className="col-span-3">Адрес дефекта</div>
                      <div className="col-span-2 text-right">Время устранения</div>
                      <div className="col-span-2 text-right">Статус заявки</div>
                    </div>

                    {result && !result.error && result.total === 0 && <p>За выбранный месяц заявок нет</p>}
                    {result?.tasks.map((task) => {
                      const overdue = task.is_overdue || Boolean(task.completed_at && task.planned_due_at && Date.parse(task.completed_at) > Date.parse(task.planned_due_at));
                      return (
                        <div
                          key={task.id}
                          className={`grid grid-cols-10 items-center rounded-xl px-4 py-[14px] shadow-[0_1px_1.5px_rgba(0,0,0,0.02)] ${
                            overdue ? 'bg-[rgba(255,218,214,0.2)]' : 'bg-neutral-100'
                          }`}
                        >
                          <div className="col-span-3">
                            <div className={`text-sm leading-5 ${overdue ? 'text-red-700' : 'text-neutral-800'}`}>{task.id}</div>
                            <div className="text-xs leading-4 text-neutral-600">{formatDateTime(task.detected_at)}</div>
                          </div>
                          <div className="col-span-3 flex items-center gap-1.5 pr-2 text-sm text-neutral-800">
                            <Icon name="map-pin" className="h-[13px] w-[9px] shrink-0 text-red-700" />
                            <span className="truncate">{task.address ?? '—'}</span>
                          </div>
                          <div className="col-span-2 flex flex-col items-end gap-0.5 pt-0.5">
                            <span className={`text-sm leading-5 ${overdue ? 'text-red-700' : 'text-neutral-800'}`}>{task.completed_at ? formatHM((Date.parse(task.completed_at) - Date.parse(task.detected_at)) / 60000) : '—'}</span>
                            <span className="text-xs font-bold text-red-700">{task.planned_due_at && `Срок: ${formatDateTime(task.planned_due_at)}`}</span>
                          </div>
                          <div className="col-span-2 flex justify-end">
                            <span
                              className="rounded-xl px-2 py-1 text-xs text-white"
                              style={{ backgroundColor: STATUS_COLOR[task.status.code] }}
                            >
                              {task.status.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {result && !result.error && <Pagination
                  currentPage={page}
                  totalItems={result.total}
                  pageSize={PAGE_SIZE}
                  onPageChange={setPage}
                  itemLabel="заявок за выбранный период"
                />}
              </div>
            </div>
          )}
        </main>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg shadow-2xl border border-neutral-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-neutral-900">
                Новый подрядчик
              </h3>
              <button onClick={() => setModal(false)} aria-label="Закрыть" className="p-1 rounded-full hover:bg-neutral-100 text-neutral-400 font-bold">
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={submit} className="space-y-3.5 text-xs" noValidate>
              <div>
                <label className="block text-neutral-600 mb-1 font-medium">Название *</label>
                <input type="text" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ООО «ДорСтрой»" className={inputClass} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-600 mb-1 font-medium">Телефон</label>
                  <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+7 (999) 000-00-00" className={inputClass} />
                </div>
                <div>
                  <label className="block text-neutral-600 mb-1 font-medium">Email</label>
                  <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="info@company.ru" className={inputClass} />
                </div>
              </div>
              <div>
                <label className="block text-neutral-600 mb-1 font-medium">
                  Зона (GeoJSON MultiPolygon, координаты [долгота, широта])
                </label>
                <textarea
                  rows={6}
                  value={form.zone}
                  onChange={(e) => setForm({ ...form, zone: e.target.value })}
                  placeholder='{"type":"MultiPolygon","coordinates":[[[[84.94,56.45],[84.97,56.45],[84.97,56.47],[84.94,56.47],[84.94,56.45]]]]}'
                  className="w-full p-3 font-mono text-xs bg-neutral-50 border border-neutral-200 rounded-xl outline-none"
                />
              </div>

              {formError && <div className="text-red-600 font-medium">{formError}</div>}

              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setModal(false)} className="flex-1 h-10 bg-neutral-100 hover:bg-neutral-200 rounded-xl font-bold cursor-pointer">
                  Отмена
                </button>
                <button type="submit" disabled={saving} className="flex-1 h-10 bg-red-700 hover:bg-red-800 text-white rounded-xl font-bold cursor-pointer disabled:opacity-60">
                  Сохранить
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
