import { PhotoPreview } from '../../components/PhotoPreview';
import { PageHeader } from '../../components/PageHeader';
import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react';
import { Pagination } from '../../components/Pagination';
import { api, mediaUrl, ApiError } from '../../api';
import type {
  DefectClass,
  DispatcherRequestOut,
  DispatcherRequestSummary,
  RejectReason,
  NoteOut,
  EventOut,
  EventType,
  StatusCode,
  StreetGroupCode,
} from '../../api';
import { DEFECT_CLASS_LABEL, STATUS_COLOR, statusLabel } from '../../data/reference';
import { useReference } from '../../data/useReference';
import { formatDateTime, formatTime, remainingChip, remainingInfo } from '../../utils/format';
import { Icon } from '../../components/Icon';
import { Dropdown } from '../../components/Dropdown';

import { CameraIcon, CloseIcon, ImageOffIcon, Spinner } from '../../components/UiIcons';
const PAGE_SIZE = 10;

const QUEUE_FILTERS = {
  all: 'Все заявки', on_review: 'Новые', overdue: 'Просроченные', needs_clarification: 'На уточнении',
  accepted: 'Принятые без подрядчика', in_progress: 'В работе', done: 'Выполненные', rejected: 'Отклонённые',
} as const;
type QueueFilter = keyof typeof QUEUE_FILTERS;

const SORTS = {
  priority: 'По приоритету', detected_at: 'Сначала новые', oldest: 'Сначала старые',
  defect_class: 'По классу ямы', street_group: 'По категории улицы', contractor: 'По подрядчику',
};
type Sort = keyof typeof SORTS;
function loadQueue(page: number, filter: QueueFilter, sort: Sort) {
  return api.getRequests({
    status: filter === 'all' || filter === 'overdue' ? undefined : [filter],
    overdue: filter === 'overdue' ? true : undefined,
    sort,
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  });
}

type Notice = { type: 'ok' | 'error' | 'info'; text: string } | null;
type Decision = Extract<StatusCode, 'accepted' | 'needs_clarification' | 'rejected'>;

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Неизвестная ошибка');

const EVENT_LABEL: Record<EventType, string> = {
  created: 'Заявка создана',
  processed: 'Обработана системой',
  status_changed: 'Смена статуса',
  class_changed: 'Изменён класс ямы',
  group_changed: 'Изменена группа улицы',
  contractor_changed: 'Назначен подрядчик',
  merged: 'Слита с основной заявкой',
  duplicate_flag_removed: 'Снята пометка «дубликат»',
  note_added: 'Добавлена заметка',
};

function describeEvent(e: EventOut): string {
  if (e.type === 'status_changed') {
    const from = typeof e.payload.from === 'string' ? statusLabel(e.payload.from) : null;
    const to = typeof e.payload.to === 'string' ? statusLabel(e.payload.to) : '';
    return from ? `${from} → ${to}` : to || EVENT_LABEL.status_changed;
  }
  return EVENT_LABEL[e.type] ?? e.type;
}

interface DispatcherPageProps {
  // Заявка, которую нужно открыть (переход с карты)
  focusRequestId?: number | null;
}

