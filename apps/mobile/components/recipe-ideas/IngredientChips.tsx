import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { spacing, useAppTheme, type Palette } from '../../theme';

/** At least 48 pt, the target size on the wall, on every device. */
export const CHIP_HEIGHT = 48;

interface Props {
  names: readonly string[];
  /** A chosen chip is removed by a tap (×), an offered one is added (+): the sign says it, not the colour alone. */
  chosen: boolean;
  /** "You said you don't have": these are removed by a tap too, but nobody chose them. */
  missing?: boolean;
  /** Offered because a photo may show them. */
  maybe?: boolean;
  onPress: (name: string) => void;
  /** After the last chip, in the same row. */
  children?: React.ReactNode;
}

/** A wrapping row of ingredient chips (docs/specs/recipe-ideas.md 5.2). */
export function IngredientChips({ names, chosen, missing = false, maybe = false, onPress, children }: Props) {
  const { accent, colors } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['row', 'chip']), [colors, roomy]);
  return (
    <View style={styles.row}>
      {names.map((name) => (
        <TouchableOpacity
          key={name}
          style={[styles.chip, chosen && !missing && { borderColor: accent, borderWidth: 2 }]}
          onPress={() => onPress(name)}
          accessibilityRole="button"
          accessibilityLabel={`${name}, ${missing ? "you don't have it" : chosen ? 'chosen' : maybe ? 'maybe' : 'not chosen'}`}
          accessibilityHint={chosen ? 'Double tap to remove' : 'Double tap to add'}
        >
          <Text style={styles.text}>{chosen ? `${name}  ×` : `+  ${name}`}</Text>
        </TouchableOpacity>
      ))}
      {children}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      minHeight: CHIP_HEIGHT,
      minWidth: CHIP_HEIGHT,
      maxWidth: '100%',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.xs,
      borderRadius: CHIP_HEIGHT / 2,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
    },
    text: { fontSize: 16, color: colors.textPrimary, textAlign: 'center' },
  });
