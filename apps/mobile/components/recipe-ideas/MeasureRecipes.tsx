import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Share, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { CASES, measurementText, measureRecipes } from '../../lib/ai/measure-apple';
import { logError } from '../../lib/logger';
import { getOnDeviceModel } from '../../modules/openslate-foundation-models';
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme';
import { Text } from '../ui/Text';

const AWAKE = 'measure-recipes';

/**
 * Development builds only: asks Apple's model for the recipes of 20 made-up families and counts what passes the check
 * (docs/specs/recipe-ideas.md, section 13). Numbers and codes, never a word of a recipe, and nothing of this household.
 */
export function MeasureRecipes() {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setBusy(false);
  }, []);
  useFocusEffect(useCallback(() => stop, [stop]));
  useEffect(() => {
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') stop();
    });
    return () => app.remove();
  }, [stop]);

  const start = async () => {
    const model = getOnDeviceModel();
    if (!model || running.current) return;
    const request = new AbortController();
    running.current = request;
    setBusy(true);
    setText('');
    try {
      // It takes some minutes, and a locked phone stops it.
      await activateKeepAwakeAsync(AWAKE);
      const status = await model.statusAsync();
      const system = `${Platform.OS} ${Platform.Version}`;
      await measureRecipes(model, () => performance.now(), request.signal, (results) => setText(measurementText(results, status, system)));
    } catch (error) {
      logError('recipe-ideas', error, { op: 'measure' });
    } finally {
      deactivateKeepAwake(AWAKE).catch(() => undefined);
      if (running.current === request) stop();
    }
  };

  const button = (label: string, onPress: () => void) => (
    <TouchableOpacity style={styles.button} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={[styles.buttonText, { color: accent }]}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">
        Measure the model (development builds)
      </Text>
      <Text style={styles.note}>{`${CASES.length} recipes for made-up families. Only numbers are shown, and nothing is stored.`}</Text>
      {busy ? button('Stop measuring', stop) : button('Measure', () => void start())}
      {text !== '' ? (
        <>
          <Text style={styles.numbers} selectable>
            {text}
          </Text>
          {button('Share the numbers', () => void Share.share({ message: text }).catch((error: unknown) => logError('recipe-ideas', error, { op: 'share' })))}
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, marginTop: spacing.xl, gap: spacing.sm },
    title: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    note: { fontSize: 13, color: colors.textSecondary },
    numbers: { fontSize: 14, color: colors.textPrimary },
    button: { alignSelf: 'flex-start', minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center' },
    buttonText: { fontSize: 16, fontWeight: '600' },
  });
