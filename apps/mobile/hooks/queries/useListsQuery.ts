import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { List, ListItem } from '../../../../src/types/database';

export interface ListWithItems extends List {
  items: ListItem[];
  checkedCount: number;
  totalCount: number;
}

export function useListsQuery() {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['lists', household?.id],
    queryFn: async (): Promise<ListWithItems[]> => {
      if (!household?.id) return [];

      const { data: lists, error: listsError } = await supabase
        .from('lists')
        .select('*')
        .eq('household_id', household.id)
        .order('sort_order', { ascending: true });

      if (listsError) throw listsError;
      if (!lists || lists.length === 0) return [];

      const listIds = lists.map((l) => l.id);
      const { data: items, error: itemsError } = await supabase
        .from('list_items')
        .select('*')
        .in('list_id', listIds)
        .order('sort_order', { ascending: true });

      if (itemsError) throw itemsError;

      return lists.map((list) => {
        const listItems = (items ?? []).filter((i) => i.list_id === list.id);
        return {
          ...list,
          items: listItems,
          checkedCount: listItems.filter((i) => i.checked).length,
          totalCount: listItems.length,
        };
      });
    },
    enabled: !!household?.id,
  });
}

export function useListDetailQuery(listId: string | undefined) {
  return useQuery({
    queryKey: ['list-detail', listId],
    queryFn: async (): Promise<ListWithItems | null> => {
      if (!listId) return null;

      const { data: list, error: listError } = await supabase
        .from('lists')
        .select('*')
        .eq('id', listId)
        .single();

      if (listError) throw listError;

      const { data: items, error: itemsError } = await supabase
        .from('list_items')
        .select('*')
        .eq('list_id', listId)
        .order('sort_order', { ascending: true });

      if (itemsError) throw itemsError;

      const listItems = items ?? [];
      return {
        ...list,
        items: listItems,
        checkedCount: listItems.filter((i) => i.checked).length,
        totalCount: listItems.length,
      };
    },
    enabled: !!listId,
  });
}
