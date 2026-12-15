import type { Role, TokenPair } from './types';

// Событие, по которому App возвращает пользователя на страницу входа
export const AUTH_EXPIRED_EVENT = 'auth:expired';
export const AUTH_EXPIRED_STORAGE_KEY = 'neo_session_expired_at';

// Контракт ошибок: { code, message (по-русски), details }
export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;
  constructor(message: string, status: number, code = 'unknown', details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ---------- Хранилище сессии ----------
export const KEYS = {
  access: 'access_token',
  refresh: 'refresh_token',
  role: 'user_role',
  contractor: 'contractor_id',
  sessionId: 'neo_session_id',
} as const;

export const session = {
  get id() {
    return localStorage.getItem(KEYS.sessionId);
  },
  get accessToken() {
    return localStorage.getItem(KEYS.access);
  },
  get accessExpiresAt(): number | null {
    const payload = this.accessToken?.split('.')[1];
    if (!payload) return null;
    try {
      const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
      return typeof decoded.exp === 'number' && Number.isFinite(decoded.exp) ? decoded.exp * 1_000 : null;
    } catch {
      return null;
    }
  },
  get refreshToken() {
    return localStorage.getItem(KEYS.refresh);
  },
  get role(): Role | null {
    const r = localStorage.getItem(KEYS.role);
    return r === 'dispatcher' || r === 'contractor' ? r : null;
  },
  saveTokens(pair: Pick<TokenPair, 'access_token' | 'refresh_token'>) {
    localStorage.setItem(KEYS.access, pair.access_token);
    localStorage.setItem(KEYS.refresh, pair.refresh_token);
  },
  start(data: TokenPair) {
    localStorage.setItem(KEYS.role, data.role);
    if (data.contractor_id == null) localStorage.removeItem(KEYS.contractor);
    else localStorage.setItem(KEYS.contractor, String(data.contractor_id));
    localStorage.setItem(KEYS.sessionId, crypto.randomUUID?.() ?? String(performance.timeOrigin + performance.now()));
    this.saveTokens(data);
  },
  clear() {
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
  },
};
