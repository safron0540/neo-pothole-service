import { PageHeader } from '../../components/PageHeader';
import { useState, useMemo, useRef, useEffect } from 'react';
import { MapContainer, TileLayer, Polyline, AttributionControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Pagination } from '../../components/Pagination';
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../../data/mapTiles';
import { formatDate, formatDateTime, formatDayTime } from '../../utils/format';
import { api, mediaUrl } from '../../api';
import { useReference } from '../../data/useReference';
import { Dropdown } from '../../components/Dropdown';
import { PhotoPreview } from '../../components/PhotoPreview';
import type { PlannedRepairDetail, PlannedRepairOut, StreetGroupCode } from '../../api';

import { Icon } from '../../components/Icon';
import { MinusIcon, PlusIcon } from '../../components/UiIcons';
type CategoryKey = 'AB' | 'V' | 'G' | 'DE';

interface PlannedProposal {
  source: PlannedRepairOut;
  id: string;
  street: string;
  district: string;
  coords: string;
  center: [number, number];
  segmentCoords: [number, number][]; // кусок самой улицы с бэкенда, поэтому лежит на дороге
  group: string;
  categoryKey: CategoryKey;
  actualPits: number;
  limitPits: number;
  createdAt: string; // ISO: по нему сортируем, от новых к старым
}

const GROUP_CATEGORY: Record<StreetGroupCode, CategoryKey> = { А: 'AB', Б: 'AB', В: 'V', Г: 'G', Д: 'DE', Е: 'DE' };

const toProposal = (p: PlannedRepairOut): PlannedProposal => ({
  source: p,
  id: String(p.id),
  street: p.street.name,
  district: p.district?.name ?? 'Район не указан',
  coords: `${p.center.lat.toFixed(4)}° N, ${p.center.lon.toFixed(4)}° E`,
  center: [p.center.lat, p.center.lon],
  segmentCoords: p.segment.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]),
  group: p.street_group ? `Группа ${p.street_group}` : 'Группа не указана',
  categoryKey: p.street_group ? GROUP_CATEGORY[p.street_group] : 'DE',
  actualPits: p.completed_pits ?? p.pits_count,
  limitPits: p.threshold,
  createdAt: p.created_at,
});

const CATEGORY_TABS: { key: 'all' | CategoryKey; label: string }[] = [
  { key: 'all', label: 'Все' },
  { key: 'AB', label: 'Магистральные А–Б' },
  { key: 'V', label: 'Районные В' },
  { key: 'G', label: 'Местные Г' },
  { key: 'DE', label: 'Проезды Д–Е' },
];

const pitsWord = (n: number) => {
  const a = n % 100;
  const b = n % 10;
  if (a > 10 && a < 20) return 'ям';
  if (b > 1 && b < 5) return 'ямы';
  if (b === 1) return 'яма';
  return 'ям';
};


