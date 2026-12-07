import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { List, ListItem } from '@openslate/shared';

export interface ListWithItems extends List {
  items: ListItem[];
  checkedCount: number;
  totalCount: number;
}

function withCounts<T extends List & { items: ListItem[] }>(list: T): T & { checkedCount: number; totalCount: number } {
  return {
    ...list,
    checkedCount: list.items.filter((i) => i.checked).length,
    totalCount: list.items.length,
  };
}

export function useListsQuery() {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['lists', household?.id],
    queryFn: async (): Promise<ListWithItems[]> => {
      if (!household?.id) return [];
      const repos = await getRepos();
      const lists = await repos.lists.listWithItems(household.id);
      return lists.map(withCounts);
    },
    enabled: !!household?.id,
  });
}

export function useListDetailQuery(listId: string | undefined) {
  return useQuery({
    queryKey: ['list-detail', listId],
    queryFn: async (): Promise<ListWithItems | null> => {
      if (!listId) return null;
      const repos = await getRepos();
      const list = await repos.lists.get(listId);
      if (!list) return null;
      const items = await repos.listItems.list(listId);
      return withCounts({ ...list, items });
    },
    enabled: !!listId,
  });
}