export default function DispatcherPage({ focusRequestId = null }: DispatcherPageProps) {
  const [notice, setNotice] = useState<Notice>(null);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [sort, setSort] = useState<Sort>('detected_at');
  const nextIndex = useRef<number | null>(null);
  const [queueTick, setQueueTick] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(focusRequestId);


  const [queue, setQueue] = useState<{
    page: number;
    key: string;
    items: DispatcherRequestSummary[];
    total: number;
    error?: string;
  } | null>(null);
  const queueKey = [filter, sort, page, queueTick].join(':');
  useEffect(() => {
    let cancelled = false;
    loadQueue(page, filter, sort)
      .then(({items, total}) => {
        if (cancelled) return;
        if (!items.length && page > 1) setPage(Math.max(1, Math.ceil(total / PAGE_SIZE)));
        else {
          setQueue({ page, key: queueKey, items, total });
          if (nextIndex.current !== null) {
            setSelectedId(items[nextIndex.current]?.id ?? items[0]?.id ?? null);
            nextIndex.current = null;
          }
        }
      })
      .catch(err => {
        if (!cancelled) setQueue({ page, key: queueKey, items: [], total: 0, error: errorText(err) });
      });
    return () => { cancelled = true; };
  }, [queueKey, page, filter, sort]);

  useEffect(() => {
    const interval = window.setInterval(() => setQueueTick(t => t + 1), 60000);
    return () => window.clearInterval(interval);
  }, []);
  const isQueueLoading = queue?.key !== queueKey;
  const items = useMemo(() => queue?.page === page ? queue.items : [], [queue, page]);
  const total = queue?.total ?? 0;

  // ---- Миниатюры фото в карточках очереди ----
  // В списке заявок API фото не отдаёт (только в карточке заявки), поэтому для видимых карточек запрашиваем
  // карточки заявок и берём photo_before_url. Ссылки на фото живут 15 минут, поэтому кэш обновляем раз в 10 минут.
  // Чтобы не делать лишние запросы, бэкенду можно добавить photo_before_url в DispatcherRequestSummary.
  const [thumbs, setThumbs] = useState<Record<number, { url: string | null; at: number }>>({});
  const thumbsRef = useRef(thumbs);
  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  useEffect(() => {
    let cancelled = false;
    const pending = new Set<number>();

    function updatePhotos() {
      if (document.hidden) return;
      const now = Date.now();
      for (const item of items) {
        const cached = thumbsRef.current[item.id];
        const maxAge = cached?.url ? 10 * 60_000 : 60_000;
        if (pending.has(item.id) || (cached && now - cached.at < maxAge)) continue;

        pending.add(item.id);
        api.getRequestById(item.id)
          .then((detail) => {
            if (!cancelled) setThumbs((prev) => ({
              ...prev, [item.id]: { url: mediaUrl(detail.photo_before_url) ?? null, at: Date.now() },
            }));
          })
          .catch(() => {
            if (!cancelled) setThumbs((prev) => ({
              ...prev, [item.id]: { url: null, at: Date.now() },
            }));
          })
          .finally(() => pending.delete(item.id));
      }
    }

    updatePhotos();
    const timer = window.setInterval(updatePhotos, 60_000);
    document.addEventListener('visibilitychange', updatePhotos);
    window.addEventListener('online', updatePhotos);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updatePhotos);
      window.removeEventListener('online', updatePhotos);
    };
  }, [items]);

  // Как в макете: пока заявка не выбрана, справа подсказка «Выберите заявку из списка слева»
  const activeId = selectedId;
  useEffect(() => {
    if (activeId != null) {
      document.getElementById(`queue-item-${activeId}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  // ---- Карточка выбранной заявки: детали и история ----
  const [detailState, setDetailState] = useState<{
    id: number;
    detail: DispatcherRequestOut | null;
    events: EventOut[];
    error?: string;
  } | null>(null);
  const [detailTick, setDetailTick] = useState(0);

  useEffect(() => {
    if (activeId == null) return;
    let cancelled = false;
    Promise.all([api.getRequestById(activeId), api.getRequestEvents(activeId).catch(() => [] as EventOut[])])
      .then(([detail, events]) => {
        if (!cancelled) setDetailState({ id: activeId, detail, events });
      })
      .catch((err: unknown) => {
        if (!cancelled) setDetailState({ id: activeId, detail: null, events: [], error: errorText(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, detailTick]);

  const current = detailState && detailState.id === activeId ? detailState : null;
  const isDetailLoading = activeId != null && current === null;

  // Решение принято: показываем сообщение, берём следующую заявку и перечитываем очередь
  const handleDecided = (decidedId: number, text: string) => {
    const idx = items.findIndex((r) => r.id === decidedId);
    if (idx >= 0 && (filter === 'on_review' || filter === 'needs_clarification')) {
      // После решения очередь сдвигается, следующая заявка занимает тот же индекс.
      nextIndex.current = idx;
      setSelectedId(null);
      setDetailState(null);
    } else {
      setDetailTick(t => t + 1);
    }
    setNotice({ type: 'ok', text });
    setQueueTick((t) => t + 1);
  };

  // 409: заявку изменил другой диспетчер — показываем сообщение и перечитываем данные
  const handleConflict = (message: string) => {
    setNotice({ type: 'error', text: message });
    setDetailTick((t) => t + 1);
    setQueueTick((t) => t + 1);
  };

  const queueNotice = queue?.error ? { type: 'error' as const, text: `Не удалось загрузить очередь: ${queue.error}` } : null;
  const shownNotice = notice ?? queueNotice;

  const CHIP_TONE = {
    red: 'bg-red-700 text-white',
    orange: 'bg-orange-500 text-white',
    gray: 'bg-neutral-100 text-[#131B2E]',
  } as const;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-neutral-100 text-neutral-800 antialiased page-inset">
      <div className="shrink-0">
        <PageHeader title="Требуют решения" subtitle={filter === 'on_review' && sort === 'priority' ? 'Новые заявки по приоритету' : 'Просмотр и обработка заявок'}>
          {isQueueLoading && <Spinner className="size-4 animate-spin text-red-700" />}
        </PageHeader>
        <div className="flex flex-wrap gap-2 pt-3">
          <Dropdown ariaLabel="Статус заявки" value={filter}
            wrapperClassName="w-60 max-w-full"
            className="neo-button neo-button-primary w-full justify-between [&>svg]:!text-white"
            onChange={(value) => {
              if (filter === value) return;
              nextIndex.current = null;
              setFilter(value as QueueFilter);
              if (value === 'on_review') setSort('priority');
              setPage(1);
              setQueue(null);
              setSelectedId(null);
              setDetailState(null);
              setNotice(null);
            }}>
            {Object.entries(QUEUE_FILTERS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Dropdown>
          <Dropdown ariaLabel="Сортировка заявок" value={sort} wrapperClassName="w-52 max-w-full"
            className="neo-button neo-button-secondary w-full justify-between"
            onChange={value => {
              if (sort === value) return;
              nextIndex.current = null;
              setSort(value as Sort);
              setPage(1);
              setQueue(null);
              setSelectedId(null);
              setDetailState(null);
              setNotice(null);
            }}>
            {Object.entries(SORTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Dropdown>
        </div>
      </div>

      {shownNotice && (
        <div
          role="status"
          className={`mt-2 px-4 py-2 rounded-xl text-xs border shrink-0 flex items-center justify-between ${
            shownNotice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : shownNotice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span>{shownNotice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-4 cursor-pointer" aria-label="Закрыть">
            ✕
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 py-4 [@media(max-height:820px)]:pb-2 flex flex-col lg:flex-row gap-4 xl:gap-10 overflow-y-auto lg:overflow-hidden">
        <section className="w-full lg:w-[300px] xl:w-[327px] 2xl:w-[clamp(360px,21vw,430px)] shrink-0 min-h-0 flex flex-col gap-[10px]">


          <div className="flex flex-col gap-[10px] min-h-0 flex-1 lg:overflow-y-auto">
            {!isQueueLoading && items.length === 0 && (
              <div className="bg-white rounded-xl p-6 border border-neutral-200 text-center text-xs text-neutral-500">
                Нет заявок по выбранному фильтру
              </div>
            )}
            {items.map((item) => {
              const isSelected = activeId === item.id;
              const chip = item.status.code === 'done' || item.status.code === 'rejected'
                ? { label: item.status.label, tone: 'gray' as const }
                : remainingChip(item.planned_due_at);
              return (
                <button
                  type="button"
                  key={item.id}
                  id={`queue-item-${item.id}`}
                  aria-pressed={isSelected}
                  onClick={() => { setNotice(null); setSelectedId(item.id); }}
                  className={`w-full shrink-0 bg-white rounded-xl p-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 flex flex-col gap-3 cursor-pointer border transition-colors ${
                    isSelected
                      ? 'border-red-700 shadow-[0_1px_1px_rgba(0,0,0,0.05)]'
                      : 'border-neutral-200 hover:border-neutral-400'
                  }`}
                >
                  <span className="flex w-full items-center justify-between">
                    <span className={`px-2 py-0.5 rounded text-xs font-normal ${CHIP_TONE[chip.tone]}`}>
                      {chip.label}
                    </span>
                    <span className="text-xs text-neutral-600">{formatDateTime(item.detected_at)}</span>
                  </span>

                  <span className="flex w-full items-center gap-3">
                    <span className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 flex items-center justify-center text-neutral-400">
                      {thumbs[item.id]?.url ? (
                        <img
                          src={thumbs[item.id].url ?? ''}
                          alt=""
                          loading="lazy"
                          onError={() => setThumbs((prev) => ({ ...prev, [item.id]: { url: null, at: Date.now() } }))}
                          className="neo-photo"
                        />
                      ) : (
                        <CameraIcon className="w-5 h-5" />
                      )}
                    </span>
                    <span className="block min-w-0 flex-1 text-left">
                      <span className="flex items-center gap-2 text-sm text-neutral-600">
                        <span>ID {item.id}</span>
                        <span className="text-xs text-neutral-600">
                          {item.status.code === 'on_review' ? 'Новая' : ['done', 'rejected'].includes(item.status.code)
                            ? '' : item.status.label}
                        </span>
                      </span>
                      <span className="block text-sm text-[#131B2E] truncate leading-[22px]">{item.address ?? 'Адрес не определён'}</span>
                      <span className="block text-xs text-neutral-600 pt-0.5 truncate">
                        {DEFECT_CLASS_LABEL[item.defect_class]} яма · {item.street_group ? `Категория ${item.street_group}` : 'Без категории'}
                      </span>
                      <span className="block truncate text-xs text-neutral-600" title={item.contractor?.name}>
                        {item.contractor?.name ?? 'Без подрядчика'}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Как в макете: плашка «Показано 4 из 8» прижата к низу колонки */}
          <div className="mt-auto rounded-xl bg-white px-4 py-3 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
            <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={(value) => { setPage(value); setSelectedId(null); nextIndex.current = null; }} />
          </div>
        </section>

        <main className="flex-1 min-w-0 min-h-[320px] lg:min-h-0 overflow-y-auto bg-white border border-[#DAE2FD] rounded-2xl shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
          {current?.detail ? (
            <RequestCard
              key={[current.detail.id,current.detail.version].join(':')}
              detail={current.detail}
              events={current.events}
              onDecided={handleDecided}
              onRefresh={() => { setDetailTick(t => t+1); setQueueTick(t => t+1); }}
              onConflict={handleConflict}
              onError={(text) => setNotice({ type: 'error', text })}
            />
          ) : current?.error ? (
            <div className="h-full flex items-center justify-center text-sm text-neutral-600 p-6">
              Не удалось загрузить заявку: {current.error}
            </div>
          ) : isDetailLoading ? (
            <div className="h-full flex items-center justify-center">
              <Spinner className="w-5 h-5 animate-spin text-red-700" />
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center px-10">
              <Icon name="empty-tap" className="mb-4" />
              <h2 className="text-lg font-bold text-neutral-800">Выберите заявку из списка слева</h2>
              <p className="mt-2 max-w-[360px] text-xs font-light text-neutral-600">
                Нажмите на заявку из очереди, чтобы просмотреть фотофиксацию, параметры дефекта по ГОСТ и перевести в работу.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Карточка заявки с формой решения. Пересоздаётся (key) при смене заявки,
// поэтому начальные значения полей берутся прямо из detail.
// ---------------------------------------------------------------------------
interface RequestCardProps {
  detail: DispatcherRequestOut;
  events: EventOut[];
  onRefresh: () => void;
  onDecided: (id: number, text: string) => void;
  onConflict: (message: string) => void;
  onError: (text: string) => void;
}

function RequestCard({ detail, events, onRefresh, onDecided, onConflict, onError }: RequestCardProps) {
  const { streetGroups, contractors } = useReference();

  const [selectedClass, setSelectedClass] = useState<DefectClass>(detail.defect_class);
  const [selectedGroup, setSelectedGroup] = useState<StreetGroupCode | ''>(detail.street_group ?? '');
  const [selectedContractorId, setSelectedContractorId] = useState<number | ''>(detail.contractor?.id ?? '');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();
  function openPhoto(url: string) {
    setPreviewUrl(mediaUrl(url));
  }
  const [photoFailed, setPhotoFailed] = useState(false);
  const submitting = useRef(false);

  const canDecide = !detail.merged_into_id && ['on_review','needs_clarification'].includes(detail.status.code);
  const canAskClarification = detail.status.code === 'on_review';
  const remaining = remainingInfo(detail.planned_due_at);

  // Неактивных подрядчиков в выборе не показываем (кроме уже назначенного)
  const contractorOptions = contractors.filter((c) => c.is_active || c.id === detail.contractor?.id);

  const canAssign = detail.status.code === 'accepted' && !detail.contractor && !detail.merged_into_id;
  const originalNote = useRef('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<RejectReason | ''>('');
  const [candidate, setCandidate] = useState<DispatcherRequestOut | null>(null);
  const notesDialog = useRef<HTMLDialogElement>(null);
  const [saveError, setSaveError] = useState('');
  const [notes, setNotes] = useState<NoteOut[]>([]);
  const [notesError, setNotesError] = useState('');
  const [draft, setDraft] = useState('');
  useEffect(() => {
    let active = true;
    api.getRequestNotes(detail.id).then(data => {
      if (active) setNotes(rows => [...data, ...rows.filter(row => !data.some(n => n.id === row.id))]);
    })
      .catch(err => { if (active) setNotesError(errorText(err)); });
    return () => { active = false; };
  }, [detail.id]);

  async function perform(action: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    try { await action(); }
    catch (err) {
      if (err instanceof ApiError && err.status === 409) onConflict(err.message);
      else onError(errorText(err));
    } finally { submitting.current = false; setIsSubmitting(false); }
  }

  const forPlanning = selectedClass === 'small' && !rejecting;
  const planningComment = 'Отдельный ремонт не требуется. Маленькая яма будет учтена при планировании ремонта участка.';

  const handleDecision = async (to: Decision) => {
    if (!canDecide || submitting.current) return;
    setFormError(null);

    if (to === 'rejected') {
      if (forPlanning && (!detail.street_id || !selectedGroup)) {
        return setFormError('Для учёта ямы нужен участок дороги с известной группой улицы.');
      }
      if (!forPlanning && !reason) return setFormError('Выберите причину отклонения.');
      if (!forPlanning && !note.trim()) return setFormError('Для отклонения заявки укажите комментарий.');
    }
    if (to === 'accepted' && !selectedGroup) {
      return setFormError('Чтобы принять заявку, выберите группу улицы.');
    }

    submitting.current = true;
    setIsSubmitting(true);
    try {
      const result = await api.updateRequestStatus(detail.id, {
        to,
        version: detail.version,
        comment: note.trim() || (to === 'rejected' && forPlanning ? planningComment : undefined),
        reject_reason: to === 'rejected' ? (forPlanning ? 'small_pit' : reason || undefined) : undefined,
        defect_class: selectedClass !== detail.defect_class ? selectedClass : undefined,
        street_group: selectedGroup || undefined,
        contractor_id: to === 'accepted' && selectedContractorId !== '' && selectedContractorId !== detail.contractor?.id
          ? selectedContractorId : undefined,
      });
      if (to === 'rejected' && forPlanning) {
        onDecided(detail.id, 'Яма по заявке № ' + detail.id + ' учтена. Предложение появится при превышении порога на участке 100 м.');
        return;
      }
      onDecided(detail.id, `Заявка № ${detail.id} переведена в статус «${result.status.label}».`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        onConflict(err.message); // «заявку уже изменил другой диспетчер» и др. — текст с бэкенда
      } else {
        onError(errorText(err));
      }
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const statusColor = STATUS_COLOR[detail.status.code];

  return (
    <div className="p-4 xl:px-5 flex flex-col gap-3 [@media(max-height:820px)]:gap-1 [@media(max-height:820px)]:py-2 [@media(max-height:820px)]:px-3 [@media(max-height:820px)]:[&_.card-pad]:py-1">
      <div className="border-b border-[#DAE2FD] pb-1.5 flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium text-[#131B2E]">Карточка заявки ID {detail.id}</h2>
              <span className="rounded-xl px-2.5 py-0.5 text-xs font-medium text-white" style={{ backgroundColor: statusColor }}>
                {detail.status.label}
              </span>
            </div>
            <p className="text-xs font-light text-neutral-600">
              Подано {formatDateTime(detail.detected_at).replace(' ', ' в ')}
            </p>
          </div>
          <button type="button" className="neo-button neo-button-primary" aria-haspopup="dialog"
            onClick={() => notesDialog.current?.showModal()}>
            <Icon name="edit" className="size-4 brightness-0 invert" />
            Заметки
            <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-xs text-white">{notes.length}</span>
            {draft.trim() && <span className="size-2 rounded-full bg-white" aria-label="Есть черновик" />}
          </button>
        </div>
        {!canDecide && (
          <p className="text-xs text-amber-800">{canAssign ? 'Выберите подрядчика и сохраните назначение.' : detail.status.code === 'in_progress' && !detail.merged_into_id ? 'Сменить подрядчика можно в карточке на карте.' : 'Решение по этой заявке уже принято.'}</p>
        )}
        {detail.duplicate_of_id != null && (
          <div className="rounded-xl bg-amber-50 p-3 text-sm space-y-2">
            <p>Возможный дубликат заявки № {detail.duplicate_of_id}</p>
            <div className="flex flex-wrap gap-2">
              <button className="neo-button neo-button-secondary" disabled={isSubmitting}
                onClick={() => perform(async () => setCandidate(await api.getRequestById(detail.duplicate_of_id!)))}>
                Сравнить заявки
              </button>
              <button className="neo-button neo-button-secondary" disabled={isSubmitting}
                onClick={() => perform(async () => {
                  await api.removeDuplicateFlag(detail.id, detail.version);
                  onRefresh();
                })}>Не является дубликатом</button>
            </div>
            {candidate && <>
              <div className="grid grid-cols-2 gap-3">
                {[detail,candidate].map(r => <div key={r.id}>
                  <b>{r.id === detail.id ? 'Текущая' : 'Основная'} № {r.id}</b>
                  <button type="button" className="block w-full cursor-zoom-in" onClick={() => openPhoto(r.photo_before_url)}>
                    <img className="w-full h-36 object-contain bg-white rounded-lg" src={mediaUrl(r.photo_before_url)} alt={'Фото ' + r.id}/>
                  </button>
                  <p>{r.address || 'Без адреса'} · {DEFECT_CLASS_LABEL[r.defect_class]} яма</p>
                  <p>{r.location.lat.toFixed(5)}, {r.location.lon.toFixed(5)} · {r.status.label}</p>
                </div>)}
              </div>
              <details className="text-sm">
                <summary className="cursor-pointer">Подробности основной заявки № {candidate.id}</summary>
                <p>Поступила {formatDateTime(candidate.detected_at)} · Категория {candidate.street_group ?? 'не указана'}</p>
                <p>{candidate.contractor?.name ?? 'Подрядчик не назначен'}</p>
                <p>{candidate.citizen_comment || 'Комментариев нет'}</p>
              </details>
              <button className="neo-button neo-button-primary" disabled={isSubmitting}
                onClick={() => {
                  if (!window.confirm('Заявка № ' + detail.id + ' примет статус заявки № ' + candidate.id + '. Объединить?')) return;
                  void perform(async () => {
                    await api.mergeRequest(detail.id, candidate.id, detail.version);
                    onDecided(detail.id,'Заявки объединены');
                  });
                }}>Объединить с № {candidate.id}</button>
            </>}
          </div>
        )}
      </div>

      {previewUrl && <PhotoPreview src={previewUrl} alt="Фото дефекта полностью" onClose={() => setPreviewUrl(undefined)} />}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[min(44%,clamp(235px,calc(50vh-115px),405px))_minmax(0,1fr)] items-start">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="relative aspect-square w-full max-w-[405px] mx-auto overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100">
            {detail.photo_before_url && !photoFailed ? (
              <button type="button" onClick={() => openPhoto(detail.photo_before_url)}
                aria-label="Открыть фото полностью" className="absolute inset-0 cursor-zoom-in">
                <img src={mediaUrl(detail.photo_before_url)} alt="Фото дефекта"
                  onError={() => setPhotoFailed(true)} className="neo-photo" />
              </button>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-neutral-500">
                <ImageOffIcon className="h-10 w-10" />
                Фото временно отсутствует
              </div>
            )}
          </div>
          <div className="flex items-start gap-2 rounded-xl bg-neutral-100 px-3 py-2 text-sm">
            <Icon name="shield" className="mt-0.5 size-4 shrink-0 text-red-700" />
            <span>{canDecide ? (selectedClass === 'big' ? 'Рекомендуемый статус «Принято»' : 'Рекомендован плановый ремонт') : detail.status.label}</span>
          </div>
          {detail.applicant && <p className="text-xs text-neutral-600 break-words">
            Заявитель: {detail.applicant.phone} {detail.applicant.last_name} {detail.applicant.first_name}
          </p>}
        </div>
        <div className="grid content-start min-w-0 grid-cols-2 gap-x-3 gap-y-2.5 text-sm [@media(max-height:820px)]:gap-y-1.5">
          <div className="col-span-2 card-pad rounded-xl bg-neutral-100 px-3 py-2">
            <div className="text-neutral-600">Адрес дефекта</div>
            <div className="break-words">{detail.address ? 'г. Томск, ' + detail.address : 'Адрес не определён'}</div>
          </div>
            <FieldSelect
              label="Класс ямы"
              className="min-w-0"
              value={selectedClass}
              disabled={!canDecide || isSubmitting || rejecting}
              onChange={(v) => { setSelectedClass(v as DefectClass); setReason(''); setFormError(null); }}
            >
              <option value="big">Большая</option>
              <option value="small">Маленькая</option>
            </FieldSelect>
            <FieldSelect
              label="Группа улицы"
              className="min-w-0"
              value={selectedGroup}
              disabled={!canDecide || isSubmitting || rejecting}
              onChange={(v) => setSelectedGroup(v as StreetGroupCode | '')}
            >
              <option value="">Не выбрана</option>
              {streetGroups.map((g) => (
                <option key={g.code} value={g.code}>
                  Категория {g.code}
                </option>
              ))}
            </FieldSelect>
            <FieldSelect
              label="Подрядчик"
              className="min-w-0 col-span-2"
              value={selectedContractorId === '' ? '' : String(selectedContractorId)}
              disabled={(!canDecide && !canAssign) || isSubmitting || rejecting || (canDecide && forPlanning)}
              onChange={(v) => setSelectedContractorId(v === '' ? '' : Number(v))}
            >
              <option value="" disabled={!!detail.contractor}>Не назначен</option>
              {contractorOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </FieldSelect>
          <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-2 px-1">
            <div className="text-neutral-600">Срок устранения</div>
            <div className="text-xs text-red-700">{detail.planned_due_at ? formatDateTime(detail.planned_due_at) + (['done', 'rejected'].includes(detail.status.code) ? '' : ' (' + remaining.label + ')') : 'Не задан'}</div>
          </div>
      <div className="col-span-2 card-pad rounded-xl bg-neutral-100 px-3 py-2 text-sm break-words whitespace-pre-wrap">
            {detail.citizen_comment ? <><span className="font-medium">Комментарий заявителя: </span>{detail.citizen_comment}</>
              : <span className="text-neutral-600">Комментарий заявителя отсутствует</span>}
      </div>

        </div>
      </div>
      <div className="border-t border-neutral-200 pt-1.5">
          <h3 className="mb-1 flex items-center gap-2 text-sm">
            <Icon name="history" className="size-4 text-red-700" />История заявки
          </h3>
        {events.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {events.map((h) => (
              <li key={h.id} className="flex items-center gap-2 text-xs font-light">
                <span className="w-1.5 h-1.5 rounded-full bg-red-700 shrink-0" />
                <span className="text-neutral-800">{formatTime(h.created_at)}</span>
                <span className="text-neutral-600">
                  — {describeEvent(h)} · {h.actor}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-xs font-light text-neutral-500">История пока пуста</div>
        )}
      </div>

      <dialog ref={notesDialog} aria-labelledby="notes-heading"
        className="fixed inset-0 m-auto w-[min(94vw,540px)] max-h-[90dvh] rounded-2xl bg-white text-neutral-800 shadow-xl backdrop:bg-black/40">
        <div className="flex max-h-[90dvh] flex-col gap-4 p-5 text-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 id="notes-heading" className="text-lg font-bold">Внутренние заметки</h3>
              <p className="text-xs text-neutral-600">Заявка № {detail.id} · Видны только диспетчерам</p>
            </div>
            <button type="button" aria-label="Закрыть заметки" className="neo-button neo-button-secondary neo-button-icon"
              onClick={() => notesDialog.current?.close()}><CloseIcon className="size-5" /></button>
          </div>
          <div className="min-h-12 overflow-y-auto rounded-xl bg-neutral-100 px-4" aria-live="polite">
            {notesError && <p className="py-3 text-red-700" role="alert">{notesError}</p>}
            {!notesError && !notes.length && <p className="py-4 text-neutral-600">По этой заявке пока нет заметок.</p>}
            {notes.map(n => (
              <article key={n.id} className="border-b border-neutral-200 py-3 last:border-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <strong>{n.author.name}</strong>
                  <span className="text-xs text-neutral-600">{formatDateTime(n.created_at)}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words">{n.text}</p>
              </article>
            ))}
          </div>
          <div>
            <label htmlFor="dispatcher-draft" className="mb-1 flex justify-between font-medium">
              Новая заметка <span className="text-xs font-normal text-neutral-500">{draft.length} / 2000</span>
            </label>
            <textarea id="dispatcher-draft" value={draft} rows={5} maxLength={2000}
              placeholder="Что важно знать другим диспетчерам?"
              className="block min-h-[96px] max-h-[40dvh] w-full resize-y rounded-xl border border-neutral-300 p-3 focus:border-red-700 focus:outline-none"
              disabled={isSubmitting} onChange={e => setDraft(e.target.value)} />
            {saveError && <p className="mt-2 text-red-700" role="alert">{saveError}</p>}
          </div>
          <button type="button" className="neo-button neo-button-primary self-end" disabled={isSubmitting || !draft.trim()}
            onClick={() => perform(async () => {
              setSaveError('');
              try {
                const saved = await api.addRequestNote(detail.id, draft.trim());
                setNotes(rows => [saved, ...rows.filter(row => row.id !== saved.id)]);
                setDraft('');
                onRefresh();
              } catch (err) {
                setSaveError(errorText(err));
              }
            })}>Добавить заметку</button>
        </div>
      </dialog>

      {canAssign && <button className="neo-button neo-button-primary self-start"
        disabled={isSubmitting || !selectedContractorId || selectedContractorId === detail.contractor?.id}
        onClick={() => perform(async () => {
          await api.setRequestContractor(detail.id, Number(selectedContractorId), detail.version);
          onDecided(detail.id,'Назначение сохранено для заявки № ' + detail.id);
        })}>Назначить подрядчика</button>}

      {canDecide && <>
      {rejecting && (
        <FieldSelect label="Причина отклонения" value={reason} disabled={isSubmitting}
          onChange={v => { setReason(v as RejectReason); setFormError(null); }}>
          <option value="" disabled>Выберите причину</option>
          <option value="not_a_pit">На фото нет ямы</option>
          <option value="duplicate">Повторная заявка</option>
          <option value="other">Другая причина</option>
        </FieldSelect>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="decision-note" className="flex justify-between items-center text-sm text-neutral-800">
          {rejecting ? 'Комментарий к отклонению (обязательно)' : 'Комментарий диспетчера'}
          <span className="text-xs text-neutral-500">{note.length} / 2000</span>
        </label>
        <textarea
          id="decision-note"
          value={note}
          maxLength={2000}
          rows={4}
          disabled={isSubmitting}
          onChange={(e) => setNote(e.target.value)}
          placeholder={rejecting ? 'Объясните заявителю причину отклонения' : forPlanning ? planningComment : 'Добавьте комментарий к решению'}
          className="min-h-20 h-[clamp(80px,calc(35vh-190px),180px)] w-full resize-y rounded-xl border border-neutral-400 bg-white px-3 py-2 text-sm leading-5 outline-none placeholder:text-neutral-500 focus:border-red-700 focus:ring-1 focus:ring-red-700"
        />
      </div>

      {rejecting && selectedClass === 'small' && (
        <p role="status" className="text-xs text-red-700">
          Яма не попадёт в расчёт. Чтобы учесть её, нажмите «Отмена», затем «Учесть для планового ремонта».
        </p>
      )}
      {forPlanning && <p className="text-xs text-neutral-600">Яма будет учтена на участке 100 м. Заявитель увидит статус «Отклонено» с пояснением.</p>}
      {formError && <div className="text-xs text-red-700">{formError}</div>}

      <div className="border-t border-[#DAE2FD] pt-2 flex flex-wrap items-center justify-center gap-2 max-xl:[&>button]:px-2">
        {rejecting ? <>
          <button type="button" className="neo-button neo-button-secondary" disabled={isSubmitting}
            onClick={() => { setRejecting(false); setNote(originalNote.current); setReason(''); setFormError(null); }}>Отмена</button>
          <button type="button" className="neo-button neo-button-primary"
            disabled={isSubmitting || !reason || !note.trim()} onClick={() => handleDecision('rejected')}>
            Подтвердить отклонение
          </button>
        </> : <>
        <button
          type="button"
          disabled={isSubmitting || !canDecide}
          onClick={() => handleDecision(forPlanning ? 'rejected' : 'accepted')}
          className="neo-button neo-button-primary"
        >
          {forPlanning ? 'Учесть для планового ремонта' : 'Подтвердить статус “Принято”'}
        </button>
        <button
          type="button"
          disabled={isSubmitting || !canAskClarification}
          onClick={() => handleDecision('needs_clarification')}
          className="neo-button neo-button-secondary !bg-neutral-500 !text-white hover:!bg-neutral-600"
        >
          Запросить уточнение
        </button>
        <button
          type="button"
          disabled={isSubmitting || !canDecide}
          onClick={() => { originalNote.current = note; setFormError(null); setRejecting(true); }}
          className="neo-button neo-button-secondary text-red-700"
        >
          {forPlanning ? 'Отклонить без учёта' : 'Отклонить заявку'}
        </button>
        </>}
      </div>
      </>}
    </div>
  );
}

// Поле-список по макету: подпись 14 px, рамка #9E9E9E, радиус 12, шеврон справа
function FieldSelect({
  label,
  value,
  onChange,
  disabled,
  className = '',
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="text-sm text-neutral-600">{label}</span>
      <Dropdown
        value={value}
        disabled={disabled}
        onChange={onChange}
        ariaLabel={label}
        wrapperClassName="relative block w-full"
        className="h-10 [@media(max-height:820px)]:h-9 rounded-xl border border-neutral-400 bg-white pl-[15px] pr-3 text-sm text-neutral-800/80 shadow-[0_2px_2px_rgba(0,0,0,0.04)] hover:border-neutral-600 disabled:bg-neutral-100"
      >
        {children}
      </Dropdown>
    </label>
  );
}
