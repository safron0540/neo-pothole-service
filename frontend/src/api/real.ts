import type {
  ContractorIn,
  ContractorDistricts,
  ContractorOut,
  ContractorRequestOut,
  ContractorUpdate,
  RequestSummary,
  DefectClass,
  DispatcherRequestOut,
  DispatcherRequestSummary,
  DistrictOut,
  HeatmapOut,
  PlannedRepairDecision,
  PlannedRepairDetail,
  PlannedRepairOut,
  PlannedRepairStatus,
  HeatmapQuery,
  MapPoint,
  MapQuery,
  MeOut,
  Page,
  EventOut,
  NoteOut,
  RequestsQuery,
  ReportQuery,
  AvgTimeReportRow,
  CompletedPeriod,
  ContractorHistoryRow,
  ContractorRatingRow,
  ContractorRequestCounts,
  CountReportRow,
  StatusCode,
  StreetCatalogDetail,
  StreetCatalogRow,
  Role,
  StatusChange,
  StreetIn,
  StreetUpdate,
  StreetGroupCode,
  StreetGroupOut,
  StreetOut,
  TokenPair,
  UserCreate,
  UserOut,
  UserUpdate,
} from './types';

import { ApiError, AUTH_EXPIRED_EVENT, AUTH_EXPIRED_STORAGE_KEY, session } from './core';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:4010/api/v1';

export function mediaUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (!path.startsWith('/')) return path;
  return new URL(path, new URL(API_BASE_URL, window.location.origin)).href;
}

async function toApiError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string; details?: unknown };
  return new ApiError(
    body.message || `Ошибка сервера: ${response.status}`,
    response.status,
    body.code,
    body.details ?? null
  );
}

// ---------- Запросы ----------
type QueryValue = string | number | boolean | null | undefined | Array<string | number | boolean>;

// Пустые значения пропускаем, массивы разворачиваем в повторяющийся параметр (status=a&status=b)
function qs(params?: object): string {
  const query = new URLSearchParams();
  Object.entries((params ?? {}) as Record<string, QueryValue>).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) value.forEach((v) => query.append(key, String(v)));
    else query.set(key, String(value));
  });
  const s = query.toString();
  return s ? `?${s}` : '';
}

// Защищаем ротацию и выход от параллельного запуска в нескольких вкладках.
let localAuthQueue = Promise.resolve();

function withAuthLock<T>(task: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('neo-auth', task);
  const result = localAuthQueue.then(task);
  localAuthQueue = result.then(() => undefined, () => undefined);
  return result;
}

function sessionChanged(): ApiError {
  return new ApiError('Сессия изменилась. Повторите действие.', 401, 'session_changed');
}

async function exchangeTokens(sessionId: string | null): Promise<boolean> {
  const refreshToken = session.refreshToken;
  if (!refreshToken || session.id !== sessionId) return false;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new ApiError('Сервер временно недоступен. Повторите действие.', 503, 'refresh_unavailable');
  }

  if (session.id !== sessionId || !session.refreshToken) return false;
  if (session.refreshToken !== refreshToken) return true;
  if (response.status === 401 || response.status === 403) return false;
  if (!response.ok) throw await toApiError(response);
  const data = (await response.json()) as TokenPair;
  if (session.id !== sessionId || !session.refreshToken) return false;
  if (session.refreshToken === refreshToken) session.saveTokens(data);
  return true;
}

let refreshing: { sessionId: string | null; result: Promise<boolean> } | null = null;

function refreshTokens(rejectedToken = session.accessToken): Promise<boolean> {
  const sessionId = session.id;
  if (refreshing && refreshing.sessionId === sessionId) return refreshing.result;

  const result = withAuthLock(async () => {
    if (session.id !== sessionId || !session.accessToken) return false;
    // Другой запрос уже обновил именно тот access-токен, который получил 401.
    if (session.accessToken !== rejectedToken) return true;
    return exchangeTokens(sessionId);
  }).finally(() => {
    if (refreshing?.result === result) refreshing = null;
  });
  refreshing = { sessionId, result };
  return result;
}

