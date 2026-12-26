import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { itemsInOrder } from '../../lib/list-sections';
import type { ListSection } from '../../lib/db/repos/types';
import { withCounts, type ListWithItems } from './listCounts';

export type { ListWithItems };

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

/** One list with its sections (#250). `items` are in the order the screen shows them: those without a section first. */
export type ListDetailData = ListWithItems & { sections: ListSection[] };

export function useListDetailQuery(listId: string | undefined) {
  return useQuery({
    queryKey: ['list-detail', listId],
    queryFn: async (): Promise<ListDetailData | null> => {
      if (!listId) return null;
      const repos = await getRepos();
      const list = await repos.lists.get(listId);
      if (!list) return null;
      const sections = await repos.listSections.list(listId);
      const items = itemsInOrder(sections, await repos.listItems.list(listId));
      return withCounts({ ...list, items, sections });
    },
    enabled: !!listId,
  });
}
