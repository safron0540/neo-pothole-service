import { useState, useMemo, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, GeoJSON, Tooltip, AttributionControl, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import type { Layer } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api, mediaUrl, ApiError } from '../../api';
import type {
  DefectClass,
  DispatcherRequestOut,
  HeatDetail,
  HeatFeature,
  HeatLevel,
  HeatmapOut,
  MapPoint,
  StatusCode,
  StreetGroupCode,
} from '../../api';
import {
  DEFECT_CLASS_LABEL,
  STATUS_CODES,
  STATUS_COLOR,
  STATUS_LABEL,
  contractorColor,
  statusLabel,
} from '../../data/reference';
import { useReference } from '../../data/useReference';
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../../data/mapTiles';
import { SelectBox } from '../../components/SelectBox';
import { Icon } from '../../components/Icon';
import { MapZoom } from '../../components/MapZoom';
import { formatDateTime, deadlineBadge } from '../../utils/format';
import { CameraIcon, Spinner } from '../../components/UiIcons';
const MAP_FILTER_STYLE =
  '!rounded-xl !px-2 !py-0 !border-transparent !bg-[var(--color-primary)] !text-white hover:!bg-[var(--color-primary-hover)] [&>svg]:!text-white';

const PERIODS: { value: string; label: string; days?: number }[] = [
  { value: 'Все', label: 'Период' },
  { value: 'week', label: 'За неделю', days: 7 },
  { value: 'month', label: 'За месяц', days: 30 },
  { value: 'quarter', label: 'За квартал', days: 90 },
];

// Маркер растёт с приближением. Белая кайма и тёмное кольцо вокруг — чтобы точка была
// видна на любой подложке, в том числе серая «На проверке» и зелёная «Выполнено»
const markerSize = (zoom: number) =>
  zoom <= 12 ? 13 : zoom <= 13 ? 15 : zoom <= 15 ? 17 : zoom <= 17 ? 21 : 25;

