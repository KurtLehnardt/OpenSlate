import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput, useTextSize } from '../../components/ui/Text';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { PantryToast, type ToastMessage } from '../../components/pantry/PantryToast';
import { CHIP_HEIGHT, IngredientChips } from '../../components/recipe-ideas/IngredientChips';
import { LeftoversBlock } from '../../components/recipe-ideas/LeftoversBlock';
import { LATER_SOURCES } from '../../components/recipe-ideas/sources';
import { ImportButton } from '../../components/recipes/ImportButton';
import { useHousehold } from '../../contexts/HouseholdContext';
import { usePantryActions } from '../../hooks/mutations/usePantryMutations';
import { usePantryQuery } from '../../hooks/queries/usePantryQuery';
import { useChosenIdeas, useKnownNames, type AskedIdeas } from '../../hooks/useChosenIdeas';
import { useHouseholdToday } from '../../hooks/useHouseholdToday';
import { useIdeaFacts } from '../../hooks/useIdeaFacts';
import { logError } from '../../lib/logger';
import { resolveMealPlanSettings } from '../../lib/meal-plan/settings';
import { findByName } from '../../lib/pantry-view';
import { ideaCapabilities } from '../../lib/recipe-ideas/capabilities';
import {
  addChosen,
  chosenKey,
  dropGone,
  foundText,
  ideaGroups,
  ideaLines,
  isChosen,
  keepChosen,
  leftOutText,
  nothingText,
  PUT_ASIDE_TEXT,
  pantryInUse,
  pantryOffer,
  removeChosen,
  startsBelow,
  suggestNames,
  typedNames,
  typedProblem,
} from '../../lib/recipe-ideas/chosen';
import { MISSING_NOTE, MISSING_TITLE } from '../../lib/recipe-ideas/speak-words';
import { stillOnHand } from '../../lib/recipe-ideas/stock';
import { toWallClock } from '../../lib/wallclock';
import { spacing, useAppTheme, type Palette } from '../../theme';
import { createSuggestCache, type Suggestion } from '@skylite/shared';

/** Pantry chips shown before "Show all": a full pantry would push the ideas far down. */
const OFFERED_AT_FIRST = 24;
const TOAST_MS = 8000;

/**
 * "What can I make?" (docs/specs/recipe-ideas.md 5.2): choose what you have, from the pantry, by
 * typing, by speaking or from a photo, and see which of the family's own recipes use it. Nothing is written to the pantry
 * without the button below the list.
 */
