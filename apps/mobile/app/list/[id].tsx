import React, { useCallback } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ListDetail } from '../../components/lists/ListDetail';

/**
 * Pushed list screen (phones, iPad compact/medium widths, and skylite:// deep
 * links). The body lives in ListDetail so the Lists tab can embed it in its
 * detail pane at expanded widths; this route sets the stack header options
 * (via ListDetail) and goes back once the list is deleted.
 */
export default function ListDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const handleDeleted = useCallback(() => router.back(), [router]);

  return <ListDetail id={id} onDeleted={handleDeleted} />;
}
