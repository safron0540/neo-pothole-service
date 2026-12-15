import { absoluteApiUrl } from '../config';
import type { Report, StatusEvent } from '../types';
import type { ApiReport, StatusCode } from './types';

const statusLabels: Record<StatusCode, Report['status']> = {
  on_review: 'На проверке',
  accepted: 'Принято',
  rejected: 'Отклонено',
  needs_clarification: 'Требует уточнения',
  in_progress: 'В работе',
  done: 'Выполнено',
};

function toEvent(event: NonNullable<ApiReport['history']>[number]): StatusEvent {
  const to = event.payload.to;
  const status = typeof to === 'string' && Object.prototype.hasOwnProperty.call(statusLabels, to)
    ? statusLabels[to as StatusCode]
    : undefined;
  const message = status ?? (event.type === 'created' ? 'Заявка создана' : event.type);
  return { at: event.created_at, text: `${event.actor} — ${message}` };
}

export function toReport(raw: ApiReport): Report {
  return {
    id: raw.id,
    address: raw.address ?? 'Адрес не определён',
    status: statusLabels[raw.status.code],
    createdAt: raw.detected_at,
    defectClass: raw.defect_class === 'big' ? 'Большая' : 'Маленькая',
    lat: raw.location?.lat ?? null,
    lng: raw.location?.lon ?? null,
    comment: raw.citizen_comment ?? undefined,
    history: (raw.history ?? []).map(toEvent),
    photoBeforeUrl: raw.photo_before_url ? absoluteApiUrl(raw.photo_before_url) : undefined,
    photoAfterUrl: raw.photo_after_url ? absoluteApiUrl(raw.photo_after_url) : undefined,
  };
}