export default function WhatCanIMakeScreen() {
  const router = useRouter();
  const { household, timezone } = useHousehold();
  const { accent, colors, isDark } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(
    () => roomy(makeStyles(colors), ['content', 'row', 'block', 'group', 'card', 'source', 'fieldRow', 'field', 'show', 'link']),
    [colors, roomy],
  );
  const contentStyle = useContentStyle('reading');
  const today = useHouseholdToday();
  const { data: pantry } = usePantryQuery();
  const pantryActions = usePantryActions();
  // Lines of recipes that have been read, for the typing suggestions and the ideas.
  const [cache] = useState(createSuggestCache);
  const known = useKnownNames(cache);
  const can = ideaCapabilities(useIdeaFacts());

  const [chosen, setChosen] = useState<readonly string[]>([]);
  // "You said you don't have": for this search only. Never stored, and no food setting.
  const [missing, setMissing] = useState<readonly string[]>([]);
  const [mode, setMode] = useState<'pantry' | 'type' | 'speak' | 'photo' | null>(null);
  const [draft, setDraft] = useState('');
  const [asked, setAsked] = useState<AskedIdeas | null>(null);
  const [showAll, setShowAll] = useState(false);
  const field = useRef<React.ElementRef<typeof TextInput>>(null);
  // Set by "Type" and "+ Add": the keyboard opens then, and not just because the screen opened with the field.
  const [focusField, setFocusField] = useState(false);
  // A list that was shown belongs to the chips it was made from: after a change, ask again.
  const shown = asked && asked.chosen === chosen && asked.missing === missing ? asked : null;
  const found = useChosenIdeas(shown, cache);

  // On a phone the list starts under the fold: after a tap it is scrolled to, and on iOS said.
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const view = useRef({ offset: 0, height: 0 });
  const listAt = useRef(0);
  const tapped = useRef(false);
  useEffect(() => {
    if (!tapped.current || !found.ideas) return;
    tapped.current = false;
    // Android: the live regions speak for themselves.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(foundText(found.ideas.length));
    if (startsBelow(listAt.current, view.current, CHIP_HEIGHT)) scroll.current?.scrollTo({ y: listAt.current, animated: true });
  }, [found.ideas]);

  const staples = useMemo(() => resolveMealPlanSettings(household?.settings).staples, [household?.settings]);
  const offer = useMemo(() => (pantry ? pantryOffer(pantry, staples, today) : null), [pantry, staples, today]);

  // The screen opens with the pantry when the family uses it, else with typing (4.6).
  useEffect(() => {
    if (mode === null && pantry) setMode(pantryInUse(pantry, staples, today) ? 'pantry' : 'type');
  }, [mode, pantry, staples, today]);

  // What expires soon is chosen once, when the pantry is first opened. Not again after that, or a
  // chip somebody removed would come back.
  const preselected = useRef(false);
  // Chips that came from the pantry, by key. They go when their item expires or leaves it; typed ones stay.
  const fromPantry = useRef(new Set<string>());
  const addFromPantry = useCallback(
    (names: readonly string[]) =>
      setChosen((list) => {
        for (const name of names) if (!isChosen(list, name)) fromPantry.current.add(chosenKey(name));
        return addChosen(list, names);
      }),
    [],
  );
  // The last word counts: what somebody adds is no longer missing.
  const isBack = useCallback(
    (names: readonly string[]) => setMissing((list) => (names.some((n) => isChosen(list, n)) ? list.filter((m) => !isChosen(names, m)) : list)),
    [],
  );
  useEffect(() => {
    if (mode !== 'pantry' || !offer || preselected.current) return;
    preselected.current = true;
    addFromPantry(offer.soon.filter(stillOnHand(missing)));
  }, [mode, offer, addFromPantry, missing]);

  // A wall is left open over night: what is shown must still be true. A list that is up is worked out again.
  useEffect(() => {
    if (!pantry) return;
    const kept = dropGone(chosen, fromPantry.current, pantry, today);
    if (kept === chosen) return;
    setChosen(kept);
    setAsked((now) => (now && now.chosen === chosen && kept.length > 0 ? { ...now, chosen: kept } : null));
  }, [pantry, today, chosen]);

  const type = () => {
    setMode('type');
    setFocusField(true);
    field.current?.focus();
  };
  const speak = useCallback(() => {
    Keyboard.dismiss();
    setMode('speak');
  }, []);
  const photo = useCallback(() => setMode('photo'), []);
  // What a person says they have, typed or otherwise: it stays whatever the pantry says.
  const add = useCallback((names: readonly string[]) => {
    for (const name of names) fromPantry.current.delete(chosenKey(name));
    setChosen((list) => addChosen(list, names));
    isBack(names);
  }, [isBack]);
  const remove = useCallback((name: string) => {
    fromPantry.current.delete(chosenKey(name));
    setChosen((list) => removeChosen(list, name));
  }, []);
  const addMissing = useCallback((names: readonly string[]) => {
    // "No milk" also takes the pantry's "Whole milk" off, but not a chip that somebody typed or said.
    const there = stillOnHand(names);
    const pantryChips = new Set(fromPantry.current);
    setMissing((list) => addChosen(list, names));
    setChosen((list) => {
      const kept = list.filter((c) => !isChosen(names, c) && (there(c) || !pantryChips.has(chosenKey(c))));
      return kept.length === list.length ? list : kept;
    });
    for (const name of names) fromPantry.current.delete(chosenKey(name));
  }, []);

  const offerTapped = (name: string) => {
    addFromPantry([name]);
    isBack([name]);
  };

  const problem = mode === 'type' ? typedProblem(draft) : null;
  const addTyped = () => {
    const names = typedNames(draft, known);
    // Text with a part that cannot be taken stays in the field, under the reason.
    if (problem !== null || names.length === 0) return;
    add(names);
    setDraft('');
  };
  const addSuggested = (name: string) => {
    add([...typedNames(draft.slice(0, draft.lastIndexOf(',') + 1), known), name]);
    setDraft('');
  };
  const suggested = useMemo(() => suggestNames(known, draft, chosen), [known, draft, chosen]);

  const typed = mode === 'type' && problem === null ? typedNames(draft, known) : [];
  const canShow = chosen.length > 0 || typed.length > 0;
  const showIdeas = () => {
    // What is still in the field counts too.
    const list = addChosen(chosen, typed);
    if (list.length === 0) return;
    Keyboard.dismiss();
    if (typed.length > 0) {
      for (const name of typed) fromPantry.current.delete(chosenKey(name));
      setDraft('');
    }
    setChosen(list);
    const without = typed.length > 0 ? missing.filter((m) => !isChosen(typed, m)) : missing;
    setMissing(without);
    const now = toWallClock(new Date(), timezone);
    tapped.current = true;
    setAsked({ chosen: list, missing: without, minute: Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16)) });
  };

  const open = (idea: Suggestion) => {
    keepChosen(chosen, missing);
    router.push({ pathname: '/recipe/[id]', params: { id: idea.recipeId, from: 'ideas' } });
  };

  // --- "Add these to the pantry" ---
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );
  const tell = useCallback((next: ToastMessage) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    // Android: the toast's live region already speaks it.
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(next.text);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  const say = (text: string) => tell({ text });
  const notInPantry = useMemo(
    () => (pantry ? chosen.filter((name) => !findByName(pantry, name) && !isChosen(staples, name)) : []),
    [pantry, chosen, staples],
  );
  const adding = useRef(false);
  const addToPantry = async () => {
    if (adding.current) return;
    adding.current = true;
    const added: string[] = [];
    try {
      for (const name of notInPantry) {
        // A chip is a name already. Reading it as a line again would take "80/20" or "7" for an amount.
        await pantryActions.addLine({ ok: true, input: { name, mode: 'add' }, amount: '' });
        added.push(name);
      }
      if (added.length > 0) say(`Added to the pantry: ${added.join(', ')}.`);
    } catch (error) {
      logError('recipe-ideas', error);
      say('Could not add to the pantry. Please try again.');
    } finally {
      adding.current = false;
    }
  };

  const offered = mode === 'pantry' && offer ? offer.all.filter((name) => !isChosen(chosen, name)) : [];
  const visibleOffer = showAll ? offered : offered.slice(0, OFFERED_AT_FIRST);
  const groups = found.ideas ? ideaGroups(found.ideas) : [];
  const { speak: Speak, photo: Photo, newRecipe: NewRecipe } = LATER_SOURCES;

  const source = (value: 'pantry' | 'type', label: string, onPress: () => void) => (
    <TouchableOpacity
      style={[styles.source, mode === value && { borderColor: accent, borderWidth: 2 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: mode === value }}
    >
      <Text style={[styles.sourceText, mode === value && styles.sourceSelected]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.flex} edges={['bottom']}>
      <ScrollView
        ref={scroll}
        onLayout={(e) => {
          view.current.height = e.nativeEvent.layout.height;
        }}
        onScroll={(e) => {
          view.current.offset = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={100}
        style={styles.flex}
        contentContainerStyle={[contentStyle, styles.content]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        <LeftoversBlock showToast={tell} />

        <View style={styles.row}>
          {source('pantry', 'From the pantry', () => setMode('pantry'))}
          {source('type', 'Type', type)}
          {can.speak === 'show' && Speak ? (
            <Speak onAdd={add} onMissing={addMissing} known={known} selected={mode === 'speak'} onSelect={speak} />
          ) : null}
          {can.photo === 'show' && Photo ? (
            <Photo onAdd={add} known={known} chosen={chosen} missing={missing} selected={mode === 'photo'} onSelect={photo} />
          ) : null}
        </View>

        {mode === 'type' ? (
          <View style={styles.block}>
            <View style={styles.fieldRow}>
              <TextInput
                ref={field}
                style={styles.field}
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={addTyped}
                submitBehavior="submit"
                autoFocus={focusField}
                placeholder="Type an ingredient"
                placeholderTextColor={colors.placeholder}
                keyboardAppearance={isDark ? 'dark' : 'light'}
                returnKeyType="done"
                autoCapitalize="none"
                accessibilityLabel="Add an ingredient"
              />
              <TouchableOpacity style={styles.source} onPress={addTyped} accessibilityRole="button" accessibilityLabel="Add">
                <Text style={styles.sourceText}>Add</Text>
              </TouchableOpacity>
            </View>
            {problem !== null ? (
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {problem}
              </Text>
            ) : null}
            <IngredientChips names={suggested} chosen={false} onPress={addSuggested} />
          </View>
        ) : null}

        {mode === 'pantry' && offer ? (
          <View style={styles.block}>
            <Text style={styles.label}>
              {offer.all.length === 0 ? 'The pantry has nothing to choose. Type what you have.' : 'In the pantry (tap to add)'}
            </Text>
            <IngredientChips names={visibleOffer} chosen={false} onPress={offerTapped}>
              {offered.length > visibleOffer.length ? (
                <TouchableOpacity
                  style={styles.link}
                  onPress={() => setShowAll(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show all ${offered.length}`}
                >
                  <Text style={[styles.linkText, { color: accent }]}>Show all {offered.length}</Text>
                </TouchableOpacity>
              ) : null}
            </IngredientChips>
          </View>
        ) : null}

        <View style={styles.block}>
          <Text style={styles.heading} accessibilityRole="header">
            Use these
          </Text>
          {chosen.length === 0 ? <Text style={styles.label}>Nothing chosen yet.</Text> : <Text style={styles.label}>Tap to remove.</Text>}
          <IngredientChips names={chosen} chosen onPress={remove}>
            {chosen.length > 0 ? (
              <TouchableOpacity
                style={styles.link}
                onPress={type}
                accessibilityRole="button"
                accessibilityLabel="Add another ingredient"
              >
                <Text style={[styles.linkText, { color: accent }]}>+ Add</Text>
              </TouchableOpacity>
            ) : null}
          </IngredientChips>
          {missing.length > 0 ? (
            <>
              <Text style={styles.heading} accessibilityRole="header">
                {MISSING_TITLE}
              </Text>
              <Text style={styles.label}>{MISSING_NOTE}</Text>
              <IngredientChips names={missing} chosen missing onPress={(name) => setMissing((list) => removeChosen(list, name))} />
            </>
          ) : null}
          <TouchableOpacity
            style={[styles.show, { backgroundColor: accent }, !canShow && styles.disabled]}
            onPress={showIdeas}
            disabled={!canShow}
            accessibilityRole="button"
            accessibilityLabel="Show ideas"
            accessibilityState={{ disabled: !canShow }}
          >
            <Text style={[styles.showText, { color: colors.textOnAccent }]}>Show ideas</Text>
          </TouchableOpacity>
        </View>

        {shown ? (
          <View
            style={styles.block}
            onLayout={(e) => {
              listAt.current = e.nativeEvent.layout.y;
            }}
          >
            {found.failed ? <Text style={styles.message}>Could not read your recipes or pantry.</Text> : null}
            {found.ideas === null && found.working && !found.failed ? (
              <Text style={styles.message} accessibilityLiveRegion="polite">
                Looking through your recipes...
              </Text>
            ) : null}
            {found.leftOutFoods.length > 0 ? <Text style={styles.message}>{leftOutText(found.leftOutFoods)}</Text> : null}
            {found.warnings.map((w) => (
              <Text key={w.message} style={styles.message}>
                {w.message}
              </Text>
            ))}
            {groups.map((group) => (
              <View key={group.key} style={styles.group}>
                <Text style={styles.heading} accessibilityRole="header">
                  {group.title}
                </Text>
                {group.ideas.map((idea) => {
                  const lines = ideaLines(idea);
                  return (
                    <TouchableOpacity
                      key={idea.recipeId}
                      style={styles.card}
                      onPress={() => open(idea)}
                      accessibilityRole="button"
                      accessibilityLabel={[`${idea.title}.`, ...lines].join(' ')}
                      accessibilityHint="Opens the recipe"
                    >
                      <Text style={styles.title}>{idea.title}</Text>
                      {lines.map((line) => (
                        <Text key={line} style={styles.line}>
                          {line}
                        </Text>
                      ))}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
            {found.empty === 'no_recipes' ? (
              <>
                <Text style={styles.message}>Add a few recipes and OpenSlate can suggest dinner.</Text>
                <TouchableOpacity
                  style={styles.link}
                  onPress={() => router.push('/recipe/new')}
                  accessibilityRole="button"
                  accessibilityLabel="Add a recipe"
                >
                  <Text style={[styles.linkText, { color: accent }]}>Add a recipe</Text>
                </TouchableOpacity>
              </>
            ) : null}
            {found.empty === 'food_settings' ? (
              <>
                <Text style={styles.message}>None of your recipes fits the family&apos;s food settings.</Text>
                {found.hasPutAside ? <Text style={styles.message}>{PUT_ASIDE_TEXT}</Text> : null}
                <TouchableOpacity
                  style={styles.link}
                  onPress={() => router.push('/settings/meal-planning')}
                  accessibilityRole="button"
                  accessibilityLabel="Food settings"
                >
                  <Text style={[styles.linkText, { color: accent }]}>Food settings</Text>
                </TouchableOpacity>
              </>
            ) : null}
            {found.empty === 'not_chosen' || found.empty === 'none_left' || found.empty === 'dismissed' ? (
              <>
                {nothingText(found.empty, { planned: found.hasPlanned, putAside: found.hasPutAside }).map((line) => (
                  <Text key={line} style={styles.message}>
                    {line}
                  </Text>
                ))}
                <View style={styles.row}>
                  <ImportButton host="manager" text="Import a recipe" style={styles.tall} />
                </View>
              </>
            ) : null}
            {found.empty === 'error' ? <Text style={styles.message}>Could not look for recipes.</Text> : null}
            {/* Below the family's own recipes: those come first. */}
            {can.newRecipe === 'show' && NewRecipe && can.newRecipeBy && shown.chosen.length > 0 ? <NewRecipe chosen={shown.chosen} missing={missing} by={can.newRecipeBy} key={typeof can.newRecipeBy === 'string' ? can.newRecipeBy : can.newRecipeBy.base} /> : null}
          </View>
        ) : null}

        {shown && notInPantry.length > 0 ? (
          <TouchableOpacity
            style={styles.link}
            onPress={() => void addToPantry()}
            accessibilityRole="button"
            accessibilityLabel="Add these to the pantry"
            accessibilityHint={`Adds ${notInPantry.join(', ')}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>Add these to the pantry</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
      <PantryToast toast={toast} onDismiss={() => setToast(null)} />
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.background },
    // Room under the last row for the floating message.
    content: { paddingTop: spacing.lg, paddingBottom: 120, gap: spacing.lg },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    block: { gap: spacing.sm },
    source: {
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
    sourceText: { fontSize: 16, color: colors.textPrimary },
    sourceSelected: { fontWeight: '700' },
    // "Add" moves under the field where large text leaves it too little room.
    fieldRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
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
    heading: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    label: { fontSize: 14, color: colors.textSecondary },
    message: { fontSize: 16, color: colors.textSecondary },
    show: {
      alignSelf: 'flex-start',
      minHeight: CHIP_HEIGHT,
      paddingHorizontal: spacing.xl,
      borderRadius: 10,
      justifyContent: 'center',
      alignItems: 'center',
    },
    showText: { fontSize: 16, fontWeight: '600' },
    disabled: { opacity: 0.5 },
    tall: { minHeight: CHIP_HEIGHT },
    link: { alignSelf: 'flex-start', minHeight: CHIP_HEIGHT, minWidth: CHIP_HEIGHT, justifyContent: 'center' },
    linkText: { fontSize: 16, fontWeight: '600' },
    group: { gap: spacing.sm },
    card: {
      minHeight: CHIP_HEIGHT,
      padding: spacing.md,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      gap: spacing.xs,
    },
    title: { fontSize: 18, fontWeight: '600', color: colors.textPrimary },
    line: { fontSize: 15, color: colors.textSecondary },
  });
