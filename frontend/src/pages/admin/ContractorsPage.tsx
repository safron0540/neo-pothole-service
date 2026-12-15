import { RepairTypeSelect } from '../../components/RepairTypeSelect';
import type { RepairType } from '../../api/types';
import { PageHeader } from '../../components/PageHeader';
import { useState, useEffect, type FormEvent } from 'react';
import { Pagination } from '../../components/Pagination';
import { api, IS_DEMO } from '../../api';
import type { ContractorHistoryRow, ContractorIn, ContractorOut, ContractorRatingRow } from '../../api';
import { useReference } from '../../data/useReference';
import { Dropdown } from '../../components/Dropdown';
import { currentReportMonth, formatDateTime, reportMonthRange } from '../../utils/format';

import { Icon } from '../../components/Icon';
import { CloseIcon } from '../../components/UiIcons';
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Неизвестная ошибка');

export default function ContractorsPage() {
  const { districts, contractors, error: referenceError, reload } = useReference();

  const [repairType, setRepairType] = useState<RepairType>('all');
  const [period, setPeriod] = useState(currentReportMonth);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 4;

  // Пока подрядчик не выбран, справа подсказка «Выберите подрядчика из списка слева» (как в макете)
  const selected: ContractorOut | null = contractors.find((c) => c.id === selectedId) ?? null;
  const [ratings, setRatings] = useState<ContractorRatingRow[]>([]);
  const [history, setHistory] = useState<{ items: ContractorHistoryRow[]; total: number } | null>(null);
  const [ratingError, setRatingError] = useState('');
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    if (!period) return;
    let cancelled = false;
    const { detected_from, detected_to } = reportMonthRange(period);
    api.getContractorRating({ repair_type: repairType, completed_from: detected_from, completed_to: detected_to })
      .then((data) => { if (!cancelled) setRatings(data); })
      .catch((err) => { if (!cancelled) setRatingError(errorText(err)); });
    return () => { cancelled = true; };
  }, [period, repairType]);

  useEffect(() => {
    if (selectedId == null || !period) return;
    let cancelled = false;
    const { detected_from, detected_to } = reportMonthRange(period);
    api.getContractorHistory(selectedId, {
      repair_type: repairType, completed_from: detected_from, completed_to: detected_to,
      limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
    })
      .then((data) => { if (!cancelled) setHistory(data); })
      .catch((err) => { if (!cancelled) setHistoryError(errorText(err)); });
    return () => { cancelled = true; };
  }, [selectedId, period, page, repairType]);

  const rating = ratings.find((item) => item.contractor.id === selectedId);
  const currentTasks = history?.items ?? [];

  // ---- Форма подрядчика ----
  const [modal, setModal] = useState(false); // окно «Новый подрядчик»
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', districtIds: [] as number[] });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Подтягиваем справочник при открытии страницы, чтобы видеть изменения других администраторов
  useEffect(() => {
    void reload();
  }, [reload]);

  const openModal = (contractor?: ContractorOut) => {
    setEditing(contractor?.id ?? null);
    setFormError(null);
    setForm(contractor
      ? { name: contractor.name, phone: contractor.phone, email: contractor.email, districtIds: contractor.district_ids ?? [] }
      : { name: '', phone: '', email: '', districtIds: [] as number[] });
    setModal(true);
  };

  const current = contractors.find(c => c.id === editing);
  const transfers = contractors.filter(c => c.id !== editing && c.is_active &&
    c.district_ids?.some(id => form.districtIds.includes(id)));
  const transferSummary = transfers.map(c => {
    const names = districts.filter(d => form.districtIds.includes(d.id) && c.district_ids?.includes(d.id));
    return names.map(d => d.name).join(', ') + ' — ' + c.name;
  }).join('\n');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setFormError('Введите название организации.');
    if (saving) return;
    const previous = current?.district_ids ?? [];
    const changed = previous.length !== form.districtIds.length || previous.some(id => !form.districtIds.includes(id));
    if (changed && transfers.length && !window.confirm(
      'Передать выбранные районы от следующих подрядчиков?\n' + transferSummary +
      '\nОстальные районы и исполнители текущих заявок сохранятся.'
    )) return;

    const body: ContractorIn = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
    };
    setSaving(true);
    setFormError(null);
    let savedId = editing;
    let detailsSaved = false;
    try {
      if (changed) {
        // Не перезаписываем районы, изменённые другим диспетчером после открытия формы.
        const latest = await api.getContractors();
        const affected = current ? [current, ...transfers] : transfers;
        if (affected.some(c => {
          const fresh = latest.find(other => other.id === c.id);
          return !fresh || fresh.is_active !== c.is_active ||
            JSON.stringify(fresh.district_ids) !== JSON.stringify(c.district_ids);
        })) {
          await reload();
          setFormError('Районы изменились. Откройте форму заново и проверьте выбор.');
          return;
        }
      }
      if (editing != null) {
        await api.updateContractor(editing, body);
      } else {
        const created = await api.createContractor(body);
        savedId = created.id;
        setEditing(created.id);
        setSelectedId(created.id);
        setPage(1);
        setHistory(null);
        setHistoryError('');
      }
      detailsSaved = true;
      if (changed && savedId !== null) {
        await api.updateContractorDistricts([
          ...transfers.map(c => ({
            contractor_id: c.id,
            district_ids: (c.district_ids ?? []).filter(id => !form.districtIds.includes(id)),
          })),
          { contractor_id: savedId, district_ids: form.districtIds },
        ]);
      }
      await reload();
      setModal(false);
    } catch (err) {
      if (detailsSaved) await reload();
      setFormError((detailsSaved ? 'Данные организации сохранены. Проверьте районы и повторите сохранение. ' : '') + errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full h-10 px-3 bg-neutral-50 border border-neutral-200 rounded-xl outline-none';
  // Макет «Веб/Управ_Общий» и «Веб/Управ_Открытое»: поля 16, заголовок 32 px, колонки 4/8 с зазором 24
  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-neutral-100 text-neutral-800 antialiased page-inset pb-4">
      <PageHeader title="Управление подрядчиками" subtitle="Рейтинг подрядчиков, соблюдение сроков и история выполнения работ" />
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pt-4">
        <label className="flex h-[46px] items-center gap-[13px] rounded-lg bg-white px-4 py-1 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
          <Icon name="calendar" className="h-4 w-[15px] shrink-0 text-red-700" />
          <span className="flex flex-col">
            <span className="text-xs font-light text-neutral-600">Отчётный период</span>
            <input
              type="month"
              value={period}
              onChange={(event) => {
                setPeriod(event.target.value);
                setPage(1);
                setRatings([]);
                setHistory(null);
                setRatingError('');
                setHistoryError('');
              }}
              aria-label="Отчётный период"
              className="w-[140px] bg-transparent text-sm leading-5 text-neutral-800"
            />
          </span>
        </label>
        <div className="w-full sm:w-52">
          <RepairTypeSelect value={repairType} onChange={value => {
            if (value === repairType) return;
            setRepairType(value);
            setPage(1);
            setRatings([]);
            setHistory(null);
            setRatingError('');
            setHistoryError('');
          }} />
        </div>
        <button
          onClick={() => openModal()}
          className="neo-button neo-button-primary ml-auto"
        >
          + Добавить подрядчика
        </button>
      </div>

      {(ratingError || historyError) && <p role="alert" className="mt-4 text-xs text-red-800">{ratingError || historyError}</p>}
      {referenceError && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          Не удалось загрузить подрядчиков: {referenceError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 items-start gap-x-6 gap-y-4 py-4">
        <section aria-label="Подрядные организации" className="lg:col-span-4">
          <div className="flex flex-col gap-2">
            {contractors.map((c) => {
              const isSelected = selected?.id === c.id;
              const serviceDistricts = districts.filter((district) => c.district_ids?.includes(district.id))
                .map((district) => district.name).join(', ');
              return (
                <div
                  key={c.id}
                  onClick={() => {
                    if (selectedId === c.id && page === 1) return;
                    setSelectedId(c.id);
                    setHistory(null);
                    setHistoryError('');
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
                      <span>{serviceDistricts || (c.zone ? 'Зона по карте' : 'Район не назначен')}</span>
                    </div>
                  </div>

                  {!c.is_active && (
                    <div className="flex items-center justify-between rounded-lg bg-neutral-100 px-[10px] pb-[10px] pt-3">
                      <div className="flex items-center gap-2 text-xs text-neutral-600">
                        <Icon name="info" className="h-[15px] w-[15px] shrink-0" />
                        <span>
                          Нет данных за
                          <br />
                          выбранный месяц
                        </span>
                      </div>
                      <span className="text-xs text-neutral-600">
                        Показатели не
                        <br />
                        рассчитываются
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
            {contractors.length === 0 && (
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
                    <div className="mt-1 text-red-700">{selected.phone || '—'}</div>
                  </div>
                  <button type="button" className="neo-button neo-button-secondary" onClick={() => openModal(selected)}>Редактировать</button>
                </div>

                <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-3">
                  <div className="flex h-44 flex-col justify-between rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start justify-between text-sm leading-[normal] text-neutral-600">
                      <span>ВЫПОЛНЕНО ЗА МЕСЯЦ<br />И В РАБОТЕ СЕЙЧАС</span>
                      <Icon name="ctr-kpi-requests" className="h-4 w-[15px] text-red-700" />
                    </div>
                    <div className="text-[32px] font-bold leading-[38px] text-neutral-800">{rating ? rating.done + rating.in_progress : '—'}</div>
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
                    <div className="text-[32px] font-bold leading-[38px] text-neutral-800">{rating?.on_time_share == null ? '—' : `${Math.round(rating.on_time_share * 1000) / 10}%`}</div>
                    <div className="flex items-center justify-between text-xs text-neutral-600">
                      {rating && rating.done > rating.done_on_time + rating.done_late && <span>{rating.done - rating.done_on_time - rating.done_late} без срока</span>}
                      <span>{rating?.done_on_time ?? '—'} вовремя</span>
                      <span className="text-red-700">{rating?.done_late ?? '—'} с задержкой</span>
                    </div>
                  </div>

                  <div className="flex h-44 flex-col justify-between rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start justify-between text-sm leading-[normal] text-neutral-600">
                      <span>СРЕДНЕЕ ВРЕМЯ<br />РЕМОНТА</span>
                      <Icon name="ctr-kpi-time" className="h-[13px] w-4 text-red-700" />
                    </div>
                    <div className="text-2xl font-bold leading-normal text-neutral-800">{rating?.avg_hours == null ? '—' : `${rating.avg_hours} ч`}</div>
                    <div className="text-xs text-neutral-600">От выявления до завершения</div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-4 rounded-xl bg-white p-6 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-lg font-bold leading-6 text-neutral-800">
                    История работ подрядчика
                  </h3>
                  <span className="text-sm text-neutral-600">({history?.total ?? 0} выполнено)</span>
                </div>

                <div className="overflow-x-auto">
                  <div className="flex min-w-[680px] flex-col gap-2">
                    <div className="grid grid-cols-[3.5rem_9rem_minmax(0,1fr)_9rem_7rem] rounded-lg bg-neutral-100 px-4 py-2 section-label">
                      <div>ID</div>
                      <div>Дата выполнения</div>
                      <div>Адрес дефекта</div>
                      <div className="text-right">Время устранения</div>
                      <div className="text-right">Статус заявки</div>
                    </div>

                    {currentTasks.length === 0 && (
                      <p className="px-4 py-3 text-sm text-neutral-600">
                        {history ? 'За выбранный месяц выполненных работ нет.' : historyError ? 'История недоступна.' : !period ? 'Выберите месяц.' : 'Загрузка…'}
                      </p>
                    )}
                    {currentTasks.map((task) => {
                      const overdue = task.on_time === false;
                      const norm = task.planned_due_at
                        ? (Date.parse(task.planned_due_at) - Date.parse(task.detected_at)) / 3600000
                        : null;
                      return (
                        <div
                          key={task.repair_type + task.id + task.detected_at}
                          className={`grid grid-cols-[3.5rem_9rem_minmax(0,1fr)_9rem_7rem] items-center rounded-xl px-4 py-[14px] shadow-[0_1px_1.5px_rgba(0,0,0,0.02)] ${
                            overdue ? 'bg-[rgba(255,218,214,0.2)]' : 'bg-neutral-100'
                          }`}
                        >
                          <div className="text-sm font-bold">{task.id}</div>
                          <div className="whitespace-nowrap text-sm">{formatDateTime(task.completed_at)}</div>
                          <div className="flex min-w-0 items-center gap-1.5 pr-2 text-sm text-neutral-800">
                            <Icon name="map-pin" className="h-[13px] w-[9px] shrink-0 text-red-700" />
                            <div className="min-w-0">
                              <div className="truncate">{task.address ?? '—'}</div>
                              {task.repair_type === 'planned' && <div className="text-xs font-bold text-red-700">Плановый ремонт</div>}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-0.5 pt-0.5">
                            <span className={`text-sm leading-5 ${overdue ? 'text-red-700' : 'text-neutral-800'}`}>{task.hours == null ? '—' : `${task.hours} ч`}</span>
                            <span className="text-xs text-neutral-600">
                              {norm == null ? 'Норма не задана' : `Норма ${norm.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ч`}
                            </span>
                            {overdue && <span className="text-xs font-bold text-red-700">С нарушением срока</span>}
                          </div>
                          <div className="flex justify-end">
                            <span
                              className={`flex h-5 w-[90px] items-center justify-center rounded-xl text-xs font-light ${
                                task.status.code === 'done' ? 'bg-[#2E9E4F] text-white' : 'bg-[#F2B705] text-neutral-800'
                              }`}
                            >
                              {task.status.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <Pagination
                  currentPage={page}
                  totalItems={history?.total ?? 0}
                  pageSize={PAGE_SIZE}
                  onPageChange={(next) => { if (next !== page) { setHistory(null); setHistoryError(''); setPage(next); } }}
                  itemLabel="заявок за выбранный период"
                />
              </div>
            </div>
          )}
        </main>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 w-full max-h-[95vh] overflow-y-auto max-w-lg shadow-2xl border border-neutral-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-neutral-900">
                {editing === null ? 'Новый подрядчик' : 'Редактировать подрядчика'}
              </h3>
              <button disabled={saving} onClick={() => setModal(false)} aria-label="Закрыть" className="neo-button neo-button-secondary neo-button-icon">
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
                  Районы обслуживания
                </label>
                <Dropdown
                  multiple
                  value={form.districtIds.map(String)}
                  onChange={ids => setForm({ ...form, districtIds: ids.map(Number) })}
                  placeholder={current?.zone && !current.district_ids?.length ? 'Своя зона · выбрать районы' : 'Выберите районы…'}
                  ariaLabel="Районы обслуживания"
                  leading={<Icon name="field-district" className="!h-4 !w-4 text-neutral-600" />}
                  disabled={saving}
                  mutedWhenEmpty
                  wrapperClassName="relative w-full"
                  className="h-10 rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-sm text-neutral-800"
                >
                  {districts.map(d => (
                    <option key={d.id} value={d.id} disabled={!IS_DEMO && !d.has_boundary}>
                      {d.name}{!IS_DEMO && !d.has_boundary && ' (нет границы)'}
                    </option>
                  ))}
                </Dropdown>
                {transferSummary && <p className="mt-2 whitespace-pre-line text-amber-900">
                  Текущие подрядчики:{'\n'}{transferSummary}
                </p>}
              </div>

              {formError && <div className="text-red-600 font-medium">{formError}</div>}

              <div className="flex gap-3 pt-2">
                <button type="button" disabled={saving} onClick={() => setModal(false)} className="neo-button neo-button-secondary flex-1">
                  Отмена
                </button>
                <button type="submit" disabled={saving} className="neo-button neo-button-primary flex-1">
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
