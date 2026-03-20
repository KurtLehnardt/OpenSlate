import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useHousehold } from '../contexts/HouseholdContext';

/**
 * Subscribe to realtime changes for tasks, lists, list_items, and meals.
 * Invalidates relevant TanStack Query caches on any change.
 */
export function useRealtime() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  useEffect(() => {
    if (!household?.id) return;

    const channel = supabase
      .channel(`household:${household.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `household_id=eq.${household.id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['tasks', household.id] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_completions' },
        () => {
          queryClient.invalidateQueries({ queryKey: ['tasks', household.id] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lists', filter: `household_id=eq.${household.id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['lists', household.id] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'list_items' },
        () => {
          queryClient.invalidateQueries({ queryKey: ['lists', household.id] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meals', filter: `household_id=eq.${household.id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['meals', household.id] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'recipes', filter: `household_id=eq.${household.id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['recipes', household.id] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [household?.id, queryClient]);
}
