import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { useListening } from '../../hooks/useListening';
import { logError } from '../../lib/logger';
import {
  hintsFrom,
  leftoverText,
  LISTENING_TEXT,
  problemText,
  resultSpoken,
  resultText,
  STARTING_TEXT,
} from '../../lib/recipe-ideas/speak-words';
import { canAddUnclear, splitSpoken, type Spoken } from '../../lib/recipe-ideas/spoken';
import { spacing, useAppTheme, type Palette } from '../../theme';
import { CHIP_HEIGHT } from './IngredientChips';
import type { SpeakSourceProps } from './sources';

/** What was said, split. `unclear` gets shorter as the person decides. */
interface Result {
  text: string;
  spoken: Spoken;
}

/**
 * "Speak" on "What can I make?" (docs/specs/recipe-ideas.md 5.3): the button, and under the row of sources what is heard.
 * The button is "Done" while the microphone is on, so that VoiceOver's focus is already there. Found names go to the
 * chips of the screen, where they can be corrected; nothing is looked up before "Show ideas".
 */
export function SpeakSource({ onAdd, onMissing, known, selected, onSelect }: SpeakSourceProps) {
  const { accent, colors } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['button', 'panel', 'choices', 'link']), [colors, roomy]);
  const { state, start, done, leave } = useListening(useCallback(() => hintsFrom(known), [known]));
  const [result, setResult] = useState<Result | null>(null);

  // Each listening is read once, with the names known then.
  const read = useRef<unknown>(null);
  useEffect(() => {
    if (state.at !== 'heard' || read.current === state) return;
    read.current = state;
    const spoken = splitSpoken(state.text, known);
    setResult({ text: state.text, spoken });
    if (spoken.have.length > 0) onAdd(spoken.have.map((h) => h.name));
    if (spoken.dontHave.length > 0) onMissing(spoken.dontHave);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(resultSpoken(state.text, spoken));
  }, [state, known, onAdd, onMissing]);

  const problem = state.at === 'refused' || state.at === 'failed' ? problemText(state) : null;
  const problemSaid = problem?.text;
  useEffect(() => {
    if (problemSaid !== undefined && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(problemSaid);
  }, [problemSaid]);

  useEffect(() => {
    if (!selected) leave();
  }, [selected, leave]);

  const on = state.at === 'starting' || state.at === 'listening' || state.at === 'finishing';
  const press = () => {
    if (on) return done();
    setResult(null);
    onSelect();
    start();
  };
  const settle = (name: string, add: boolean) => {
    if (add) onAdd([name]);
    setResult((r) => r && { ...r, spoken: { ...r.spoken, unclear: r.spoken.unclear.filter((u) => u !== name) } });
  };
  const openSettings = () => void Linking.openSettings().catch((error: unknown) => logError('recipe-ideas', error, { op: 'open-settings' }));

  const heard = state.at === 'heard' ? result : null;
  const leftover = heard && leftoverText(heard.spoken);
  const link = (label: string, text: string, onPress: () => void) => (
    <TouchableOpacity style={styles.link} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={[styles.linkText, { color: accent }]}>{text}</Text>
    </TouchableOpacity>
  );

  return (
    <>
      <TouchableOpacity
        style={[styles.button, on ? { backgroundColor: accent, borderColor: accent } : selected && { borderColor: accent, borderWidth: 2 }]}
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={on ? 'Done' : 'Speak'}
        accessibilityHint={on ? 'Turns the microphone off' : 'Turns the microphone on, to say what you have'}
        accessibilityState={{ selected }}
      >
        <Text style={[styles.buttonText, selected && styles.strong, on && { color: colors.textOnAccent }]}>{on ? 'Done' : 'Speak'}</Text>
      </TouchableOpacity>

      {selected && state.at !== 'idle' ? (
        <View style={styles.panel}>
          {state.at === 'starting' ? <Text style={styles.message}>{STARTING_TEXT}</Text> : null}
          {state.at === 'listening' || state.at === 'finishing' ? (
            <>
              {/* No live region here: VoiceOver would read the words into the microphone. */}
              <View style={styles.listening}>
                {state.at === 'listening' ? <View style={styles.dot} /> : null}
                <Text style={styles.message}>{state.at === 'listening' ? LISTENING_TEXT : STARTING_TEXT}</Text>
              </View>
              {state.text !== '' ? (
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Text style={styles.words}>{state.text}</Text>
                </View>
              ) : null}
            </>
          ) : null}

          {problem ? (
            <>
              <Text style={styles.message}>{problem.text}</Text>
              {problem.settings ? link('Open Settings', 'Open Settings', openSettings) : null}
            </>
          ) : null}

          {heard ? (
            <>
              <Text style={styles.message}>{resultText(heard.text, heard.spoken)}</Text>
              {heard.text !== '' ? <Text style={styles.words}>{`Heard: ${heard.text}`}</Text> : null}
              {leftover ? <Text style={styles.message}>{leftover}</Text> : null}
              {heard.spoken.unclear.map((name) => (
                <View key={name} style={styles.unclear}>
                  <Text style={styles.message}>{`Not understood: ${name}`}</Text>
                  <View style={styles.choices}>
                    {canAddUnclear(name) ? link(`Add ${name} anyway`, 'Add anyway', () => settle(name, true)) : null}
                    {link(`Leave out ${name}`, 'Leave out', () => settle(name, false))}
                  </View>
                </View>
              ))}
            </>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const DOT = 12;

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    button: {
      minHeight: CHIP_HEIGHT,
      minWidth: CHIP_HEIGHT,
      paddingHorizontal: spacing.lg,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
    },
    buttonText: { fontSize: 16, color: colors.textPrimary },
    strong: { fontWeight: '700' },
    // The whole width, so that it stands under the row of sources.
    panel: { width: '100%', gap: spacing.sm, paddingTop: spacing.xs },
    listening: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    dot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.danger },
    message: { flexShrink: 1, fontSize: 16, color: colors.textSecondary },
    words: { fontSize: 20, color: colors.textPrimary },
    unclear: { gap: spacing.xs },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
    link: { alignSelf: 'flex-start', minHeight: CHIP_HEIGHT, minWidth: CHIP_HEIGHT, justifyContent: 'center' },
    linkText: { fontSize: 16, fontWeight: '600' },
  });
