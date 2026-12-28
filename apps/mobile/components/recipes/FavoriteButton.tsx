import React from 'react';
import { TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, MIN_TAP_TARGET } from '../../theme';

interface FavoriteButtonProps {
  favorite: boolean;
  onPress: () => void;
  /** What VoiceOver calls it; the state is said as "selected". */
  label: string;
}

/** The heart of a recipe: filled when it is a favorite, outlined when not. */
export function FavoriteButton({ favorite, onPress, label }: FavoriteButtonProps) {
  const { accent, colors } = useAppTheme();

  return (
    <TouchableOpacity
      style={styles.button}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: favorite }}
    >
      <Ionicons name={favorite ? 'heart' : 'heart-outline'} size={22} color={favorite ? accent : colors.textSecondary} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
