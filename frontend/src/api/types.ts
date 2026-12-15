// Типы контракта API v1 — по docs/openapi.json (схемы с теми же именами, где это возможно).
// Написаны вручную и сверены с контрактом по полям, обязательности и допустимым значениям.
// Для автогенерации можно использовать:  npm run gen:types  (создаст src/api/schema.d.ts).

export type StatusCode =
  | 'on_review'
  | 'accepted'
  | 'rejected'
  | 'needs_clarification'
  | 'in_progress'
  | 'done';

export type DefectClass = 'big' | 'small';
export type StreetGroupCode = 'А' | 'Б' | 'В' | 'Г' | 'Д' | 'Е';
export type RejectReason = 'small_pit' | 'not_a_pit' | 'duplicate' | 'other';
export type ClassSource = 'model' | 'citizen' | 'dispatcher';

// Роли, которым доступна веб-панель. Гражданин (citizen) работает только через мобильное приложение
export type Role = 'dispatcher' | 'contractor';
export type AnyRole = Role | 'citizen';

export type EventType =
  | 'created'
  | 'processed'
  | 'status_changed'
  | 'class_changed'
  | 'group_changed'
  | 'contractor_changed'
  | 'merged'
  | 'duplicate_flag_removed'
  | 'note_added';

export interface StatusOut {
  code: StatusCode;
  label: string;
}

export interface Ref {
  id: number;
  name: string;
}

export interface Point {
  lat: number;
  lon: number;
}

