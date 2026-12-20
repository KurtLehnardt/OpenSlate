import type { ListItem } from '@skylite/shared';
import type { ListRecord } from '../../lib/db/rows';

/** list_type (schema v3) comes with every list: 'shopping', 'todo' or 'other'. */
export interface ListWithItems extends ListRecord {
  items: ListItem[];
  checkedCount: number;
  totalCount: number;
}

export function withCounts<T extends ListRecord & { items: ListItem[] }>(list: T): T & { checkedCount: number; totalCount: number } {
  return {
    ...list,
    checkedCount: list.items.filter((i) => i.checked).length,
    totalCount: list.items.length,
  };
}
