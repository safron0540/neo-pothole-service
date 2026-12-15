export const MAP_TILE_URL = import.meta.env.VITE_MAP_TILE_URL || '/tiles/{z}/{x}/{y}.png';

// Подпись об авторстве данных обязательна по лицензии OpenStreetMap (ODbL). Текст можно заменить через
// VITE_MAP_ATTRIBUTION, если на стенде используется другой источник.
export const MAP_ATTRIBUTION: string =
  (import.meta.env.VITE_MAP_ATTRIBUTION as string | undefined) || '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