export interface Applicant {
  first_name: string;
  last_name: string;
  phone: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface GeoMultiPolygon {
  type: string; // "MultiPolygon"
  coordinates: unknown[][][][]; // [долгота, широта]
}

export interface GeoLineString {
  type: string; // "LineString"
  coordinates: unknown[][];
}

// ---------- Ошибки ----------
export interface ErrorResponse {
  code: string;
  message: string;
  details?: unknown;
}

// ---------- Авторизация ----------
export interface LoginRequest {
  login: string;
  password: string;
}

export interface RefreshRequest {
  refresh_token: string;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  role: AnyRole;
  contractor_id?: number | null;
}

export interface MeOut {
  id: number;
  login: string;
  first_name: string;
  last_name: string;
  role: AnyRole;
  phone?: string | null;
  contractor_id?: number | null;
  contractor_name?: string | null;
}

// ---------- Заявки (диспетчер) ----------
export interface DispatcherRequestSummary {
  id: number;
  status: StatusOut;
  defect_class: DefectClass;
  address: string | null;
  detected_at: string;
  planned_due_at: string | null;
  is_overdue: boolean;
  street_group: StreetGroupCode | null;
  district: Ref | null;
  contractor: Ref | null;
  duplicates_count: number;
  duplicate_of_id: number | null;
  needs_group: boolean;
  needs_contractor: boolean;
  version: number;
}

export interface DispatcherRequestOut extends DispatcherRequestSummary {
  location: Point;
  accuracy_m: number | null;
  house_number: string | null;
  street_id: number | null;
  model_class: DefectClass | null;
  class_source: ClassSource;
  pits_count: number;
  must_fix: boolean;
  recommendation: StatusOut;
  reject_reason: RejectReason | null;
  decision_comment: string | null;
  citizen_comment: string | null;
  merged_into_id: number | null;
  completed_at: string | null;
  photo_before_url: string;
  photo_after_url: string | null;
  // Только в статусе «Требует уточнения», в остальных null (решение В-27)
  applicant: Applicant | null;
}

export interface EventOut {
  id: number;
  type: EventType;
  actor: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface NoteOut {
  id: number;
  author: Ref;
  text: string;
  created_at: string;
}

export interface NoteCreate {
  text: string;
}

export interface RequestsQuery {
  status?: StatusCode[];
  district_id?: number;
  street_group?: StreetGroupCode;
  defect_class?: DefectClass;
  contractor_id?: number;
  needs_group?: boolean;
  needs_contractor?: boolean;
  duplicate?: boolean;
  overdue?: boolean;
  detected_from?: string;
  detected_to?: string;
  sort?: 'priority' | 'detected_at' | 'oldest' | 'defect_class' | 'street_group' | 'contractor';
  limit?: number; // 1..200, по умолчанию 50
  offset?: number;
}

export interface StatusChange {
  to: StatusCode;
  version: number;
  comment?: string | null;
  reject_reason?: RejectReason | null;
  defect_class?: DefectClass;
  street_group?: StreetGroupCode;
  contractor_id?: number;
}

export interface ClassChange {
  defect_class: DefectClass;
  version: number;
}

export interface StreetGroupChange {
  street_group: StreetGroupCode;
  version: number;
}

export interface ContractorAssign {
  contractor_id: number;
  version: number;
}

export interface MergeRequest {
  into_id: number;
  version: number;
}

export type ReportGroupBy = 'district' | 'contractor' | 'street_group';

export type RepairType = 'all' | 'regular' | 'planned';

export interface ReportQuery {
  repair_type?: RepairType;
  detected_from: string;
  detected_to: string;
  group_by: ReportGroupBy;
  district_id?: number;
  contractor_id?: number;
  street_group?: StreetGroupCode;
}

export interface ReportRowKey {
  id: number | null;
  name: string;
}

export interface CountReportRow {
  planned: number;
  done_with_due: number;
  contractor_names: string[];
  by_status: Record<StatusCode, number>;
  key: ReportRowKey;
  total: number;
  done: number;
  done_on_time: number;
  overdue: number;
}

export interface AvgTimeReportRow {
  total_hours: number;
  key: ReportRowKey;
  done: number;
  avg_hours: number | null;
  min_hours: number | null;
  max_hours: number | null;
  on_time_share: number | null;
}

export interface CompletedPeriod {
  repair_type?: RepairType;
  completed_from?: string;
  completed_to?: string;
}

export interface ContractorRatingRow {
  place: number;
  contractor: Ref;
  is_active: boolean;
  done: number;
  done_on_time: number;
  done_late: number;
  on_time_share: number | null;
  in_progress: number;
  overdue_now: number;
  avg_hours: number | null;
  avg_work_hours: number | null;
}

export interface ContractorHistoryRow extends RequestSummary {
  repair_type: Exclude<RepairType, 'all'>;
  completed_at: string | null;
  on_time: boolean | null;
  hours: number | null;
}

export interface ContractorRequestCounts {
  total: number;
  in_progress: number;
  overdue: number;
  done: number;
}

// ---------- Карта ----------
export interface MapPoint {
  id: number;
  lat: number;
  lon: number;
  status: StatusCode; // на карте только код, без подписи
  defect_class: DefectClass;
  is_overdue: boolean;
  address: string | null;
  street_group: StreetGroupCode | null;
  district: Ref | null;
  contractor: Ref | null;
  detected_at: string;
  planned_due_at: string | null;
}

export interface MapQuery {
  bbox: string; // запад,юг,восток,север (Leaflet: map.getBounds().toBBoxString())
  status?: StatusCode[];
  defect_class?: DefectClass;
  district_id?: number;
  street_group?: StreetGroupCode;
  contractor_id?: number;
  detected_from?: string;
  detected_to?: string;
}

// Тепловая карта по дорогам: GET /map/heatmap → GeoJSON для L.geoJSON
export type HeatLevel = 'low' | 'medium' | 'high' | 'critical';
export type HeatDetail = 'street' | 'piece' | 'segment';

export interface HeatProperties {
  street: string;
  street_id: number | null;
  segment_idx: number | null; // номер участка 100 м — только при сильном приближении
  count: number;
  weight: number; // большая яма — 1, маленькая — 0,5
  per_100m: number; // по нему бэкенд выбрал level
  level: HeatLevel;
}

export interface HeatFeature {
  type: 'Feature';
  geometry: { type: 'LineString' | 'MultiLineString'; coordinates: unknown };
  properties: HeatProperties;
}

export interface HeatmapOut {
  type: 'FeatureCollection';
  detail: HeatDetail;
  features: HeatFeature[];
  outside_streets: number; // заявки без улицы в 30 м: их видно только маркерами
}

export interface HeatmapQuery extends MapQuery {
  zoom: number;
}

// Плановый ремонт: участок улицы 100 м, где отклонённых малых ям больше порога группы
export interface PlannedRepairOut {
  id: number;
  street: Ref;
  district: Ref | null;
  street_group: StreetGroupCode | null;
  segment_idx: number;
  segment: { type: 'LineString'; coordinates: [number, number][] }; // кусок самой улицы, [долгота, широта]
  center: { lat: number; lon: number };
  pits_count: number;
  threshold: number;
  status: PlannedRepairStatus;
  due_at?: string | null;
  completed_pits?: number | null;
  photo_after_url?: string | null;
  decided_at: string | null;
  decision_comment: string | null;
  contractor?: Ref | null;
  created_at: string;
  updated_at: string;
}

// open/closed ставит бэкенд; planned, declined, done — решение диспетчера (В-16)
export type PlannedRepairStatus = 'open' | 'closed' | 'planned' | 'declined' | 'done';
// plan — включить в план, spot — оставить точечный ремонт, done — ремонт по плану выполнен
export type PlannedRepairDecision = 'plan' | 'spot' | 'done';

export interface PlannedRepairDetail extends PlannedRepairOut {
  suggested_contractor_id: number | null;
  requests: RequestSummary[];
}

// ---------- Подрядчик ----------
export interface RequestSummary {
  id: number;
  status: StatusOut;
  defect_class: DefectClass;
  address: string | null;
  detected_at: string;
  planned_due_at: string | null;
  is_overdue: boolean;
}

export interface ContractorRequestOut extends RequestSummary {
  location: Point;
  house_number: string | null;
  street_group: StreetGroupCode | null;
  photo_before_url: string;
  photo_after_url: string | null;
  completed_at: string | null;
  version: number;
}

// ---------- Справочники ----------
export interface DistrictIn {
  name: string;
}

export interface DistrictOut {
  has_boundary?: boolean;
  id: number;
  name: string;
}

export interface StreetGroupOut {
  code: StreetGroupCode;
  deadline_hours: number;
  max_pits: number;
}

export interface StreetGroupUpdate {
  deadline_hours: number;
  max_pits: number;
}

export interface StreetOut {
  id: number;
  name: string;
  street_group: StreetGroupCode | null;
  district_id: number | null;
  osm_id: number | null;
  geometry: GeoLineString;
}

export interface StreetCatalogRow {
  has_missing_district: boolean;
  id: number;
  name: string;
  district_ids: number[];
  street_groups: (StreetGroupCode | null)[];
  part_count: number;
}

export interface StreetCatalogDetail extends StreetCatalogRow {
  parts: StreetOut[];
}

export interface StreetIn {
  name: string;
  street_group: StreetGroupCode | null;
  district_id: number;
  geometry: GeoLineString;
}

export interface StreetUpdate {
  name?: string | null;
  street_group?: StreetGroupCode | null;
  district_id?: number | null;
}

export interface ContractorDistricts {
  contractor_id: number;
  district_ids: number[];
}

export interface ContractorOut {
  district_ids?: number[];
  id: number;
  name: string;
  phone: string;
  email: string;
  zone: GeoMultiPolygon | null;
  is_active: boolean;
}

export interface ContractorIn {
  name: string;
  phone: string;
  email: string;
  zone?: GeoMultiPolygon | null;
}

export interface ContractorUpdate {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  zone?: GeoMultiPolygon | null;
  is_active?: boolean | null;
}

// ---------- Пользователи ----------
export interface UserOut {
  id: number;
  login: string;
  first_name: string;
  last_name: string;
  role: AnyRole;
  is_active: boolean;
  contractor_id: number | null;
}

export interface UserCreate {
  login: string;
  first_name: string;
  last_name: string;
  role: AnyRole;
  password: string;
  contractor_id?: number | null;
}

export interface UserUpdate {
  first_name?: string | null;
  last_name?: string | null;
  is_active?: boolean | null;
  contractor_id?: number | null;
}

export interface PasswordReset {
  password: string;
}
