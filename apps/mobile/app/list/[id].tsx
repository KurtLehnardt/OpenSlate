import React, { useCallback } from 'react';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { ListDetail } from '../../components/lists/ListDetail';
import { useLeaveScreen } from '../../components/layout/useLeaveScreen';

/**
 * Pushed list screen (phones, iPad compact/medium widths, and skylite:// deep
 * links). The body lives in ListDetail so the Lists tab can embed it in its
 * detail pane at expanded widths; this route sets the stack header options
 * (via ListDetail) and goes back once the list is deleted.
 *
 * `?add=1` asks for the keyboard in the add field (the Today screen's "Add"). A link is input from outside: it moves
 * the focus and nothing else, and only that value counts. It is cleared once used, so that the same link works again.
 *
 * Started by a link, its back button leads to the Lists tab (useLeaveScreen, issue #481).
 */
export default function ListDetailScreen() {
  const { id, add } = useLocalSearchParams<{ id: string; add?: string }>();
  // The screen's own setParams: router.setParams would act on whatever screen is focused by then.
  const navigation = useNavigation();
  const addUsed = useCallback(() => navigation.setParams({ add: undefined } as never), [navigation]);
  const { leave, header } = useLeaveScreen('/(tabs)/lists', 'Shows all lists');

  return (
    <>
      {header}
      <ListDetail id={id} focusAdd={add === '1'} onAddFocused={addUsed} onDeleted={leave} />
    </>
  );
}