const createColorMarker = (color: string, size = 18) =>
  L.divIcon({
    className: 'custom-map-pin',
    html: `<div style="background-color:${color};width:${size}px;height:${size}px;border-radius:50%;border:${size > 15 ? 3 : 2}px solid white;box-shadow:0 0 0 1.5px rgba(0,0,0,0.55),0 2px 6px rgba(0,0,0,0.35);"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });

interface Filters {
  status: StatusCode[]; // пусто — все статусы; можно выбрать несколько
  districtId: string;
  streetGroup: StreetGroupCode | 'Все';
  defectClass: DefectClass | 'Все';
  contractorId: string;
  period: string;
}

const DEFAULT_FILTERS: Filters = {
  status: [],
  districtId: 'Все',
  streetGroup: 'Все',
  defectClass: 'Все',
  contractorId: 'Все',
  period: 'Все',
};

const detectedFrom = (period: string): string | undefined => {
  const days = PERIODS.find((p) => p.value === period)?.days;
  return days ? new Date(Date.now() - days * 864e5).toISOString() : undefined;
};

// Видимая область карты → bbox «запад,юг,восток,север» (формат Leaflet, как ждёт контракт) и zoom
interface View {
  bbox: string;
  zoom: number;
}

function BoundsWatcher({ onChange }: { onChange: (view: View) => void }) {
  const map = useMapEvents({
    moveend: () => onChange({ bbox: map.getBounds().toBBoxString(), zoom: map.getZoom() }),
  });
  useEffect(() => {
    map.whenReady(() => onChange({ bbox: map.getBounds().toBBoxString(), zoom: map.getZoom() }));
  }, [map, onChange]);
  return null;
}

// ---------- Тепловая карта по дорогам ----------
// Бэкенд режет дорогу на короткие кусочки и считает у каждого «ям на 100 м» с плавным
// затуханием от ямы. Цвет — непрерывный по этому числу (пороги уровней 2 / 4 / 7 те же,
// что у бэкенда), слабое тепло полупрозрачное: линия сходит на нет, а не обрывается.
const HEAT_STOPS: [number, [number, number, number]][] = [
  [0, [253, 230, 138]], // бледно-жёлтый
  [1, [242, 183, 5]], // жёлтый
  [2, [240, 138, 36]], // оранжевый
  [4, [217, 48, 37]], // красный
  [7, [127, 29, 29]], // тёмно-красный
];

const heatColor = (value: number) => {
  const v = Math.max(0, value);
  const upper = HEAT_STOPS.findIndex(([bound]) => v <= bound);
  if (upper === -1) return 'rgb(127, 29, 29)';
  if (upper === 0) return 'rgb(253, 230, 138)';
  const [b0, c0] = HEAT_STOPS[upper - 1];
  const [b1, c1] = HEAT_STOPS[upper];
  const t = (v - b0) / (b1 - b0);
  const mix = c0.map((c, i) => Math.round(c + (c1[i] - c) * t));
  return `rgb(${mix.join(', ')})`;
};
const heatOpacity = (value: number) => 0.35 + 0.6 * Math.min(value / 2.5, 1);

const HEAT_GRADIENT = `linear-gradient(to right, ${[0, 1, 2, 3, 4, 5.5, 7].map(heatColor).join(', ')})`;
const LEVEL_LABEL: Record<HeatLevel, string> = {
  low: 'мало ям',
  medium: 'заметно',
  high: 'много',
  critical: 'очень много',
};
const DETAIL_LABEL: Record<HeatDetail, string> = {
  street: 'улицы целиком',
  piece: 'отрезки улиц',
  segment: 'участки по 100 м',
};
// Толщина линии растёт с приближением: издалека тонкие улицы, вблизи — широкие участки
const lineWeight = (zoom: number) => (zoom <= 12 ? 4 : zoom <= 15 ? 6 : 10);

type GeoData = React.ComponentProps<typeof GeoJSON>['data'];

function RoadHeatLayer({ heat, zoom }: { heat: HeatmapOut; zoom: number }) {
  const style = (feature?: { properties?: HeatFeature['properties'] }) => {
    const value = feature?.properties?.per_100m ?? 0;
    return {
      color: heatColor(value),
      weight: lineWeight(zoom),
      opacity: heatOpacity(value),
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
    };
  };
  const onEachFeature = (feature: { properties: HeatFeature['properties'] }, layer: Layer) => {
    const p = feature.properties;
    layer.bindTooltip(
      `<b>${p.street}</b><br/>${LEVEL_LABEL[p.level]}: ≈ ${p.per_100m} ям на 100 м<br/>рядом ям: ${p.count}`,
      { sticky: true }
    );
  };
  // react-leaflet не перерисовывает GeoJSON при смене data — меняем key
  const key = `${heat.detail}-${zoom}-${heat.features.length}-${heat.features.map((f) => f.properties.count).join('.')}`;
  return (
    <GeoJSON
      key={key}
      data={heat as unknown as GeoData}
      style={style as never}
      onEachFeature={onEachFeature as never}
    />
  );
}

// ---------- Группировка маркеров при отдалении ----------
// Точки, попавшие в одну клетку экрана, рисуются одним кружком с числом. Клетка мельчает
// с приближением, поэтому кружки распадаются постепенно. На самом крупном масштабе ямы
// в одном месте (например, дубликаты) раскладываются по кругу, чтобы не прятаться друг под другом.
const MAX_ZOOM = 19;
const clusterCell = (zoom: number) => (zoom <= 15 ? 56 : zoom <= 17 ? 36 : 24);

const clusterIcon = (count: number, color: string) => {
  const size = count < 10 ? 28 : count < 100 ? 36 : 44;
  return L.divIcon({
    className: 'map-cluster',
    html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;border:3px solid rgba(255,255,255,0.85);box-shadow:0 2px 8px rgba(0,0,0,0.35);">${count}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
};

function ClusteredMarkers({
  points,
  zoom,
  onOpen,
}: {
  points: MapPoint[];
  zoom: number;
  onOpen: (point: MapPoint) => void;
}) {
  const map = useMap();
  const size = markerSize(zoom);
  // Группы считаются по расстоянию на экране, а не по клеткам сетки: соседние точки
  // из разных клеток иначе перекрывают друг друга и на них не нажать.
  const groups = useMemo(() => {
    const items = points.map((p) => ({ p, xy: map.project([p.lat, p.lon], zoom) }));
    if (zoom >= MAX_ZOOM) {
      // Максимальное приближение: в одну группу — все, кто перекрывается хотя бы с одним
      // соседом (цепочкой), потом группа раскладывается по кругу
      const reach = size + 4;
      const parent = items.map((_, i) => i);
      const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      const grid = new Map<string, number[]>();
      const cellOf = (x: number, y: number) => `${Math.floor(x / reach)}:${Math.floor(y / reach)}`;
      items.forEach(({ xy }, i) => {
        const cx = Math.floor(xy.x / reach);
        const cy = Math.floor(xy.y / reach);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const j of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
              if (items[j].xy.distanceTo(xy) < reach) parent[find(i)] = find(j);
            }
          }
        }
        const key = cellOf(xy.x, xy.y);
        grid.set(key, [...(grid.get(key) ?? []), i]);
      });
      const byRoot = new Map<number, MapPoint[]>();
      items.forEach(({ p }, i) => byRoot.set(find(i), [...(byRoot.get(find(i)) ?? []), p]));
      return [...byRoot.values()];
    }
    // Отдаление: точка присоединяется к ближайшей группе в радиусе клетки (без цепочек,
    // иначе вся улица с ямами через каждые 30 м слиплась бы в один кружок)
    const reach = clusterCell(zoom);
    const clusters: { x: number; y: number; items: MapPoint[] }[] = [];
    items.forEach(({ p, xy }) => {
      let best: (typeof clusters)[number] | null = null;
      let bestDistance = reach;
      for (const c of clusters) {
        const d = Math.hypot(c.x - xy.x, c.y - xy.y);
        if (d < bestDistance) {
          best = c;
          bestDistance = d;
        }
      }
      if (best) {
        const n = best.items.length;
        best.x = (best.x * n + xy.x) / (n + 1);
        best.y = (best.y * n + xy.y) / (n + 1);
        best.items.push(p);
      } else {
        clusters.push({ x: xy.x, y: xy.y, items: [p] });
      }
    });
    return clusters.map((c) => c.items);
  }, [points, zoom, map, size]);

  const single = (p: MapPoint, position: [number, number] = [p.lat, p.lon]) => (
    <Marker
      key={p.id}
      position={position}
      icon={createColorMarker(STATUS_COLOR[p.status] || '#9E9E9E', size)}
      eventHandlers={{ click: () => onOpen(p) }}
    />
  );

  // Перекрывающиеся ямы на максимальном приближении — по кругу вокруг их общего центра.
  // Радиус такой, чтобы маркеры стояли с зазором; в центре — точка настоящего места.
  const spread = (items: MapPoint[]) => {
    const pixels = items.map((p) => map.project([p.lat, p.lon], zoom));
    const center = pixels
      .reduce((sum, xy) => sum.add(xy), L.point(0, 0))
      .divideBy(items.length);
    const radius = Math.max(size + 6, (items.length * (size + 8)) / (2 * Math.PI));
    const hub = map.unproject(center, zoom);
    return [
      <Marker
        key={`hub-${items[0].id}`}
        position={[hub.lat, hub.lng]}
        interactive={false}
        icon={L.divIcon({
          className: 'map-spread-hub',
          html: `<div style="width:${radius * 2}px;height:${radius * 2}px;border-radius:50%;border:1.5px dashed rgba(33,33,33,0.35);background:rgba(255,255,255,0.35);"></div>`,
          iconSize: [radius * 2, radius * 2],
          iconAnchor: [radius, radius],
        })}
      />,
      ...items.map((p, i) => {
        const angle = (2 * Math.PI * i) / items.length - Math.PI / 2;
        const at = map.unproject(center.add([radius * Math.cos(angle), radius * Math.sin(angle)]), zoom);
        return single(p, [at.lat, at.lng]);
      }),
    ];
  };

  return (
    <>
      {groups.map((items) => {
        if (items.length === 1) return single(items[0]);
        if (zoom >= MAX_ZOOM) return spread(items);
        const lat = items.reduce((sum, p) => sum + p.lat, 0) / items.length;
        const lon = items.reduce((sum, p) => sum + p.lon, 0) / items.length;
        // Если внутри есть просроченная заявка — кружок красный, иначе тёмный
        const color = items.some((p) => p.is_overdue) ? '#D93025' : '#212121';
        return (
          <Marker
            key={`c-${items[0].id}-${items.length}`}
            position={[lat, lon]}
            icon={clusterIcon(items.length, color)}
            eventHandlers={{
              click: () =>
                map.fitBounds(L.latLngBounds(items.map((p) => [p.lat, p.lon] as [number, number])).pad(0.3), {
                  maxZoom: MAX_ZOOM,
                  paddingTopLeft: [0, 88],
                }),
            }}
          >
            <Tooltip>{`Заявок: ${items.length}`}</Tooltip>
          </Marker>
        );
      })}
    </>
  );
}

// Карточка точки: данные маркера + полная карточка с сервера (фото)
interface Panel {
  point: MapPoint;
  detail: DispatcherRequestOut | null;
}

function ContractorEditor({ detail, onUpdate }: {
  detail: DispatcherRequestOut;
  onUpdate: (updated: DispatcherRequestOut) => void;
}) {
  const { contractors } = useReference();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const options = contractors.filter(c => c.is_active && c.id !== detail.contractor?.id);
  const action = detail.contractor ? 'Сменить подрядчика' : 'Назначить подрядчика';

  async function save() {
    if (!selected || saving) return;
    setSaving(true);
    setMessage('');
    try {
      onUpdate(await api.setRequestContractor(detail.id, Number(selected), detail.version));
      setEditing(false);
      setMessage('Назначение сохранено');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setEditing(false);
        try {
          onUpdate(await api.getRequestById(detail.id));
          setMessage('Заявка изменилась. Проверьте обновлённые данные.');
        } catch {
          setMessage('Откройте заявку заново для обновления данных.');
        }
      } else {
        setMessage(err instanceof Error ? err.message : 'Не удалось сохранить назначение');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      {editing ? <>
        <SelectBox ariaLabel="Новый подрядчик" value={selected} onChange={setSelected} disabled={saving}>
          <option value="">Выберите подрядчика</option>
          {options.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </SelectBox>
        <div className="flex gap-2">
          <button className="neo-button neo-button-primary" disabled={saving || !selected} onClick={save}>Сохранить</button>
          <button className="neo-button neo-button-secondary" disabled={saving} onClick={() => { setEditing(false); setMessage(''); }}>Отмена</button>
        </div>
      </> : options.length ? (
        <button className="neo-button neo-button-secondary self-start" disabled={saving}
          onClick={() => { setSelected(''); setMessage(''); setEditing(true); }}>{action}</button>
      ) : <span className="text-xs">Нет доступных подрядчиков для назначения</span>}
      {message && <span role="status" className="text-xs">{message}</span>}
    </div>
  );
}

type ZoneData = GeoData;

export default function MapPage({ onNavigateToRequest }: { onNavigateToRequest?: (id: number) => void }) {
  const { districts, streetGroups, contractors } = useReference();

  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  const [view, setView] = useState<View | null>(null);
  const bbox = view?.bbox ?? null;
  const zoom = view?.zoom ?? 13;
  const onView = useCallback((next: View) => setView(next), []);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);

  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showZones, setShowZones] = useState(false);

  // Фильтры и bbox уходят на сервер — он же отдаёт готовую выборку
  const [revision, setRevision] = useState(0);
  const queryKey = JSON.stringify([bbox, filters, revision]);

  function updateAssignment(detail: DispatcherRequestOut) {
    setPanel(prev => prev?.point.id === detail.id ? { ...prev, detail } : prev);
    setRevision(value => value + 1);
  }
  const [result, setResult] = useState<{ key: string; points: MapPoint[]; error?: string } | null>(null);

  useEffect(() => {
    if (bbox === null) return; // ждём первого положения карты
    let cancelled = false;
    api
      .getMapPoints({
        bbox,
        status: filters.status.length ? filters.status : undefined,
        district_id: filters.districtId === 'Все' ? undefined : Number(filters.districtId),
        street_group: filters.streetGroup === 'Все' ? undefined : filters.streetGroup,
        defect_class: filters.defectClass === 'Все' ? undefined : filters.defectClass,
        contractor_id: filters.contractorId === 'Все' ? undefined : Number(filters.contractorId),
        detected_from: detectedFrom(filters.period),
      })
      .then((data) => {
        if (!cancelled) setResult({ key: queryKey, points: data });
      })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key: queryKey, points: [], error: err instanceof Error ? err.message : 'Ошибка' });
      });
    return () => {
      cancelled = true;
    };
  }, [bbox, filters, queryKey]);

  const isLoading = bbox === null || result?.key !== queryKey;
  const activeFilters = (Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]).filter(
    (key) => JSON.stringify(filters[key]) !== JSON.stringify(DEFAULT_FILTERS[key])
  ).length;

  const points = result?.points ?? [];

  // Тепловая карта: те же фильтры, плюс zoom — от него зависит детальность линий
  const [heat, setHeat] = useState<HeatmapOut | null>(null);
  useEffect(() => {
    if (bbox === null || !showHeatmap) return;
    let cancelled = false;
    api
      .getHeatmap({
        bbox,
        zoom,
        status: filters.status.length ? filters.status : undefined,
        district_id: filters.districtId === 'Все' ? undefined : Number(filters.districtId),
        street_group: filters.streetGroup === 'Все' ? undefined : filters.streetGroup,
        defect_class: filters.defectClass === 'Все' ? undefined : filters.defectClass,
        contractor_id: filters.contractorId === 'Все' ? undefined : Number(filters.contractorId),
        detected_from: detectedFrom(filters.period),
      })
      .then((data) => {
        if (!cancelled) setHeat(data);
      })
      .catch(() => {
        if (!cancelled) setHeat(null);
      });
    return () => {
      cancelled = true;
    };
  }, [bbox, zoom, filters, showHeatmap, revision]);


  const visibleZones = useMemo(
    () =>
      contractors.filter(
        (c) => c.zone && (filters.contractorId === 'Все' || String(c.id) === filters.contractorId)
      ),
    [contractors, filters.contractorId]
  );

  // Полную карточку (фото, координаты) берём по клику: GET /requests/{id}
  const openPit = (point: MapPoint) => {
    setPhotoFailed(false);
    setPanel({ point, detail: null });
    api
      .getRequestById(point.id)
      .then((detail) => setPanel((prev) => (prev && prev.point.id === point.id ? { point, detail } : prev)))
      .catch(() => {
        /* остаёмся с данными маркера */
      });
  };

  const pit = panel?.point;
  const pitDue = panel?.detail?.planned_due_at ?? pit?.planned_due_at ?? null;
  const badge = deadlineBadge(pitDue, panel?.detail?.status.code ?? pit?.status, panel?.detail?.completed_at);

  return (
    <div className="flex-1 flex flex-col h-full relative overflow-y-auto lg:overflow-hidden bg-neutral-100 text-neutral-800 antialiased">
      <div className="absolute inset-x-3 top-3 z-10 rounded-2xl border border-neutral-200 bg-white p-1 shadow-md sm:inset-x-4 sm:top-4">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:thin] [@media(max-width:1750px)]:gap-1 [@media(max-width:1750px)]:[&_button]:gap-1 [@media(max-width:1750px)]:[&_button]:!px-1.5 [@media(max-width:1750px)]:[&_button]:!text-xs">
            <SelectBox ariaLabel="Район" className="h-11 shrink-0 max-w-[158px]" arrow="chevron" fieldClassName={MAP_FILTER_STYLE} value={filters.districtId} onChange={(v) => setFilter('districtId', v)}>
              <option value="Все">Район</option>
              {districts.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </SelectBox>

            <SelectBox
              ariaLabel="Группа улиц"
              className="h-11 shrink-0 max-w-[158px]" arrow="chevron" fieldClassName={MAP_FILTER_STYLE}
              value={filters.streetGroup}
              onChange={(v) => setFilter('streetGroup', v as Filters['streetGroup'])}
            >
              <option value="Все">Группа улиц</option>
              {streetGroups.map((g) => (
                <option key={g.code} value={g.code}>
                  Категория {g.code}
                </option>
              ))}
            </SelectBox>

            <SelectBox
              ariaLabel="Класс дефекта"
              className="h-11 shrink-0 max-w-[158px]" arrow="chevron" fieldClassName={MAP_FILTER_STYLE}
              value={filters.defectClass}
              onChange={(v) => setFilter('defectClass', v as Filters['defectClass'])}
            >
              <option value="Все">Класс дефекта</option>
              <option value="big">Большая</option>
              <option value="small">Маленькая</option>
            </SelectBox>

            <SelectBox ariaLabel="Подрядчик" className="h-11 shrink-0 max-w-[158px]" arrow="chevron" fieldClassName={MAP_FILTER_STYLE} value={filters.contractorId} onChange={(v) => setFilter('contractorId', v)}>
              <option value="Все">Подрядчик</option>
              {contractors.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </SelectBox>

            <SelectBox ariaLabel="Период" className="h-11 shrink-0 max-w-[158px]" arrow="chevron" fieldClassName={MAP_FILTER_STYLE} value={filters.period} onChange={(v) => setFilter('period', v)}>
              {PERIODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </SelectBox>
            <div className="neo-tabs h-11 flex-1 flex-nowrap gap-0.5 whitespace-nowrap border-0 bg-neutral-100 px-1 py-0" role="group" aria-label="Статусы заявок">
              <span className="px-2 text-sm font-bold">Статусы:</span>
              <button type="button" className="neo-tab flex-1 gap-1.5 px-2" aria-pressed={!filters.status.length}
                onClick={() => setFilter('status', [])}>
                <span className="size-2 rounded-full bg-neutral-800" />Все
              </button>
              {STATUS_CODES.map(code => {
                const selected = filters.status.includes(code);
                return (
                  <button type="button" key={code} aria-pressed={selected} className="neo-tab flex-1 gap-1.5 px-2"
                    onClick={() => setFilter('status', selected
                      ? filters.status.filter(value => value !== code)
                      : [...filters.status, code])}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: STATUS_COLOR[code] }} />
                    {STATUS_LABEL[code]}
                  </button>
                );
              })}
            </div>
          </div>
          <button type="button" title="Сбросить фильтр" aria-label="Сбросить фильтр"
            onClick={() => setFilters(DEFAULT_FILTERS)} disabled={!activeFilters}
            className="neo-button neo-button-secondary h-11 shrink-0 whitespace-nowrap rounded-xl">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" className="size-4">
              <path d="M3 11a9 9 0 1 1 2.6 7.4M3 4v7h7" />
            </svg>
            <span className="hidden min-[1580px]:inline">Сбросить фильтр</span>
          </button>
        </div>
        {result?.error && <div className="text-xs text-red-700">Не удалось загрузить заявки: {result.error}</div>}
      </div>

      <div className="request-map flex-1 w-full h-full min-h-[420px] relative z-0">
        <div role="status" className="pointer-events-none absolute map-count bottom-6 right-4 z-[1000] flex items-center gap-3 rounded-xl border border-neutral-200 bg-white py-2.5 pl-4 pr-3 text-lg font-medium shadow-md">
          {isLoading && <Spinner className="size-4 animate-spin text-red-700" />}
          <span>Заявок на карте</span>
          <span className="min-w-12 rounded-lg bg-red-50 px-3 py-1 text-center text-2xl font-bold text-red-700">{result?.error ? '—' : points.length}</span>
        </div>
        <div role="group" aria-label="Слои карты"
          className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[1000] neo-tabs shadow-md max-w-[calc(100%-1.5rem)] justify-center map-layers">
          <button onClick={() => setShowHeatmap(!showHeatmap)} aria-pressed={showHeatmap} className="neo-tab">
            <Icon name="map-heat" className={`h-3.5 w-3.5 ${showHeatmap ? 'text-white' : 'text-red-700'}`} />
            <span>Тепловая карта</span>
          </button>
          <button onClick={() => setShowMarkers(!showMarkers)} aria-pressed={showMarkers} className="neo-tab">
            <Icon name="map-markers" className={`h-3.5 w-3.5 ${showMarkers ? 'text-white' : 'text-red-700'}`} />
            <span>Маркеры</span>
          </button>
          <button onClick={() => setShowZones(!showZones)} aria-pressed={showZones} className="neo-tab">
            <Icon name="map-zones" className={`h-3.5 w-3.5 ${showZones ? 'text-white' : 'text-red-700'}`} />
            <span>Зоны подрядчиков</span>
          </button>
        </div>

        <MapContainer
          center={[56.495, 84.975]}
          zoom={13}
          maxZoom={MAX_ZOOM}
          zoomControl={false}
          className="w-full h-full"
          attributionControl={false}
        >
          <TileLayer url={MAP_TILE_URL} attribution={MAP_ATTRIBUTION} maxZoom={MAX_ZOOM} />
          <MapZoom />
          <AttributionControl prefix={false} position="bottomright" />
          <BoundsWatcher onChange={onView} />
          {showHeatmap && heat && <RoadHeatLayer heat={heat} zoom={zoom} />}
          {showMarkers && <ClusteredMarkers points={points} zoom={zoom} onOpen={openPit} />}
          {/* zone — GeoJSON MultiPolygon [долгота, широта]; Leaflet сам разбирает порядок координат */}
          {showZones &&
            visibleZones.map((c) => (
              <GeoJSON
                key={`${c.id}-${c.zone ? c.zone.coordinates.length : 0}`}
                data={c.zone as unknown as ZoneData}
                style={{ color: contractorColor(c.id), fillOpacity: 0.15, weight: 2 }}
              />
            ))}
        </MapContainer>

        <div className="absolute map-legends bottom-6 left-3 sm:left-6 z-[1000] flex flex-col gap-3 w-64 max-w-[calc(100%-1.5rem)]">
          {showZones && visibleZones.length > 0 && (
            <div className="bg-white rounded-2xl p-4 shadow-lg border border-neutral-200">
              <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-800 mb-2">
                <Icon name="map-zones" className="h-3.5 w-3.5 text-red-700" />
                <span>Зоны подрядчиков</span>
              </div>
              <ul className="space-y-1.5">
                {visibleZones.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-xs text-neutral-700">
                    <span
                      className="w-4 h-4 rounded-md shrink-0 border-2"
                      style={{ borderColor: contractorColor(c.id), backgroundColor: `${contractorColor(c.id)}33` }}
                    />
                    <span className="truncate">{c.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {showHeatmap && (
            <div className="bg-white rounded-2xl p-4 shadow-lg border border-neutral-200">
              <div className="flex items-center justify-between text-xs font-bold text-neutral-800 mb-1.5">
                <div className="flex items-center gap-1.5">
                  <Icon name="legend-flame" className="h-[13px] w-[11px] text-orange-500" />
                  <span>Ямы на дорогах</span>
                </div>
                <span className="text-xs text-neutral-400 font-normal">на 100 м</span>
              </div>
              <div className="w-full h-2 rounded-full" style={{ background: HEAT_GRADIENT }}></div>
              <div className="relative h-4 text-xs text-neutral-400 font-medium mt-0.5">
                {[0, 2, 4, 7].map((v) => (
                  <span key={v} className="absolute -translate-x-1/2" style={{ left: `${(v / 7) * 100}%` }}>
                    {v === 7 ? '7+' : v}
                  </span>
                ))}
              </div>
              <div className="text-xs text-neutral-400 mt-1">
                Показаны: {heat ? DETAIL_LABEL[heat.detail] : '—'}
                {heat && heat.outside_streets > 0 && <> · вне улиц: {heat.outside_streets}</>}
              </div>
            </div>
          )}
        </div>

        {panel && pit && (
          <div className="absolute top-[82px] right-4 left-4 sm:left-auto z-[1000] sm:w-96 max-h-[calc(100%-12rem)] overflow-y-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className="text-xs font-bold px-2.5 py-0.5 rounded-full text-white"
                  style={{ backgroundColor: STATUS_COLOR[panel.detail?.status.code ?? pit.status] || '#212121' }}
                >
                  {panel.detail?.status.label ?? statusLabel(pit.status)}
                </span>
                <span className="text-sm font-bold text-neutral-800">ID {pit.id}</span>
              </div>
              <button
                onClick={() => setPanel(null)}
                aria-label="Закрыть"
                className="p-1 rounded-full hover:bg-neutral-100 text-neutral-400 hover:text-black cursor-pointer"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            {/* Ссылки на фото подписаны и живут 15 минут — не кэшируем */}
            {panel.detail?.photo_before_url && !photoFailed ? (
              <img
                src={mediaUrl(panel.detail.photo_before_url)}
                alt="Фото дефекта"
                onError={() => setPhotoFailed(true)}
                className="w-full h-44 rounded-2xl object-cover border border-neutral-200 bg-neutral-100"
              />
            ) : (
              <div className="w-full h-44 rounded-2xl bg-neutral-100 border border-neutral-200 flex flex-col items-center justify-center text-neutral-400">
                <CameraIcon className="w-8 h-8 mb-1" />
                <span className="text-xs font-bold uppercase tracking-wider text-center">Фото не загружено</span>
              </div>
            )}

            <div>
              <div className="text-xs font-light text-neutral-600">Класс дефекта</div>
              <div className="text-lg font-bold text-neutral-900">{DEFECT_CLASS_LABEL[pit.defect_class]} яма</div>
            </div>

            {/* Единый серый блок: адрес, группа улицы, плановая дата */}
            <div className="rounded-xl bg-neutral-100 p-3 flex flex-col gap-3">
              <div className="flex items-start gap-2.5 text-xs">
                <Icon name="pin-address" className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
                <div>
                  <div className="font-light text-neutral-600">Адрес дефекта</div>
                  <div className="font-bold text-neutral-800">{pit.address || '—'}</div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 text-xs">
                <Icon name="group-street" className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
                <div>
                  <div className="font-light text-neutral-600">Группа улицы</div>
                  <div className="font-bold text-neutral-800">
                    {pit.street_group ? `Категория ${pit.street_group}` : '—'}
                    {pit.district ? ` · ${pit.district.name}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 text-xs">
                <Icon name="clock-planned" className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="font-light text-neutral-600">Плановая дата устранения</div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <span className="font-bold text-neutral-800">{formatDateTime(pitDue)}</span>
                    {badge && (
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${
                          badge.urgent ? 'bg-red-100 text-red-800' : (panel.detail?.status.code ?? pit.status) === 'done' ? 'bg-neutral-100 text-neutral-700' : 'bg-yellow-100 text-yellow-800'
                        }`}
                      >
                        {badge.label}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-neutral-100 p-3">
              <div className="text-xs font-light text-neutral-600">Назначенный подрядчик</div>
              <div className="text-sm font-bold text-neutral-900 mt-0.5">{(panel.detail ? panel.detail.contractor : pit.contractor)?.name ?? 'Не назначен'}</div>
              {panel.detail && !panel.detail.merged_into_id && ['accepted', 'in_progress'].includes(panel.detail.status.code) && (
                <ContractorEditor key={pit.id} detail={panel.detail} onUpdate={updateAssignment} />
              )}
            </div>

            <div className="border-t border-neutral-200 pt-3">
              <button
                onClick={() => onNavigateToRequest?.(pit.id)}
                className="neo-button neo-button-primary w-full"
              >
                Открыть полную карточку заявки
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
