import { MapContainer, TileLayer, Polyline } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../../data/mapTiles';
import { PhotoPreview } from '../../components/PhotoPreview';
import { Dropdown } from '../../components/Dropdown';
import { PageHeader } from '../../components/PageHeader';
import { useState, useEffect, useRef } from 'react';
import { Pagination } from "../../components/Pagination";
import logoSvg from "../../assets/logo.svg";
import { api, mediaUrl } from "../../api";
import type { PlannedRepairOut, ContractorRequestCounts, ContractorRequestOut, RequestSummary } from "../../api";
import { useMe, shortName } from "../../data/useMe";
import { STATUS_COLOR } from "../../data/reference";
import { DEFECT_CLASS_LABEL } from "../../data/reference";
import { Icon } from "../../components/Icon";
import { formatDateTime, formatDayTime, formatDueLabel, remainingDetailed, splitAddress } from "../../utils/format";

import { ImageOffIcon, LogoutIcon, Spinner } from '../../components/UiIcons';
type Notice = { type: 'ok' | 'error'; text: string } | null;

const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // до 10 МБ
const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png'];

function durationLabel(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} мин`;
  return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
}

function timeLeft(deadline: string) {
  const minutes = Math.round((Date.parse(deadline) - Date.now()) / 60000);
  const hours = Math.floor(Math.abs(minutes) / 60);
  const days = Math.floor(hours / 24);
  const label = days
    ? [`${days} дн.`, hours % 24 ? `${hours % 24} ч` : ''].join(' ').trim()
    : durationLabel(Math.abs(minutes));
  return minutes < 0 ? `Просрочено на ${label}` : `Осталось ${label}`;
}

function StatusPill({ code, label }: { code: RequestSummary['status']['code']; label: string }) {
  return (
    <span
      className={`inline-flex h-5 w-[130px] items-center justify-center rounded-xl text-xs font-light ${
        code === 'in_progress' ? 'text-neutral-800' : 'text-white'
      }`}
      style={{ backgroundColor: STATUS_COLOR[code] }}
    >
      {label}
    </span>
  );
}

type Task = RequestSummary & { plan?: PlannedRepairOut };
type RepairType = 'all' | 'regular' | 'planned';
type Filter = 'all' | 'in_work' | 'overdue' | 'done';
const PAGE_SIZE = 5;

function planTask(plan: PlannedRepairOut): Task {
  const done = plan.status === 'done';
  return {
    id: plan.id, plan,
    status: done ? { code: 'done', label: 'Выполнено' } : { code: 'in_progress', label: 'В работе' },
    detected_at: plan.created_at,
    planned_due_at: plan.due_at ?? null,
    is_overdue: !done && !!plan.due_at && Date.parse(plan.due_at) < Date.now(),
    defect_class: 'small',
    address: [plan.street.name, plan.district?.name].filter(Boolean).join(', '),
  };
}

async function assignedPlans() {
  const plans: Task[] = [];
  for (;;) {
    const batch = await api.getContractorPlans({ offset: plans.length, limit: 200 });
    plans.push(...batch.items.map(planTask));
    if (!batch.items.length || plans.length >= batch.total) return plans;
  }
}

function byDeadline(a: Task, b: Task) {
  const deadline = (task: Task) => task.planned_due_at ? Date.parse(task.planned_due_at) : Infinity;
  return Number(a.status.code === 'done') - Number(b.status.code === 'done')
    || deadline(a) - deadline(b) || a.id - b.id || Number(!!a.plan) - Number(!!b.plan);
}

async function taskPage(filter: Filter, page: number, repairType: RepairType) {
  const [counts, plans] = await Promise.all([
    repairType === 'planned' ? { total: 0, in_progress: 0, done: 0, overdue: 0 } : api.getContractorRequestCounts(),
    repairType === 'regular' ? [] : assignedPlans(),
  ]);
  const status = filter === 'in_work' ? 'in_progress' : filter === 'done' ? 'done' : undefined;
  const matches = plans.filter(t => filter === 'all' || (filter === 'overdue' ? t.is_overdue : t.status.code === status));
  const start = (page - 1) * PAGE_SIZE;
  // Каждый участок сдвигает обычные заявки максимум на одну позицию.
  const offset = Math.max(0, start - matches.length);
  const end = start + PAGE_SIZE;
  const rows: Task[] = [];
  let total = counts.total;
  while (offset + rows.length < Math.min(total, end)) {
    const batch = await api.getContractorRequests({
      status, overdue: filter === 'overdue' ? true : undefined,
      offset: offset + rows.length, limit: Math.min(200, end - offset - rows.length),
    });
    total = batch.total;
    rows.push(...batch.items);
    if (!batch.items.length) break;
  }
  const done = plans.filter(t => t.status.code === 'done').length;
  return {
    items: rows.concat(matches).sort(byDeadline).slice(start - offset, end - offset),
    total: total + matches.length,
    counts: {
      total: counts.total + plans.length,
      in_progress: counts.in_progress + plans.length - done,
      done: counts.done + done,
      overdue: counts.overdue + plans.filter(t => t.is_overdue).length,
    },
  };
}

export default function ContractorPage({ onLogout }: { onLogout?: () => void }) {
  const me = useMe();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ContractorRequestCounts | null>(null);
  const detailRun = useRef(0);

  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [taskDetail, setTaskDetail] = useState<ContractorRequestOut | null>(null);
  const [repairType, setRepairType] = useState<RepairType>('all');
  const [activeFilter, setActiveFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [afterPhotoPreview, setAfterPhotoPreview] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [listState, setListState] = useState<{ key: string; error?: string } | null>(null);
  const listKey = `${repairType}:${activeFilter}:${page}:${reloadTick}`;
  const isLoading = listState?.key !== listKey;

  const orgName = me?.contractor_name;
  useEffect(() => {
    const refresh = () => setReloadTick(t => t + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(() => {
    let cancelled = false;
    taskPage(activeFilter, page, repairType)
      .then((data) => {
        if (cancelled) return;
        const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setCounts(data.counts);
        setTasks(data.items);
        setTotal(data.total);
        setListState({ key: listKey });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCounts(null);
        setTasks([]);
        setTotal(0);
        setListState({ key: listKey, error: err instanceof Error ? err.message : 'Ошибка' });
      });
    return () => { cancelled = true; };
  }, [activeFilter, listKey, page, repairType]);

  useEffect(() => {
    return () => { if (afterPhotoPreview) URL.revokeObjectURL(afterPhotoPreview); };
  }, [afterPhotoPreview]);

  // Открыть наряд: подгружаем карточку (фото до/после, координаты)
  const openTask = (task: Task) => {
    const run = ++detailRun.current;
    setSelectedTask(task);
    setTaskDetail(null);
    setNotice(null);
    if (task.plan) return;
    api
      .getContractorRequestById(task.id)
      .then((d) => { if (detailRun.current === run) setTaskDetail(d); })
      .catch(() => {
        /* работаем с данными из списка */
      });
  };

  const closeTask = () => {
    detailRun.current += 1;
    setPreview(null);
    setSelectedTask(null);
    setTaskDetail(null);
    setAfterPhotoPreview(null);
    setSelectedFile(null);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      setNotice({ type: 'error', text: 'Фото должно быть в формате JPEG или PNG.' });
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setNotice({ type: 'error', text: 'Фото слишком большое: максимум 10 МБ.' });
      return;
    }
    setNotice(null);
    setSelectedFile(file);
    setAfterPhotoPreview(URL.createObjectURL(file));
  };

  // Завершение наряда: фото уходит в поле «image», version не нужен
  const handleCompleteTask = async () => {
    if (!selectedFile || !selectedTask) return;

    setIsSubmitting(true);
    setNotice(null);
    try {
      if (selectedTask.plan) await api.completePlan(selectedTask.id, selectedFile);
      else await api.completeContractorRequest(selectedTask.id, selectedFile);
      setNotice({ type: 'ok', text: selectedTask.plan ? `Плановый ремонт участка № ${selectedTask.id} завершён.` : `Заявка ID ${selectedTask.id} закрыта со статусом «Выполнено».` });
      closeTask();
      setReloadTick((t) => t + 1);
    } catch (err) {
      // message от бэкенда: размер/формат фото (422, 413) и т.п.
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Ошибка завершения наряда' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const TABS = [
    { id: 'all' as const, label: 'Все заявки', count: counts?.total },
    { id: 'in_work' as const, label: 'В работе', count: counts?.in_progress },
    { id: 'overdue' as const, label: 'Просроченные', count: counts?.overdue },
    { id: 'done' as const, label: 'Выполнено', count: counts?.done },
  ];

  // Шапка из макета «Веб/Подрядчики_Главный»: 64 px, полупрозрачная, имя справа с вертикальной чертой
  const header = (
    <header className="shrink-0 border-b border-neutral-200 bg-white py-[7px]">
      <div className="flex h-16 items-center justify-between bg-[rgba(250,248,255,0.8)] px-4 sm:px-6 shadow-[0_1px_8px_rgba(0,0,0,0.04)] backdrop-blur-[12px]">
        <div className="flex items-center gap-[5px]">
          <img src={logoSvg} alt="NEO-СЕРВИС" className="h-9 w-[27px] shrink-0 object-contain" />
          <div className="text-xs font-light leading-normal text-black">
            NEO-СЕРВИС:
            <br />
            ЯМОЧНЫЙ РЕМОНТ
          </div>
        </div>

        <div className="flex h-9 items-center gap-3 border-l border-[#DAE2FD] pl-3 sm:pl-[21px]">
          <div className="text-right leading-tight">
            <div className="text-sm font-bold text-[#131B2E]">{shortName(me)}</div>
            <div className="hidden text-xs text-neutral-800 sm:block">Мастер участка. Подрядчик</div>
          </div>
          <Icon name="user-avatar" />
          <button
            onClick={onLogout}
            type="button" aria-label="Выйти" title="Выйти"
            className="ml-1 grid size-9 place-items-center rounded-lg text-neutral-600 hover:bg-red-50 hover:text-red-700 cursor-pointer transition-colors"
          >
            <LogoutIcon className="size-5" />
          </button>
        </div>
      </div>
    </header>
  );

  // ---------------- Открытая заявка («Веб/Подрядчики_Открытая заявка») ----------------
  if (selectedTask) {
    const task = taskDetail ?? selectedTask;
    const plan = selectedTask.plan;
    const group = plan?.street_group ?? taskDetail?.street_group;
    const location = plan?.center ?? taskDetail?.location;
    const completedAt = plan?.status === 'done' ? plan.decided_at : taskDetail?.completed_at;
    const duration = (until: string) => durationLabel(Math.max(0, Math.round((Date.parse(until) - Date.parse(task.detected_at)) / 60000)));
    const isDone = task.status.code === 'done';
    const beforeUrl = mediaUrl(taskDetail?.photo_before_url);
    const afterUrl = afterPhotoPreview ?? mediaUrl(plan?.photo_after_url ?? taskDetail?.photo_after_url);

    return (
      <div className="min-h-screen w-full bg-white text-neutral-800 antialiased flex flex-col">
        {header}
        {preview && <PhotoPreview {...preview} onClose={() => setPreview(null)} />}
        <main className="flex-1 overflow-y-auto bg-neutral-100 page-inset pb-8 pt-4">
          <div className="mx-auto flex max-w-[1334px] flex-col gap-4">
            <div className="flex min-h-[64px] flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={closeTask}
                  className="flex items-center gap-2 text-sm font-normal text-neutral-800 hover:text-red-700 cursor-pointer"
                >
                  <Icon name="arrow-left" className="h-4 w-4" />
                  <span>Назад к списку заявок</span>
                </button>
                <span className="h-6 w-px bg-neutral-200" />
                <span className="text-base font-bold text-neutral-800">{plan ? 'Плановый ремонт · Участок № ' : 'Заявка ID '}{task.id}</span>
                <StatusPill code={task.status.code} label={task.status.label} />
              </div>

              {!isDone && task.planned_due_at && (
                <div className="flex h-8 items-center gap-2 rounded-lg bg-neutral-100 px-3 text-xs text-red-700">
                  <Icon name="clock" className="h-3.5 w-3.5" />
                  <span>
                    {timeLeft(task.planned_due_at)}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
              <div className="flex flex-col gap-4">
                <section className="rounded-2xl bg-white p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                  <div className="flex items-start justify-between">
                    <h2 className="text-lg font-bold text-neutral-800">{plan ? 'Параметры участка' : 'Параметры дефекта'}</h2>
                    {group && (
                      <span className="rounded bg-neutral-100 px-2 py-1 text-xs font-bold uppercase text-neutral-800">
                        Категория {group}
                      </span>
                    )}
                  </div>

                  <div className="mt-4 rounded-xl bg-neutral-100 p-4">
                    <div className="flex items-start gap-2">
                      <Icon name="gps-pin" className="mt-0.5 h-[19px] w-[13px] shrink-0 text-red-700" />
                      <div>
                        <div className="text-sm font-bold text-neutral-800">
                          {task.address ? `г. Томск, ${task.address}` : 'Адрес не определён'}
                        </div>
                        {location && (
                          <div className="mt-0.5 text-xs font-light text-neutral-600">
                            GPS: {location.lat.toFixed(4)}° N, {location.lon.toFixed(4)}° E
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    {plan ? <div>
                      <dt className="text-xs text-neutral-600">Ям на 100 м</dt>
                      <dd className="font-bold">{isDone ? plan.completed_pits ?? '—' : plan.pits_count} · порог {plan.threshold}</dd>
                    </div> : <div><dt className="text-xs text-neutral-600">Класс ямы</dt>
                      <dd className="font-bold">{DEFECT_CLASS_LABEL[task.defect_class]} яма</dd></div>}
                    <div><dt className="text-xs text-neutral-600">Дата создания</dt>
                      <dd>{formatDateTime(task.detected_at)}</dd></div>
                    <div><dt className="text-xs text-neutral-600">Плановый срок</dt>
                      <dd className={task.is_overdue ? 'font-bold text-red-700' : ''}>
                        {task.planned_due_at ? formatDateTime(task.planned_due_at) : 'Не задан'}
                      </dd></div>
                    <div><dt className="text-xs text-neutral-600">Норматив устранения</dt>
                      <dd>{task.planned_due_at ? duration(task.planned_due_at) : 'Не задан'}</dd></div>
                  </dl>
                </section>

                {plan ? (
                  <section className="rounded-2xl bg-white p-4 sm:p-5">
                    <h3 className="mb-3 text-lg font-bold">Участок ремонта</h3>
                    <MapContainer center={[plan.center.lat, plan.center.lon]} zoom={17}
                      className="relative z-0 h-[320px] overflow-hidden rounded-xl" scrollWheelZoom={false}>
                      <TileLayer url={MAP_TILE_URL} attribution={MAP_ATTRIBUTION} />
                      <Polyline positions={plan.segment.coordinates.map(([lon, lat]): [number, number] => [lat, lon])}
                        pathOptions={{ color: '#D93025', weight: 6 }} />
                    </MapContainer>
                  </section>
                ) : (
                <section className="rounded-2xl bg-white p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-neutral-800">Фото дефекта</h3>
                    <span className="rounded bg-[#FFDAD6] px-2 py-1 text-xs font-bold uppercase text-red-700">До ремонта</span>
                  </div>
                  {/* Ссылки на фото подписаны и живут 15 минут — не кэшируем */}
                  <div className="relative mt-4 h-[320px] overflow-hidden rounded-xl bg-neutral-100">
                    {beforeUrl ? (
                      <button type="button" aria-label="Открыть фото до ремонта" aria-haspopup="dialog"
                        className="block h-full w-full cursor-zoom-in"
                        onClick={() => setPreview({ src: beforeUrl, alt: 'Фото до ремонта' })}>
                        <img src={beforeUrl} alt="До ремонта" className="neo-photo" />
                      </button>
                    ) : (
                      <div className="flex h-full items-center justify-center text-neutral-400">
                        <ImageOffIcon className="h-12 w-12" />
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/50 to-transparent px-4 pb-3 pt-8 text-xs text-white/90">
                      <Icon name="photo-time" className="h-[13px] w-[13px]" />
                      {formatDateTime(task.detected_at)}
                    </div>
                  </div>
                </section>
                )}
              </div>

              <section className="rounded-2xl bg-white p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                <h2 className="text-lg font-bold text-neutral-800">{isDone ? 'Результат ремонта' : 'Сдача работ'}</h2>
                {orgName && <p className="mt-1 text-sm text-neutral-600">{orgName}</p>}
                {isDone && completedAt && (
                  <div className="mt-4 rounded-xl bg-neutral-100 p-4 text-sm">
                    <div>Выполнено {formatDateTime(completedAt)}</div>
                    <div className="mt-1">Время устранения — {duration(completedAt)}</div>
                    {task.planned_due_at && (
                      Date.parse(completedAt) <= Date.parse(task.planned_due_at)
                        ? <div className="mt-1 font-bold">В срок</div>
                        : <div className="mt-1 font-bold text-red-700">С нарушением срока</div>
                    )}
                  </div>
                )}

                <div className="relative mt-4 h-[320px] overflow-hidden rounded-xl bg-neutral-100">
                  <span className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-neutral-800 shadow-sm">
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                    После ремонта
                  </span>
                  {afterUrl ? (
                    <button type="button" aria-label="Открыть фото после ремонта" aria-haspopup="dialog"
                        className="block h-full w-full cursor-zoom-in"
                        onClick={() => setPreview({ src: afterUrl, alt: 'Фото после ремонта' })}>
                        <img src={afterUrl} alt="После ремонта" className="neo-photo" />
                      </button>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center text-neutral-400">
                      <ImageOffIcon className="mb-2 h-12 w-12" />
                      <span className="text-xs font-light">Фотография ещё не загружена</span>
                    </div>
                  )}
                </div>

                {notice?.type === 'error' && <div className="mt-3 text-xs text-red-700">{notice.text}</div>}

                {!isDone && (
                  <>
                    <p className="mt-3 text-xs text-neutral-600">JPEG или PNG, максимум 10 МБ. Минимальное разрешение — 1280 × 720 пикселей для горизонтального фото или 720 × 1280 для вертикального.</p>
                    <label className="neo-button neo-button-secondary mt-2 w-full">
                      <Icon name="camera" className="h-[14px] w-[15px]" />
                      <span>{afterPhotoPreview ? 'Заменить фото' : 'Загрузить фото'}</span>
                      <input type="file" accept="image/jpeg,image/png" onChange={handlePhotoUpload} className="hidden" />
                    </label>

                    <button
                      onClick={handleCompleteTask}
                      disabled={!selectedFile || isSubmitting}
                      className="neo-button neo-button-primary mt-4 w-full"
                    >
                      {isSubmitting ? (
                        <Spinner className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Icon name="confirm-check" className="h-[18px] w-[18px]" />
                          <span>Подтвердить статус «Выполнено»</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </section>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ---------------- Список («Веб/Подрядчики_Главный») ----------------
  return (
    <div className="min-h-screen w-full bg-white text-neutral-800 antialiased flex flex-col">
      {header}
      <main className="flex-1 overflow-y-auto page-inset pb-6">
        <div className="mx-auto flex max-w-[1334px] flex-col gap-4">
          <PageHeader title="Мои заявки" subtitle={orgName}>
            <div className="flex items-center gap-2">
              {isLoading && <Spinner className="h-4 w-4 animate-spin text-red-700" />}

            </div>
          </PageHeader>

          {(notice || listState?.error) && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-2.5 text-xs ${
                notice?.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {notice?.text ?? `Не удалось загрузить заявки: ${listState?.error}`}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <div role="group" aria-label="Статус наряда" className="neo-tabs">
              {TABS.map((tab) => {
                const active = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setActiveFilter(tab.id);
                      setPage(1);
                    }}
                    className="neo-tab"
                  >
                    <span>{tab.label}</span>
                    <span
                      className="neo-tab-count"
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
            <Dropdown ariaLabel="Тип ремонта" value={repairType} wrapperClassName="w-full sm:w-52"
              className="neo-button neo-button-secondary w-full"
              onChange={value => {
                setRepairType(value as RepairType);
                setPage(1);
              }}>
              <option value="all">Все типы ремонта</option>
              <option value="regular">Обычные заявки</option>
              <option value="planned">Плановый ремонт</option>
            </Dropdown>
          </div>

          <div className="overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <div className="hidden lg:grid grid-cols-[7rem_10rem_minmax(0,1fr)_15rem_9rem] items-center gap-4 bg-neutral-100 px-6 py-3 section-label">
              <div>ID заявки</div>
              <div>Дата создания</div>
              <div>Адрес</div>
              <div>Плановый срок</div>
              <div className="text-center">Статус заявки</div>
            </div>

            {(isLoading ? [] : tasks).map((t) => {
              const rem = remainingDetailed(t.planned_due_at);
              const address = splitAddress(t.address);
              return (
                <button
                  key={(t.plan ? 'plan-' : 'request-') + t.id}
                  type="button"
                  onClick={() => openTask(t)}
                  className="grid w-full cursor-pointer grid-cols-2 items-center gap-2 border-b border-neutral-200 px-4 py-4 text-left text-sm transition-colors hover:bg-neutral-100/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-red-700 lg:grid-cols-[7rem_10rem_minmax(0,1fr)_15rem_9rem] lg:gap-4 lg:px-6"
                >
                  <span className="font-bold">{t.plan ? 'Участок № ' : 'ID '}{t.id}</span>
                  <span className="text-right text-neutral-600 lg:text-left">{formatDayTime(t.detected_at)}</span>
                  <span className="col-span-2 flex min-w-0 flex-col lg:col-span-1">
                    <span className="font-bold leading-5">{address.street}
                      {t.plan && <span className="ml-2 inline-block rounded-md bg-red-50 px-2 py-0.5 text-xs text-red-700">Плановый ремонт</span>}
                    </span>
                    {address.district && <span className="text-xs text-neutral-600">{address.district}</span>}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span>{t.planned_due_at ? formatDueLabel(t.planned_due_at) : 'Срок не задан'}</span>
                    {t.status.code !== 'done' && t.planned_due_at && (
                      <span className={rem.urgent ? 'text-xs font-bold text-red-700' : 'text-xs text-neutral-600'}>
                        {timeLeft(t.planned_due_at)}
                      </span>
                    )}
                  </span>
                  <span className="flex justify-end lg:justify-center">
                    <StatusPill code={t.status.code} label={t.status.label} />
                  </span>
                </button>
              );
            })}

            {!isLoading && tasks.length === 0 && (
              <div className="py-12 text-center text-xs font-light text-neutral-500">Заявок нет</div>
            )}

            <Pagination
              variant="footer"
              currentPage={page}
              totalItems={total}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="заявок"
            />
          </div>
        </div>
      </main>
    </div>
  );
}
