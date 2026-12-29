import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useAnnounce } from '../../hooks/useAnnounce';
import type { AiPlan } from '../../hooks/useAiPlan';
import { MAX_WISH_CHARS } from '../../lib/ai/payload';
import { PROVIDERS } from '../../lib/ai/providers';
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme';
import { Text, TextInput } from '../ui/Text';

/**
 * "Ask AI to change this plan" (docs/specs/recipe-ideas.md, 5.6). Nothing at all is drawn while AI is not set up, but
 * for what is left of an earlier request: its message and "Undo AI changes".
 */
export function PlanAiPanel({ ai }: { ai: AiPlan }) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { product, company } = PROVIDERS[ai.provider];
  const busyText = `Asking ${product}...`;
  useAnnounce(ai.asking ? busyText : ai.message);

  const form = ai.available || ai.asking;
  if (!form && ai.message === null && !ai.canUndo) return null;

  const button = (label: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity
      style={[styles.button, { borderColor: accent }, disabled && styles.dim]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, { color: accent }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.box}>
      <Text style={styles.title} accessibilityRole="header">
        Ask AI to change this plan
      </Text>
      {form ? (
        <>
          <Text style={styles.text}>{`${product} chooses among your own recipes. Meals that you locked, chose or left empty stay as they are.`}</Text>
          <TextInput
            style={styles.input}
            value={ai.wish}
            onChangeText={ai.setWish}
            editable={!ai.asking}
            maxLength={MAX_WISH_CHARS}
            multiline
            placeholder="For example: one soup, and fish on Friday"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Your wish for this plan"
          />
          <TouchableOpacity
            style={styles.link}
            onPress={() => ai.setPreviewOpen(!ai.previewOpen)}
            accessibilityRole="button"
            accessibilityLabel="See exactly what is sent"
            accessibilityState={{ expanded: ai.previewOpen }}
          >
            <Text style={[styles.buttonText, { color: accent }]}>See exactly what is sent</Text>
          </TouchableOpacity>
          {ai.previewOpen ? (
            <View style={styles.preview}>
              {typeof ai.preview === 'object' && ai.preview ? (
                <>
                  <Text style={styles.text}>
                    {`This is the whole text of the request to ${company}. The key, the name of the model and the form the answer must have are sent with it.`}
                  </Text>
                  <Text selectable style={styles.previewText}>
                    {ai.preview.text}
                  </Text>
                </>
              ) : (
                <Text style={styles.text}>{ai.preview === 'none' ? 'There is no request to show for this plan.' : 'Putting the request together...'}</Text>
              )}
            </View>
          ) : null}
          {ai.asking ? (
            <View style={styles.row} accessibilityLiveRegion="polite">
              <ActivityIndicator color={accent} />
              <Text style={styles.text}>{busyText}</Text>
              {button('Cancel the request', ai.cancel)}
            </View>
          ) : (
            button(`Ask ${product}`, ai.ask, !ai.canAsk)
          )}
          {!ai.asking && !ai.hasPlaces ? <Text style={styles.text}>There is no meal in this plan that AI could change.</Text> : null}
        </>
      ) : null}
      {ai.message && !ai.asking ? (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {ai.message}
        </Text>
      ) : null}
      {ai.canUndo && !ai.asking ? button('Undo AI changes', ai.undo) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { gap: spacing.sm, padding: spacing.md, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    title: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    text: { fontSize: 14, color: colors.textSecondary, flexShrink: 1 },
    message: { fontSize: 15, color: colors.textPrimary },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    preview: { gap: spacing.sm, padding: spacing.md, borderRadius: 10, backgroundColor: colors.background },
    previewText: { fontSize: 13, color: colors.textSecondary },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },
    buttonText: { fontSize: 15, fontWeight: '600' },
    dim: { opacity: 0.5 },
  });