function expireSession() {
  session.clear();
  localStorage.setItem(AUTH_EXPIRED_STORAGE_KEY, String(Date.now()));
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

async function send(path: string, init: RequestInit = {}, canRefresh = true): Promise<Response> {
  const headers = new Headers(init.headers);
  // Для FormData Content-Type выставит сам браузер (с boundary)
  if (typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = session.accessToken;
  const sessionId = session.id;
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });

  if (response.status === 401 && canRefresh && token) {
    if (session.id !== sessionId || !session.accessToken) throw sessionChanged();
    const refreshed = await refreshTokens(token);
    if (session.id !== sessionId || !session.accessToken) throw sessionChanged();
    if (refreshed) return send(path, init, false);
    expireSession();
  }
  if (!response.ok) throw await toApiError(response);
  if (token && (session.id !== sessionId || !session.accessToken)) throw sessionChanged();
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

const enc = encodeURIComponent;

// ---------- API ----------
export const realApi = {
  // --- Авторизация ---
  staffLogin: async (login: string, password: string): Promise<{ role: Role; contractor_id: number | null }> => {
    const data = await request<TokenPair>('/auth/staff/login', json('POST', { login, password }));
    // Гражданин в веб-панель не пускаем: он работает через мобильное приложение
    if (data.role !== 'dispatcher' && data.role !== 'contractor') {
      throw new ApiError('Эта учётная запись не предназначена для веб-панели.', 403, 'forbidden');
    }
    session.start(data);
    return { role: data.role, contractor_id: data.contractor_id ?? null };
  },

  refresh: refreshTokens,

  logout: async () => {
    const sessionId = session.id;
    await withAuthLock(async () => {
      if (session.id !== sessionId) return;
      const revoke = () => send('/auth/logout', {
        ...json('POST', { refresh_token: session.refreshToken }),
        signal: AbortSignal.timeout(8_000),
      }, false);
      try {
        if (session.refreshToken) {
          try {
            await revoke();
          } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 401) throw error;
            if (await exchangeTokens(sessionId)) await revoke();
          }
        }
      } catch {
        // Сервер недоступен или сессия истекла: выход на этом устройстве всё равно нужен.
      } finally {
        if (session.id === sessionId) session.clear();
      }
    });
  },

  me: () => request<MeOut>('/me'),

  // --- Заявки (диспетчер) ---
  getRequests: (params?: RequestsQuery) => request<Page<DispatcherRequestSummary>>(`/requests${qs(params)}`),

  getRequestById: (id: number) => request<DispatcherRequestOut>(`/requests/${id}`),

  getRequestEvents: (id: number) => request<EventOut[]>(`/requests/${id}/events`),

  // Класс и группа улицы — два отдельных запроса; оба возвращают полную карточку с новым version
  updateRequestClass: (id: number, defect_class: DefectClass, version: number) =>
    request<DispatcherRequestOut>(`/requests/${id}/class`, json('PATCH', { defect_class, version })),

  updateRequestStreetGroup: (id: number, street_group: StreetGroupCode, version: number) =>
    request<DispatcherRequestOut>(`/requests/${id}/street-group`, json('PATCH', { street_group, version })),

  setRequestContractor: (id: number, contractor_id: number, version: number) =>
    request<DispatcherRequestOut>(`/requests/${id}/contractor`, json('PUT', { contractor_id, version })),

  updateRequestStatus: (id: number, body: StatusChange) =>
    request<DispatcherRequestOut>(`/requests/${id}/status`, json('PATCH', body)),

  getRequestNotes: (id: number) => request<NoteOut[]>(`/requests/${id}/notes`),

  addRequestNote: (id: number, text: string) => request<NoteOut>(`/requests/${id}/notes`, json('POST', { text })),

  mergeRequest: (id: number, into_id: number, version: number) =>
    request<DispatcherRequestOut>(`/requests/${id}/merge`, json('POST', { into_id, version })),

  removeDuplicateFlag: (id: number, version: number) =>
    request<DispatcherRequestOut>(`/requests/${id}/duplicate-flag?version=${version}`, { method: 'DELETE' }),

  // --- Подрядчик ---
  getContractorRequests: (params?: { status?: StatusCode; overdue?: boolean; limit?: number; offset?: number }) =>
    request<Page<RequestSummary>>(`/contractor/requests${qs(params)}`),

  getContractorRequestCounts: () => request<ContractorRequestCounts>('/contractor/requests/counts'),

  getContractorRequestById: (id: number) => request<ContractorRequestOut>(`/contractor/requests/${id}`),

  // multipart, поле «image» (JPEG или PNG); version не нужен
  completeContractorRequest: (id: number, image: File) => {
    const formData = new FormData();
    formData.append('image', image);
    return request<ContractorRequestOut>(`/contractor/requests/${id}/complete`, { method: 'POST', body: formData });
  },

  // --- Отчёты и история ---
  getCountReport: (params: ReportQuery) =>
    request<{ rows: CountReportRow[]; citizen_requests: number; total: number; generated_at: string }>(`/reports/count${qs(params)}`),
  getAvgTimeReport: (params: ReportQuery) =>
    request<{ rows: AvgTimeReportRow[] }>(`/reports/avg-time${qs(params)}`),
  getContractorRating: (params?: CompletedPeriod) =>
    request<ContractorRatingRow[]>(`/contractors/rating${qs(params)}`),
  getContractorHistory: (id: number, params: CompletedPeriod & { limit: number; offset: number }) =>
    request<Page<ContractorHistoryRow>>(`/contractors/${id}/history${qs({ ...params, completed_only: true })}`),

  // --- Карта ---
  getMapPoints: (params: MapQuery) => request<MapPoint[]>(`/map/points${qs(params)}`),
  getHeatmap: (params: HeatmapQuery) => request<HeatmapOut>(`/map/heatmap${qs(params)}`),

  // --- Плановый ремонт ---
  getPlannedRepairs: (params?: { status?: PlannedRepairStatus; street_group?: StreetGroupCode[]; limit?: number; offset?: number }) =>
    request<Page<PlannedRepairOut>>(`/planned-repairs${qs(params)}`),
  getPlannedRepair: (id: number) => request<PlannedRepairDetail>(`/planned-repairs/${id}`),
  decidePlannedRepair: (id: number, decision: PlannedRepairDecision, comment?: string, contractor_id?: number) =>
    request<PlannedRepairDetail>(`/planned-repairs/${id}/decision`, json('POST', { decision, comment, contractor_id })),
  getContractorPlans: (params: {limit: number; offset: number}) =>
    request<Page<PlannedRepairOut>>(`/contractor/planned-repairs${qs(params)}`),
  completePlan: (id: number, image: File) => {
    const data = new FormData();
    data.append('image', image);
    return request<void>(`/contractor/planned-repairs/${id}/complete`, { method: 'POST', body: data });
  },

  // --- Справочники ---
  getDistricts: () => request<DistrictOut[]>('/districts'),
  createDistrict: (name: string) => request<DistrictOut>('/districts', json('POST', { name })),
  updateDistrict: (id: number, name: string) => request<DistrictOut>(`/districts/${id}`, json('PATCH', { name })),
  deleteDistrict: (id: number) => request<void>(`/districts/${id}`, { method: 'DELETE' }),

  getStreetGroups: () => request<StreetGroupOut[]>('/street-groups'),
  updateStreetGroup: (code: StreetGroupCode, deadline_hours: number, max_pits: number) =>
    request<StreetGroupOut>(`/street-groups/${enc(code)}`, json('PUT', { deadline_hours, max_pits })),

  getStreetCatalog: (params: { street_group?: StreetGroupCode; missing_district?: boolean; q?: string; unnamed?: boolean; district_id?: number; limit: number; offset: number }) =>
    request<Page<StreetCatalogRow>>(`/street-catalog${qs(params)}`),
  getStreetCatalogDetail: (id: number) => request<StreetCatalogDetail>(`/street-catalog/${id}`),
  updateStreetCatalog: (id: number, body: StreetUpdate) =>
    request<StreetCatalogDetail>(`/street-catalog/${id}`, json('PATCH', body)),

  getStreets: (params?: { q?: string; district_id?: number; street_group?: StreetGroupCode; limit?: number; offset?: number }) =>
    request<Page<StreetOut>>(`/streets${qs(params)}`),
  createStreet: (body: StreetIn) => request<StreetOut>('/streets', json('POST', body)),
  updateStreet: (id: number, body: StreetUpdate) => request<StreetOut>(`/streets/${id}`, json('PATCH', body)),
  deleteStreet: (id: number) => request<void>(`/streets/${id}`, { method: 'DELETE' }),

  updateContractorDistricts: (assignments: ContractorDistricts[]) =>
    request<void>('/contractor-districts', json('PUT', assignments)),
  getContractors: (params?: { is_active?: boolean }) => request<ContractorOut[]>(`/contractors${qs(params)}`),
  createContractor: (body: ContractorIn) => request<ContractorOut>('/contractors', json('POST', body)),
  updateContractor: (id: number, body: ContractorUpdate) =>
    request<ContractorOut>(`/contractors/${id}`, json('PATCH', body)),
  deleteContractor: (id: number) => request<void>(`/contractors/${id}`, { method: 'DELETE' }),

  // --- Пользователи ---
  getUsers: (params?: { role?: Role; staff_only?: boolean; is_active?: boolean; limit?: number; offset?: number }) =>
    request<Page<UserOut>>(`/users${qs(params)}`),
  createUser: (body: UserCreate) => request<UserOut>('/users', json('POST', body)),
  updateUser: (id: number, body: UserUpdate) =>
    request<UserOut>(`/users/${id}`, json('PATCH', body)),
  deleteUser: (id: number) => request<void>(`/users/${id}`, { method: 'DELETE' }),
  resetUserPassword: (id: number, password: string) =>
    request<void>(`/users/${id}/reset-password`, json('POST', { password })),
};

export type RealApi = typeof realApi;
