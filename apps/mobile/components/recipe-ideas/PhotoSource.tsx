import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Text, TextInput, useTextSize } from '../ui/Text';
import { useFridgePhotos } from '../../hooks/useFridgePhotos';
import { useAnnounce } from '../../hooks/useAnnounce';
import { PREPARING_PHOTOS, useSendPhotos } from '../../hooks/useSendPhotos';
import { logError } from '../../lib/logger';
import { isChosen, typedNames, typedProblem } from '../../lib/recipe-ideas/chosen';
import { MAX_PHOTOS, PhotoNotRead, type PhotoFrom, type PhotoReader } from '../../lib/recipe-ideas/photo';
import { endedText, foundInPhoto, foundInPhotoSpoken, lookingText, MAYBE_NOTE, MAYBE_TITLE, PHOTO_HINT, PHOTO_LIMITS, photoProblem } from '../../lib/recipe-ideas/photo-words';
import { spacing, useAppTheme, type Palette } from '../../theme';
import { SendPhotoSheets } from '../ai/SendPhotoSheets';
import { CHIP_HEIGHT, IngredientChips } from './IngredientChips';
import type { PhotoSourceProps } from './sources';

/**
 * "Photo" on "What can I make?" (docs/specs/recipe-ideas.md 5.4): the button, and under the row of sources the photos and
 * what was found in them. Found names are suggestions. The likely ones go to the chips of the screen, where a tap
 * removes them, the others are offered under "Maybe". Nothing is looked up before "Show ideas".
 *
 * The family's own AI service reads the photos, one request for each, and a parent sees and approves each one before
 * (hooks/useSendPhotos.ts). Nothing on the device can read them well enough (docs/research/fridge-photo).
 */
export function PhotoSource(props: PhotoSourceProps) {
  const { question, preparing, asking, send, answer, hide } = useSendPhotos();
  const busyText = preparing ? PREPARING_PHOTOS : asking && lookingText(asking);
  useAnnounce(busyText);
  // One reader for as long as the button is there: it looks up what is current.
  const latest = useRef({ send, asking });
  latest.current = { send, asking };
  const [reader] = useState<PhotoReader>(() => ({
    // Its size was looked at when it was picked (lib/recipe-ideas/photo.ts).
    read: async (uri, signal) => {
      const result = await latest.current.send('photo', [{ uri }], signal);
      if (result.kind !== 'read') throw new PhotoNotRead(result.kind === 'failed' ? result.text : null);
      return { sure: result.answer.foods, maybe: result.answer.maybe };
    },
    endedBy: (why) => (latest.current.asking ? endedText(why) : null),
  }));
  return (
    <>
      <WithReader {...props} reader={reader} busyText={busyText} />
      <SendPhotoSheets question={question} onHide={hide} onAnswer={answer} />
    </>
  );
}

