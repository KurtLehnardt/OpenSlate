import React, { useCallback, useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ListDetail } from '../../components/lists/ListDetail';
import { MIN_TAP_TARGET, useAppTheme } from '../../theme';

/**
 * Pushed list screen (phones, iPad compact/medium widths, and skylite:// deep
 * links). The body lives in ListDetail so the Lists tab can embed it in its
 * detail pane at expanded widths; this route sets the stack header options
 * (via ListDetail) and goes back once the list is deleted.
 *
 * A link that starts the app opens this screen with nothing behind it, and the
 * stack then draws no back button: this route's own one leads to the Lists tab
 * (issue #481).
 */
export default function ListDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const [nothingBehind] = useState(() => !router.canGoBack());
  const leave = useCallback(
    () => (nothingBehind ? router.replace('/(tabs)/lists') : router.back()),
    [router, nothingBehind]
  );

  return (
    <>
      {nothingBehind ? (
        <Stack.Screen
          options={{
            headerLeft: () => (
              <TouchableOpacity
                onPress={leave}
                style={styles.back}
                accessibilityRole="button"
                accessibilityLabel="Back"
                accessibilityHint="Shows all lists"
              >
                <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
              </TouchableOpacity>
            ),
          }}
        />
      ) : null}
      <ListDetail id={id} onDeleted={leave} />
    </>
  );
}

const styles = StyleSheet.create({
  back: {
    minWidth: MIN_TAP_TARGET,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
