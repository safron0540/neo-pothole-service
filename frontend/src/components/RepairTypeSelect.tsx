import type { RepairType } from '../api/types';
import { Dropdown } from './Dropdown';

import { repairLabels } from '../data/repairLabels';

export function RepairTypeSelect({ value, onChange }: {
  value: RepairType;
  onChange: (value: RepairType) => void;
}) {
  return (
    <Dropdown ariaLabel="Тип ремонта" value={value} wrapperClassName="w-full"
      className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm"
      onChange={v => onChange(v as RepairType)}>
      {Object.entries(repairLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </Dropdown>
  );
}