function WithReader({ reader, busyText, onAdd, known, chosen, missing, selected, onSelect }: PhotoSourceProps & { reader: PhotoReader; busyText: string | null }) {
  const { accent, colors, isDark } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['button', 'panel', 'row', 'field', 'link']), [colors, roomy]);
  const { state, add, accept, cancel, clear } = useFridgePhotos(reader, onAdd, missing);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!selected) clear();
  }, [selected, clear]);

  const problem = state.problem && photoProblem(state.problem);
  const found = foundInPhoto(state);
  // Said once for each reading, not again for each chip that is tapped after it.
  const [wasBusy, setWasBusy] = useState(state.busy);
  const [said, setSaid] = useState<string | null>(null);
  if (wasBusy !== state.busy) {
    setWasBusy(state.busy);
    if (state.busy === null) setSaid([problem?.text, wasBusy === 'reading' ? foundInPhotoSpoken(state) : null].filter(Boolean).join(' ') || null);
    else setSaid(null);
  }
  useEffect(() => {
    // Android: the live regions speak for themselves.
    if (said !== null && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(said);
  }, [said]);

  const typedWrong = typedProblem(draft);
  const addTyped = () => {
    const names = typedNames(draft, known);
    if (typedWrong !== null || names.length === 0) return;
    onAdd(names);
    setDraft('');
  };
  const select = () => {
    Keyboard.dismiss();
    onSelect();
  };
  const openSettings = () => void Linking.openSettings().catch((error: unknown) => logError('recipe-ideas', error, { op: 'open-settings' }));

  const button = (label: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity
      style={[styles.button, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </TouchableOpacity>
  );
  const from = (label: string, source: PhotoFrom) => button(label, () => add(source), state.busy !== null);
  const link = (label: string, onPress: () => void) => (
    <TouchableOpacity style={styles.link} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={[styles.linkText, { color: accent }]}>{label}</Text>
    </TouchableOpacity>
  );
  const maybe = state.maybe.filter((name) => !isChosen(chosen, name));

  return (
    <>
      <TouchableOpacity
        style={[styles.button, selected && { borderColor: accent, borderWidth: 2 }]}
        onPress={select}
        accessibilityRole="button"
        accessibilityLabel="Photo"
        accessibilityHint="Finds ingredients in a photo of your fridge"
        accessibilityState={{ selected }}
      >
        <Text style={[styles.buttonText, selected && styles.strong]}>Photo</Text>
      </TouchableOpacity>

      {selected ? (
        <View style={styles.panel}>
          {state.photos.length > 0 ? (
            <View style={styles.row}>
              {state.photos.map((uri, i) => (
                // The only copy is the file itself, which is deleted: no other one on the disk or in memory.
                <Image
                  key={uri}
                  source={{ uri }}
                  style={styles.photo}
                  contentFit="contain"
                  cachePolicy="none"
                  recyclingKey={uri}
                  enforceEarlyResizing
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={`Your photo ${i + 1} of ${state.photos.length}`}
                />
              ))}
            </View>
          ) : null}

          {state.busy === 'reading' ? (
            <>
              {busyText ? (
                <Text style={styles.message} accessibilityLiveRegion="polite">
                  {busyText}
                </Text>
              ) : null}
              {link('Cancel', cancel)}
            </>
          ) : state.photos.length < MAX_PHOTOS ? (
            <>
              <Text style={styles.message}>{PHOTO_HINT}</Text>
              <View style={styles.row}>
                {from('Take a photo', 'camera')}
                {from('Choose a photo', 'library')}
              </View>
            </>
          ) : null}

          {problem ? (
            <>
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {problem.text}
              </Text>
              {problem.settings ? link('Open Settings', openSettings) : null}
            </>
          ) : null}

          {found ? (
            <>
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {found}
              </Text>
              {maybe.length > 0 ? (
                <>
                  <Text style={styles.heading} accessibilityRole="header">
                    {MAYBE_TITLE}
                  </Text>
                  <Text style={styles.message}>{MAYBE_NOTE}</Text>
                  <IngredientChips names={maybe} chosen={false} maybe onPress={accept} />
                </>
              ) : null}
              <View style={styles.row}>
                <TextInput
                  style={styles.field}
                  value={draft}
                  onChangeText={setDraft}
                  onSubmitEditing={addTyped}
                  submitBehavior="submit"
                  placeholder="Add what is missing"
                  placeholderTextColor={colors.placeholder}
                  keyboardAppearance={isDark ? 'dark' : 'light'}
                  returnKeyType="done"
                  autoCapitalize="none"
                  accessibilityLabel="Add what is missing"
                />
                {button('Add', addTyped)}
              </View>
              {typedWrong !== null ? (
                <Text style={styles.message} accessibilityLiveRegion="polite">
                  {typedWrong}
                </Text>
              ) : null}
              <Text style={styles.message}>{PHOTO_LIMITS}</Text>
            </>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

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
    disabled: { opacity: 0.5 },
    strong: { fontWeight: '700' },
    // The whole width, so that it stands under the row of sources.
    panel: { width: '100%', gap: spacing.sm, paddingTop: spacing.xs },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
    photo: { flexGrow: 1, flexBasis: 160, maxWidth: 360, height: 220, borderRadius: 10 },
    heading: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    message: { flexShrink: 1, fontSize: 16, color: colors.textSecondary },
    field: {
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 180,
      minHeight: CHIP_HEIGHT,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderInput,
      backgroundColor: colors.surface,
      color: colors.textPrimary,
      paddingHorizontal: 14,
      fontSize: 16,
    },
    link: { alignSelf: 'flex-start', minHeight: CHIP_HEIGHT, minWidth: CHIP_HEIGHT, justifyContent: 'center' },
    linkText: { fontSize: 16, fontWeight: '600' },
  });
