import { useCallback, useState } from 'react';

// В контракте API v1 у подрядчика нет поля «район» (есть только зона-полигон), поэтому привязка
// «подрядчик → район» из экранов «Подрядчики и зоны» и «Управление подрядчиками» хранится в браузере.
// Когда в API появится поле, достаточно заменить load/save на запросы.
const KEY = 'api_contractor_districts';

export type ContractorDistricts = Record<number, number>; // id подрядчика → id района

function load(): ContractorDistricts {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as ContractorDistricts;
  } catch {
    /* повреждённое значение — игнорируем */
  }
  return {};
}

export function useContractorDistricts() {
  const [assignments, setAssignments] = useState<ContractorDistricts>(load);

  const save = useCallback((next: ContractorDistricts) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* хранилище недоступно — оставляем только в памяти */
    }
    setAssignments(next);
  }, []);

  return { assignments, save };
}