// Кнопки масштаба карты («+» и «−», 32×32, как в макете «Веб/План»)
function ZoomButtons() {
  const map = useMap();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // клики по кнопкам не должны двигать карту
    if (ref.current) L.DomEvent.disableClickPropagation(ref.current);
  }, []);

  const btn =
    'flex h-8 w-8 items-center justify-center rounded-lg bg-white text-neutral-800 shadow-[0_1px_1px_rgba(0,0,0,0.05)] hover:bg-neutral-100 cursor-pointer transition-colors';
  return (
    <div ref={ref} className="absolute bottom-3 right-3 z-[1000] flex items-center gap-1.5">
      <button type="button" aria-label="Приблизить" onClick={() => map.zoomIn()} className={btn}>
        <PlusIcon className="h-3.5 w-3.5" />
      </button>
      <button type="button" aria-label="Отдалить" onClick={() => map.zoomOut()} className={btn}>
        <MinusIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function RequestRow({ request }: { request: PlannedRepairDetail['requests'][number] }) {
  const [expanded, setExpanded] = useState(false);
  const [comment, setComment] = useState<string | null>();
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!expanded || comment !== undefined) return;
    let active = true;
    api.getRequestById(request.id)
      .then(data => { if (active) setComment(data.citizen_comment?.trim() || null); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [expanded, comment, request.id]);

  return (
    <li>
      <button type="button" aria-expanded={expanded}
        onClick={() => { setError(false); setExpanded(!expanded); }}
        className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-3 text-left text-sm hover:bg-neutral-50">
        <span className="shrink-0 font-bold">№ {request.id}</span>
        <span className="min-w-0 flex-1 break-words">{request.address || 'Адрес не определён'}</span>
        <span className="shrink-0 text-xs text-neutral-600">{formatDate(request.detected_at)}</span>
        <Icon name="chevron-right" className={expanded ? 'size-3 rotate-90' : 'size-3'} />
      </button>
      {expanded && (
        <div className="mb-3 rounded-xl bg-neutral-100 p-3 text-sm">
          <div className="mb-2 flex flex-wrap gap-x-3 text-xs text-neutral-600">
            <span>{request.defect_class === 'small' ? 'Маленькая яма' : 'Большая яма'}</span>
            <span>Статус заявки «{request.status.label}»</span>
            <span>Подана {formatDateTime(request.detected_at)}</span>
          </div>
          <p className="font-bold">Комментарий заявителя</p>
          <p aria-live="polite" className="mt-1 whitespace-pre-wrap break-words">
            {error ? 'Не удалось загрузить комментарий. Раскройте заявку повторно.'
              : comment === undefined ? 'Загрузка…' : comment || 'Заявитель не оставил комментарий.'}
          </p>
        </div>
      )}
    </li>
  );
}

const STATES = { all: 'Все участки', open: 'Предложения', work: 'В работе', late: 'Просроченные', done: 'Выполненные' };
type State = keyof typeof STATES;
const SORTS = { date: 'Сначала новые', due: 'По сроку', pits: 'По числу ям', group: 'По категории', contractor: 'По подрядчику' };
type Sort = keyof typeof SORTS;
const overdue = (p: PlannedRepairOut) => (p.status === 'open' || p.status === 'planned') && !!p.due_at && Date.parse(p.due_at) < Date.now();
const stateOf = (p: PlannedRepairOut) => p.status === 'open' ? 'open' : p.status === 'done' ? 'done' : 'work';

function AssignPlan({ suggestedId, submit, busy }: {
  suggestedId: number | null;
  submit: (id: number) => void;
  busy: boolean;
}) {
  const { contractors } = useReference();
  const [choice, setChoice] = useState<string | null>(null);
  const active = contractors.filter(c => c.is_active);
  const suggested = active.find(c => c.id === suggestedId);
  const org = choice ?? (suggested ? String(suggested.id) : '');
  return (
    <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-auto">
          <div className="mb-1 text-xs text-neutral-600">Подрядчик
            {suggested && org === String(suggested.id) && <span className="ml-2 text-neutral-500">· По зоне участка</span>}
          </div>
          <Dropdown ariaLabel="Подрядчик для участка" value={org} onChange={setChoice}
            className="h-10 rounded-xl border border-neutral-200 bg-white px-3 text-sm">
            <option value="">Выберите организацию</option>
            {active.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Dropdown>
        </div>
        <button className="neo-button neo-button-primary h-10" disabled={busy || !org}
          onClick={() => submit(Number(org))}>Передать в работу</button>
    </div>
  );
}

export default function PlannedRepairPage() {
  const [state, setState] = useState<State>('all');
  const [sort, setSort] = useState<Sort>('date');
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [photo, setPhoto] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | CategoryKey>('all');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 3; // как в макете: «Показано 3 из 18»
  const [proposals, setProposals] = useState<PlannedProposal[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setIsLoading(true);
      setLoadError(null);
      const loadPage = async (status: 'open' | 'planned' | 'done') => {
        const rows: PlannedProposal[] = [];
        while (!cancelled) {
          const paging = { limit: 200, offset: rows.length };
          const batch = await api.getPlannedRepairs({ ...paging, status });
          rows.push(...batch.items.map(toProposal));
          if (!batch.items.length || rows.length >= batch.total) break;
        }
        return rows;
      };
      const rows = (await Promise.all([loadPage('open'), loadPage('planned'), loadPage('done')])).flat();
      if (!cancelled) setProposals(rows);
    }
    load().catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Ошибка загрузки'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [tick]);

  const sortedProposals = useMemo(() => proposals.filter(({source}) =>
    state === 'all' || (state === 'late' ? overdue(source) : state === stateOf(source))
  ).sort((a,b) => {
    const byDate = Date.parse(b.createdAt) - Date.parse(a.createdAt) || Number(b.id) - Number(a.id);
    if (sort === 'pits') return b.actualPits - a.actualPits || byDate;
    if (sort === 'group') return a.group.localeCompare(b.group, 'ru') || byDate;
    if (sort === 'contractor') return (a.source.contractor?.name ?? 'яя').localeCompare(b.source.contractor?.name ?? 'яя', 'ru') || byDate;
    if (sort === 'due') return (a.source.due_at ? Date.parse(a.source.due_at) : Infinity) -
      (b.source.due_at ? Date.parse(b.source.due_at) : Infinity) || byDate;
    return byDate;
  }), [proposals, state, sort]);

  // Счётчики вкладок считаем по данным, а не пишем числами
  const tabs = useMemo(
    () =>
      CATEGORY_TABS.map((tab) => ({
        ...tab,
        count: tab.key === 'all' ? sortedProposals.length : sortedProposals.filter((p) => p.categoryKey === tab.key).length,
      })),
    [sortedProposals]
  );

  const filteredList = useMemo(() => {
    if (selectedCategory === 'all') return sortedProposals;
    return sortedProposals.filter((item) => item.categoryKey === selectedCategory);
  }, [selectedCategory, sortedProposals]);

  const pagedList = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredList.slice(start, start + PAGE_SIZE);
  }, [filteredList, page]);

  const [selectedItem, setSelectedItem] = useState<PlannedProposal | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Заявки участка — по клику на участок (GET /planned-repairs/{id})
  const [detail, setDetail] = useState<PlannedRepairDetail | null>(null);
  const selection = useRef(0);
  const select = (item: PlannedProposal) => {
    const seq = ++selection.current;
    setSelectedItem(item);
    setMessage('');
    setDetail(null);
    setNotice(null);
    api
      .getPlannedRepair(Number(item.id))
      .then(data => { if (seq === selection.current) setDetail(data); })
      .catch(() => {
        if (seq === selection.current) setNotice('Не удалось получить данные участка. Выберите его повторно.');
      });
  };
  const shownDetail = detail && String(detail.id) === selectedItem?.id ? detail : null;

  const resetSelection = () => {
    selection.current++;
    setSelectedItem(null); setDetail(null); setNotice(null); setPage(1); setMessage('');
  };
  const submit = async (org: number) => {
    if (!selectedItem || busy) return;
    const id = Number(selectedItem.id);
    setBusy(true);
    setMessage('');
    try {
      await api.decidePlannedRepair(id, 'plan', undefined, org);
      resetSelection();
      setMessage('Участок передан подрядчику.');
      setTick(t => t + 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally { setBusy(false); }
  };
  const plan = shownDetail ?? selectedItem?.source;
  const actual = shownDetail?.completed_pits ?? shownDetail?.pits_count ?? selectedItem?.actualPits ?? 0;
  const limit = shownDetail?.threshold ?? selectedItem?.limitPits ?? 0;

  // Макет «Веб/План»: поля 24, две колонки 5/7 с зазором 16, карточки без прокрутки — по 3 на страницу
  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-neutral-100 text-neutral-800 antialiased">
      <div className="page-inset pb-4 flex flex-col gap-4">
        <PageHeader title="Плановый ремонт" subtitle={'Участки по 100 м с превышением порога маленьких ям'} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Dropdown ariaLabel="Статус участка" value={state} wrapperClassName="w-48"
              className="neo-button neo-button-primary w-full [&>svg]:!text-white"
              onChange={v => { resetSelection(); setState(v as State); setSelectedCategory('all'); }}>
              {Object.entries(STATES)
                .map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </Dropdown>
            <Dropdown ariaLabel="Сортировка участков" value={sort} wrapperClassName="w-48"
              className="neo-button neo-button-secondary w-full"
              onChange={v => { resetSelection(); setSort(v as Sort); }}>
              {Object.entries(SORTS)
                .map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </Dropdown>
          </div>
        <div role="group" aria-label="Категории дорог" className="neo-tabs">
          {tabs.map((tab) => {
            const isActive = selectedCategory === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  if (tab.key === selectedCategory) return;
                  selection.current++;
                  setSelectedItem(null); setDetail(null); setNotice(null);
                  setSelectedCategory(tab.key);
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

        </div>
        {message && <div role="status" className="rounded-xl bg-white px-4 py-3 text-sm">{message}</div>}
        {photo && <PhotoPreview src={photo} alt="Участок после ремонта" onClose={() => setPhoto('')} />}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className="lg:col-span-5 flex flex-col gap-3">
            {loadError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
                Не удалось загрузить предложения: {loadError}
              </div>
            )}
            {!isLoading && !loadError && filteredList.length === 0 && (
              <div className="rounded-xl bg-white px-4 py-6 text-center text-sm text-neutral-600">Нет участков по выбранному фильтру</div>
            )}
            <div className="flex items-center gap-2 px-1">
              <span className="section-label">Очередь участков</span>
              <span className="flex h-5 items-center justify-center rounded-full bg-[#FFDAD4] px-2 text-xs font-bold text-[#9F0E00]">
                {filteredList.length}
              </span>
            </div>

            <div className="flex flex-col gap-3">
              {pagedList.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const heavy = item.actualPits / item.limitPits >= 2;
                return (
                  <div
                    key={item.id}
                    onClick={() => select(item)}
                    className={`flex flex-col gap-[5px] rounded-xl border bg-white p-4 cursor-pointer shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors ${
                      isSelected ? 'border-red-700' : 'border-neutral-200 hover:border-neutral-400'
                    }`}
                  >
                    <div>
                      <span className="inline-block rounded bg-neutral-100 px-2 py-0.5 text-xs font-bold text-[#131B2E]">
                        {item.group}
                      </span>
                    </div>

                    <div className="flex flex-col gap-[1.5px]">
                      <h3 className="block-title">{item.street} · № {item.id}</h3>
                      {item.source.contractor && <span className="text-sm">{item.source.contractor.name}</span>}
                      <div className="flex items-center gap-1 text-xs font-light text-[#5B403B]">
                        <Icon name="map-pin" className="h-3 w-3 shrink-0 text-red-700" />
                        <span className="truncate">{item.district}</span>
                      </div>
                    </div>

                    {/* Две равные колонки: «Порог группы» начинается от центра блока */}
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-neutral-100 px-[10px] pb-[10px] pt-[14px]">
                      <div>
                        <div className="text-xs font-bold text-neutral-600">{item.source.status === 'done' ? 'До ремонта' : 'Фактически'}</div>
                        <div className={`pt-0.5 text-sm font-bold leading-5 ${heavy ? 'text-[#9F0E00]' : 'text-[#9E4123]'}`}>
                          {item.source.status === 'done' && item.source.completed_pits == null ? 'Нет данных' : <>{item.actualPits} {pitsWord(item.actualPits)} / 100 м</>}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs font-bold text-neutral-600">Порог группы</div>
                        <div className="pt-0.5 text-sm font-normal leading-5 text-[#131B2E]">
                          {item.limitPits} {pitsWord(item.limitPits)} / 100 м
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-3">
                      <div className="flex items-center gap-1.5 text-xs text-neutral-600">
                        <span className="h-1.5 w-1.5 rounded-full bg-neutral-600" />
                        <span className={overdue(item.source) ? 'font-bold text-red-700' : 'font-bold'}>
                          {overdue(item.source) ? 'Просрочено' : ({open:'Предложение', work:'В работе', done:'Выполнено'})[stateOf(item.source)]}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-neutral-600">{item.source.due_at ? 'До ' + formatDateTime(item.source.due_at) : formatDayTime(item.createdAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl bg-white px-4 py-3 shadow-[0_1px_1px_rgba(0,0,0,0.05)]">
              <Pagination currentPage={page} totalItems={filteredList.length} pageSize={PAGE_SIZE} onPageChange={p => { resetSelection(); setPage(p); }} />
            </div>
          </section>

          <main className="lg:col-span-7 overflow-hidden rounded-2xl border border-[rgba(218,226,253,0.5)] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            {selectedItem ? (
              <article key={selectedItem.id} className="min-w-0">
                <header className="flex flex-wrap items-start justify-between gap-2 px-5 py-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="page-title">{selectedItem.street}</h2>
                      <span className="rounded-md bg-red-50 px-2 py-1 text-xs font-bold text-red-800">{selectedItem.group}</span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-600">
                      <Icon name="map-pin" className="h-4 w-3 text-red-700" />
                      {selectedItem.district}
                    </p>
                  </div>
                  <div className="text-sm text-neutral-600 sm:text-right">
                    <div>Предложение № {selectedItem.id}</div>
                    <div className="mt-1 text-xs">Создано {formatDate(selectedItem.createdAt)}</div>
                  </div>
                </header>

                <div className="relative isolate h-[clamp(190px,26vh,270px)] w-full bg-neutral-100">
                  <div className="pointer-events-none absolute left-3 top-3 z-[1000] flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs shadow-sm">
                    <span className="h-1 w-5 rounded-full bg-red-700" />
                    Участок 100 м
                  </div>
                  <MapContainer
                    key={selectedItem.id}
                    bounds={L.latLngBounds(selectedItem.segmentCoords).pad(0.7)}
                    maxZoom={18}
                    className="h-full w-full"
                    zoomControl={false}
                    attributionControl={false}
                  >
                    <TileLayer url={MAP_TILE_URL} attribution={MAP_ATTRIBUTION} />
                    <AttributionControl prefix={false} position="bottomleft" />
                    <Polyline positions={selectedItem.segmentCoords} pathOptions={{ color: '#D93025', weight: 6, opacity: 0.9 }} />
                    <ZoomButtons />
                  </MapContainer>
                </div>

                <div className="px-5 pb-3 pt-2">
                  <div className="mb-3 text-xs text-neutral-600">Центр участка · {selectedItem.coords}</div>
                  {plan && (
                    <div className="mb-4 space-y-2 rounded-xl border border-neutral-200 p-3 text-sm">
                      {plan.contractor && <p className="font-bold">{plan.contractor.name}</p>}
                      {plan.due_at && (
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                          <span className="text-neutral-600">Норматив — {Math.round((Date.parse(plan.due_at) - Date.parse(plan.created_at)) / 86400000)} сут.</span>
                          <span className={overdue(plan) ? 'font-bold text-red-700' : 'font-bold'}>
                            {overdue(plan) ? 'Просрочено · ' : ''}Срок — {formatDateTime(plan.due_at)}
                          </span>
                        </div>
                      )}
                      {plan.status === 'done' ? <>
                        <p>Выполнено {formatDateTime(plan.decided_at)}</p>
                        {plan.photo_after_url && <button className="neo-button neo-button-secondary"
                          onClick={() => setPhoto(mediaUrl(plan.photo_after_url!) ?? '')}>Фото после ремонта</button>}
                      </> : plan.contractor ? <p>В работе у подрядчика</p> : shownDetail ?
                        <AssignPlan key={shownDetail.id} suggestedId={shownDetail.suggested_contractor_id} busy={busy} submit={submit} /> : <p>Загрузка участка…</p>}
                    </div>
                  )}
                  {(plan?.status !== 'done' || plan.completed_pits != null) && <dl className="grid w-full max-w-md grid-cols-3 divide-x divide-neutral-200 rounded-xl bg-neutral-100 py-3">
                    <div className="px-3">
                      <dt className="text-xs text-neutral-600">{plan?.status === 'done' ? 'До ремонта' : 'Ям на 100 м'}</dt>
                      <dd className="mt-1 text-xl font-bold">{actual}</dd>
                    </div>
                    <div className="px-3">
                      <dt className="text-xs text-neutral-600">Порог группы</dt>
                      <dd className="mt-1 text-xl font-bold">{limit}</dd>
                    </div>
                    <div className="px-3">
                      <dt className="text-xs text-neutral-600">Превышение</dt>
                      <dd className="mt-1 text-xl font-bold text-red-700">{actual > limit ? '+' : ''}{Math.max(0, actual - limit)}</dd>
                    </div>
                  </dl>}
                  {plan?.status !== 'done' && <>
                  <div className="mt-4 flex items-center gap-2">
                    <h3 className="block-title">Заявки на участке</h3>
                    {shownDetail && <span className="rounded-md bg-neutral-100 px-2 text-sm font-bold">{shownDetail.requests.length}</span>}
                  </div>
                  {notice ? (
                    <div role="alert" className="mt-2 text-sm text-red-700">
                      {notice} <button type="button" className="cursor-pointer underline" onClick={() => select(selectedItem)}>Повторить</button>
                    </div>
                  ) : !shownDetail ? (
                    <p role="status" className="py-3 text-sm text-neutral-600">Загрузка заявок…</p>
                  ) : shownDetail.requests.length ? (
                    <ul className="mt-2 max-h-72 divide-y divide-neutral-200 overflow-y-auto border-t border-neutral-200">
                      {shownDetail.requests.map(request => <RequestRow key={request.id} request={request} />)}
                    </ul>
                  ) : <p className="py-3 text-sm text-neutral-600">На участке нет учтённых заявок.</p>}
                  </>}
                </div>
              </article>
            ) : (
              <div className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
                <Icon name="empty-tap-plan" className="-mb-2" />
                <h3 className="text-lg font-bold text-neutral-800">Выберите участок из списка слева</h3>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
