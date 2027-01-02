import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import { Text, TextInput } from '../../components/ui/Text';
import { LongTextField } from '../../components/ui/LongTextField';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getDb, getRepos } from '../../lib/db/client';
import { useCreateRecipe, useUpdateRecipe } from '../../hooks/mutations/useMealMutations';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { ChipSelect } from '../../components/ui/ChipSelect';
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery';
import {
  DEFAULT_RECIPE_TAGS,
  canonicalizeSelection,
  commitNewOptions,
  distinctOptions,
  mergeOptions,
} from '../../lib/chips';
import {
  canRemovePhoto,
  ingredientsFromForm,
  ingredientsToForm,
  initialPhotoState,
  photoAfterPick,
  photoAfterRemove,
  photoButtonLabel,
  photoView,
  planPhotoSave,
  splitLines,
  type KeptIngredient,
  type RecipePhotoState,
} from '../../lib/recipe-form';
import { buildRecipeImageValue, recipeImageFileName } from '../../lib/recipe-image';
import { deleteRecipeImageFile, recipeImageUri, storeRecipeImage, trashRecipeImageValueIfUnused } from '../../lib/recipe-image-files';
import { isPictureElsewhere, pictureElsewhereQuestion } from '../../lib/picture-elsewhere';
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags';
import { deleteFileQuietly } from '../../lib/backup/cache-files';
import { generateId } from '../../lib/utils';
import { usePresented } from '../../hooks/usePresented';
import { RecipeImage } from '../../components/recipes/RecipeImage';
import { pickRecipePhoto } from '../../components/recipes/recipePhoto';
import { ImportButton } from '../../components/recipes/ImportButton';
import { hasPendingDraft, subscribePendingDraft, takePendingDraft } from '../../lib/recipe-import/draft';
import { useAnnounce } from '../../hooks/useAnnounce';
import { TRUNCATED_NOTICE, formHasContent, stillUnparsed, type GeneratedDraft, type ImportDraft } from '../../lib/recipe-import/review';
import { guardRemove } from '../../lib/recipe-import/discard-guard';
import { moveContent } from '../../lib/share/move';
import { batchDraft, markSaved, openBatch, nextInQueue, queuePlace, sameAsDraft } from '../../lib/recipe-import/batch';
import { MAX_SOURCE_URL_CHARS, checkSourceUrl } from '../../lib/recipe-source-url';
import { useHousehold } from '../../contexts/HouseholdContext';
import { GeneratedConfirm, GeneratedReview } from '../../components/recipe-ideas/GeneratedReview';
import { CONFIRM_LABEL, cannotSaveText } from '../../lib/recipe-ideas/check-text';
import { checkForm, decideSave, reviewKey } from '../../lib/recipe-ideas/form-check';
import { missingInLines } from '../../lib/recipe-ideas/stock';

/**
 * The route. `item` is a recipe of a text with several (app/recipe/import-list.tsx): after Save, the next chosen
 * one opens here in a fresh form (the key), without closing and opening the sheet.
 */
export default function RecipeFormRoute() {
  const { item } = useLocalSearchParams<{ item?: string }>();
  const [current, setCurrent] = useState(item);
  return <RecipeFormScreen key={current ?? 'form'} item={current} follows={current !== item} onNext={setCurrent} />;
}

/**
 * Manual recipe form. `/recipe/new` creates; `/recipe/new?edit=<id>` edits an
 * existing recipe (reached from the Edit button on the recipe screen).
 */
/** A tap on Save this soon after the next recipe appeared is the second half of a double tap. */
const DOUBLE_TAP_MS = 600;

function RecipeFormScreen({ item, follows, onNext }: { item?: string; follows: boolean; onNext: (item: string) => void }) {
  const { edit, import: importParam } = useLocalSearchParams<{ edit?: string; import?: string }>();
  const router = useRouter();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const contentStyle = useContentStyle('form');
  const createRecipe = useCreateRecipe();
  const updateRecipe = useUpdateRecipe();

  const { data: existing, isLoading, isFetching } = useQuery({
    queryKey: ['recipe', edit],
    queryFn: async () => (edit ? (await (await getRepos()).recipes.get(edit)) : null),
    enabled: !!edit,
  });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // recipes.source_url (v6): the page the recipe came from; blank means none.
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceUrlError, setSourceUrlError] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState('');
  // Stored entries that are more than their line in the form: Save puts them back.
  const keptIngredients = useRef<readonly KeptIngredient[]>([]);
  const [instructions, setInstructions] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // The recipe's picture (#170): nothing is copied or trashed until Save.
  const [photo, setPhoto] = useState<RecipePhotoState>(() => initialPhotoState(null));
  const [pickRequested, setPickRequested] = useState(false);
  // True once the screensaver is out of the way and the system picker may open.
  const pickerReady = usePresented(pickRequested);
  const pickRunning = useRef(false);
  const mounted = useRef(true);
  // The shrunk cache copy of the picked photo; deleted once replaced, saved or dismissed.
  const tempPhoto = useRef<string | null>(null);
  // Text still sitting in the tag '+' input; committed on Save.
  const tagDraft = useRef('');
  const [tagTyped, setTagTyped] = useState(false);
  const { data: allRecipes } = useRecipesQuery();
  const [saving, setSaving] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);
  // Import review: the form holds an imported draft that is not saved yet.
  const navigation = useNavigation();
  const [imported, setImported] = useState(false);
  const [unparsedLines, setUnparsedLines] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  // A recipe that an AI wrote (docs/specs/recipe-ideas.md 5.5): checked again after every change and at Save.
  const [generated, setGenerated] = useState<GeneratedDraft | null>(null);
  const [tickedKey, setTickedKey] = useState<string | null>(null);
  const { household } = useHousehold();
  // Typing stays quick: the check follows when React has time. Save does not rely on it.
  const formText = useDeferredValue(useMemo(() => ({ title, description, ingredients, instructions }), [title, description, ingredients, instructions]));
  const check = useMemo(() => (generated ? checkForm(formText, household) : null), [generated, formText, household]);
  const notThere = useMemo(() => (generated ? missingInLines(generated.missing, splitLines(formText.ingredients)) : []), [generated, formText.ingredients]);
  const savedRef = useRef(false);
  // One of several recipes from a list: it stays in the list, so leaving it unchanged loses nothing.
  const [listed] = useState(() => batchDraft(item));
  const place = queuePlace(item);
  const next = nextInQueue(item);
  // The import as it came, to tell it from what the user changed.
  const [received, setReceived] = useState<ImportDraft | null>(null);
  const source = listed ?? received;
  const untouched =
    source !== null &&
    !tagTyped &&
    photoView(photo).kind === 'none' &&
    sameAsDraft(source, { title, description, sourceUrl, ingredients, instructions, tags });
  const guard = imported && !(listed !== null && untouched);
  const several = received?.several ?? null;
  const severalText = several ? `This text may hold ${several.count} recipes. Show them` : null;
  useAnnounce(severalText);
  // Set when the list or the event import takes the place of this form, so that nothing asks a second time.
  const toList = useRef(false);
  // `saving` reaches the button with the next render. A second tap before that must not store a second recipe.
  const savingRef = useRef(false);

  const dropTempPhoto = () => {
    if (tempPhoto.current) deleteFileQuietly(tempPhoto.current);
    tempPhoto.current = null;
  };

  useEffect(
    () => () => {
      mounted.current = false;
      dropTempPhoto();
    },
    []
  );

  // Opens the system picker once usePresented says nothing is in its way.
  useEffect(() => {
    if (!pickRequested || !pickerReady || pickRunning.current) return;
    pickRunning.current = true;
    void (async () => {
      const result = await pickRecipePhoto();
      pickRunning.current = false;
      if (!mounted.current) {
        if (result.kind === 'picked') deleteFileQuietly(result.uri);
        return;
      }
      setPickRequested(false);
      if (result.kind === 'picked') {
        dropTempPhoto();
        tempPhoto.current = result.uri;
        setPhoto((p) => photoAfterPick(p, result.uri));
      } else if (result.kind === 'error') {
        Alert.alert('Photo not used', result.message);
      }
    })();
  }, [pickRequested, pickerReady]);

  const removePhoto = () => {
    dropTempPhoto();
    setPhoto((p) => photoAfterRemove(p));
  };

  // Household sharing on: a stored photo whose file is on another device (its row synced, the file not yet)
  // asks before it is replaced or removed, since that change reaches every device (lib/picture-elsewhere.ts).
  const sharingOn = useHouseholdSyncFlags().enabled;
  const shown = photoView(photo);
  // sharingOn first: a build without household sharing makes no file check here.
  const photoElsewhere = sharingOn && shown.kind === 'stored' && isPictureElsewhere(sharingOn, shown.name, recipeImageUri(shown.name) !== null);
  const askIfElsewhere = (action: 'change' | 'remove', go: () => void) => {
    if (!photoElsewhere) {
      go();
      return;
    }
    const q = pictureElsewhereQuestion(action);
    Alert.alert(q.title, q.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: q.confirm, style: 'destructive', onPress: go },
    ]);
  };

  // Picks up a draft from the paste screen, the file picker or the manager's
  // Import button. Nothing is stored until Save.
  useEffect(() => {
    if (edit) return;
    const apply = (draft: ImportDraft | null) => {
      if (!draft) return;
      setTitle(draft.title);
      setDescription(draft.description);
      setSourceUrl(draft.sourceUrl ?? '');
      setSourceUrlError(null);
      setIngredients(draft.ingredients);
      setInstructions(draft.instructions);
      setTags(distinctOptions(draft.tags));
      setUnparsedLines(draft.unparsedLines);
      setTruncated(draft.truncated);
      setNotices(draft.notices ?? []);
      setReceived(draft);
      setGenerated(draft.generated ?? null);
      setTickedKey(null);
      setImported(true);
    };
    // Only a screen opened as the review (import=1) takes a waiting draft on
    // mount; a plain New recipe never turns into a review by itself. Drafts set
    // while the form is open (paste screen, file picker) arrive by subscription.
    if (listed) {
      apply(listed);
      return;
    }
    if (importParam === '1' && hasPendingDraft()) apply(takePendingDraft());
    return subscribePendingDraft(() => apply(takePendingDraft()));
  }, [edit, importParam, listed]);

  // Back, the Cancel button and the swipe down all ask before an imported
  // recipe is thrown away.
  useEffect(() => {
    if (!guard) return;
    return navigation.addListener('beforeRemove', (e) => {
      guardRemove(
        { imported: true, saved: savedRef.current || toList.current },
        e,
        (discard) =>
          generated
            ? Alert.alert('Throw this recipe away?', 'It has not been saved.', [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Throw away', style: 'destructive', onPress: discard },
              ])
            : Alert.alert(listed ? 'Discard your changes?' : 'Discard this recipe?', listed ? 'The recipe stays in the list as it was in the text.' : 'The imported recipe has not been saved.', [
                { text: 'Keep editing', style: 'cancel' },
                { text: 'Discard', style: 'destructive', onPress: discard },
              ]),
        () => navigation.dispatch(e.data.action)
      );
    });
  }, [guard, generated, listed, navigation]);

  /** The text goes to another screen, which takes the place of this form. */
  const leaveWithText = (question: string, open: () => void) => {
    if (saving || toList.current) return;
    const go = () => {
      if (!toList.current) open();
    };
    if (untouched) {
      go();
      return;
    }
    Alert.alert('Discard your changes?', question, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: go },
    ]);
  };
  const showSeveral = () =>
    leaveWithText('The list shows the recipes as they are in the text.', () => {
      if (!several || !openBatch(several.text)) return;
      toList.current = true;
      router.replace({ pathname: '/recipe/import-list', params: { host: 'manager' } });
    });
  const sharedText = received?.sharedText;
  const showEvents = () =>
    leaveWithText('The event import gets the text as it was shared.', () => {
      if (sharedText === undefined) return;
      toList.current = true;
      router.replace({ pathname: '/event/import', params: { shared: moveContent({ text: sharedText, pages: [], applied: null }) } });
    });

  const stillUnparsedLines = useMemo(() => stillUnparsed(unparsedLines, ingredients), [unparsedLines, ingredients]);

  const confirmReplace = () =>
    new Promise<boolean>((resolve) => {
      if (!formHasContent({ title, description, sourceUrl, ingredients, instructions, tags })) return resolve(true);
      Alert.alert('Replace this recipe?', 'Importing replaces what is in the form.', [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Replace', style: 'destructive', onPress: () => resolve(true) },
      ]);
    });

  // Prefill once when editing.
  useEffect(() => {
    // A cached recipe that changed since it was read (a heart or an edit from sync) is read again first: the form
    // fills once, and Save writes what it holds. A read that fails ends the fetch and the cached recipe fills it.
    if (!existing || loaded || isFetching) return;
    setTitle(existing.title);
    setDescription(existing.description ?? '');
    setSourceUrl(existing.source_url ?? '');
    const form = ingredientsToForm(existing.ingredients);
    keptIngredients.current = form.kept;
    setIngredients(form.text);
    setInstructions(((existing.instructions as unknown as string[]) ?? []).map(String).join('\n'));
    setTags(distinctOptions(existing.tags ?? []));
    setPhoto(initialPhotoState(existing.image_url));
    setLoaded(true);
  }, [existing, loaded, isFetching]);

  // Defaults, then every tag in use on any recipe, then this recipe's own tags.
  const tagOptions = useMemo(
    () => mergeOptions(DEFAULT_RECIPE_TAGS, (allRecipes ?? []).flatMap((r) => r.tags ?? []), tags),
    [allRecipes, tags]
  );

  const mayBeSaved = check === null || decideSave(check, tickedKey) === 'save';
  const canSave = title.trim().length > 0 && !saving && !pickRequested && mayBeSaved;

  const handleSave = async () => {
    // A stored new recipe is not stored again while the form closes. An edit writes the same row, so it may be saved again.
    if (!canSave || savingRef.current || (savedRef.current && !edit)) return;
    if (follows && Date.now() - openedAt < DOUBLE_TAP_MS) return;
    const link = checkSourceUrl(sourceUrl);
    if (!link.ok) {
      setSourceUrlError(link.message);
      Alert.alert('Check the source link', link.message);
      return;
    }
    // Tags typed into the '+' input but not added yet still count.
    let finalTags = tags;
    if (tagDraft.current.trim()) {
      const commit = commitNewOptions(tagDraft.current, tagOptions, tags, true);
      if (commit.error === 'too-long') {
        Alert.alert('Tag too long', 'Shorten the new tag or clear it, then save again.');
        return;
      }
      finalTags = commit.selected;
    }

    savingRef.current = true;
    setSaving(true);
    let storedName: string | null = null;
    const plan = planPhotoSave(photo);
    try {
      if (generated) {
        // Exactly the text that is stored below, against the settings as they are in the database now.
        const now = checkForm({ title, description, ingredients, instructions }, await (await getRepos()).households.get());
        const decision = decideSave(now, tickedKey);
        if (decision !== 'save') {
          Alert.alert('Recipe not saved', now.ok ? `Read the ingredients and the steps, then tick "${CONFIRM_LABEL}".` : cannotSaveText(now.problem));
          return;
        }
      }
      let image_url: string | null | undefined;
      if (plan.write === 'set' && plan.store) {
        storedName = storeRecipeImage(plan.store, recipeImageFileName(generateId()));
        image_url = buildRecipeImageValue(storedName);
      } else if (plan.write === 'clear') {
        image_url = null;
      }
      const input = {
        title: title.trim(),
        description: description.trim() || undefined,
        // null clears a link on edit; a new recipe without one stores NULL.
        source_url: link.value,
        ingredients: ingredientsFromForm(ingredients, keptIngredients.current),
        instructions: splitLines(instructions),
        // Chip spelling, so 'dinner' and 'Dinner' never become two tags.
        tags: canonicalizeSelection(finalTags, tagOptions),
        // undefined leaves the saved picture alone; null removes it.
        image_url,
      };
      if (edit) {
        await updateRecipe.mutateAsync({ id: edit, ...input });
      } else {
        const created = await createRecipe.mutateAsync({ ...input, source: generated ? 'ai_generated' : imported ? 'imported' : 'manual' });
        if (item) markSaved(item, created.id);
      }
      // The row is written: the replaced or removed picture goes to the photos trash.
      await trashRecipeImageValueIfUnused(await getDb(), plan.release);
      dropTempPhoto();
      savedRef.current = true;
      if (next) {
        AccessibilityInfo.announceForAccessibility?.(`${input.title} saved. Here is the next recipe.`);
        onNext(next);
      } else {
        router.back();
      }
    } catch (err) {
      // The recipe was not saved, so its copied picture would be orphaned.
      if (storedName) deleteRecipeImageFile(storedName);
      Alert.alert('Could not save recipe', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (edit && (isLoading || (!loaded && isFetching))) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: edit ? 'Edit Recipe' : generated ? 'Review Recipe' : imported ? 'Review Import' : 'New Recipe', gestureEnabled: !guard }} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[contentStyle, styles.scrollContent]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {!edit && !listed && !generated ? (
          <View style={styles.importRow}>
            <ImportButton host="form" confirmStart={confirmReplace} />
          </View>
        ) : null}

        {severalText ? (
          <TouchableOpacity style={styles.several} onPress={showSeveral} accessibilityRole="button" accessibilityHint="Opens a list to choose from">
            <Text style={[styles.severalText, { color: accent }]}>{severalText}</Text>
          </TouchableOpacity>
        ) : null}
        {sharedText !== undefined ? (
          <TouchableOpacity style={styles.several} onPress={showEvents} accessibilityRole="button">
            <Text style={[styles.severalText, { color: accent }]}>Not a recipe? Look for events</Text>
          </TouchableOpacity>
        ) : null}

        {check && generated ? <GeneratedReview check={check} removed={generated.removed} missing={notThere} /> : null}

        {imported && !generated ? (
          <View style={styles.notice} accessibilityRole="summary">
            <Text style={styles.noticeTitle}>{place ? `Recipe ${place.place} of ${place.of}` : 'Imported recipe'}</Text>
            <Text style={styles.noticeText}>
              {listed
                ? 'Check everything below. This recipe is not saved until you tap the save button.'
                : 'Check everything below. Nothing is saved until you tap Save Recipe; Cancel discards it.'}
            </Text>
            {truncated ? <Text style={styles.noticeWarn}>{TRUNCATED_NOTICE}</Text> : null}
            {notices.map((n, i) => (
              <Text key={`${i}-${n}`} style={styles.noticeText}>
                {n}
              </Text>
            ))}
          </View>
        ) : null}

        <Text style={styles.label}>Title</Text>
        <TextInput
          style={styles.input}
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Grandma's lasagna"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Recipe title"
          maxLength={200}
        />

        <Text style={styles.label}>Description (optional)</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={description}
          onChangeText={setDescription}
          placeholder="A line or two about the dish"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Recipe description"
          multiline
        />

        <Text style={styles.label}>Photo (optional)</Text>
        {photoView(photo).kind !== 'none' ? (
          <RecipeImage value={photo.original} uri={photo.picked} style={styles.photoPreview} label="Recipe photo" />
        ) : null}
        <View style={styles.photoActions}>
          <TouchableOpacity
            style={[styles.photoButton, { borderColor: accent }]}
            onPress={() => askIfElsewhere('change', () => setPickRequested(true))}
            disabled={pickRequested || saving}
            accessibilityRole="button"
            accessibilityLabel={photoButtonLabel(photo)}
            accessibilityHint="Chooses a picture from your photos for this recipe"
            accessibilityState={{ disabled: pickRequested || saving, busy: pickRequested }}
          >
            {pickRequested ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <>
                <MaterialCommunityIcons name="image-outline" size={20} color={accent} />
                <Text style={[styles.photoButtonText, { color: accent }]}>{photoButtonLabel(photo)}</Text>
              </>
            )}
          </TouchableOpacity>
          {canRemovePhoto(photo) ? (
            <TouchableOpacity
              style={styles.photoRemove}
              onPress={() => askIfElsewhere('remove', removePhoto)}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Remove photo"
              accessibilityState={{ disabled: saving }}
            >
              <Text style={styles.photoRemoveText}>Remove photo</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={styles.label}>Source link (optional)</Text>
        <TextInput
          style={[styles.input, sourceUrlError ? styles.inputError : null]}
          value={sourceUrl}
          onChangeText={(v) => {
            setSourceUrl(v);
            if (sourceUrlError) setSourceUrlError(null);
          }}
          onEndEditing={() => {
            const link = checkSourceUrl(sourceUrl);
            setSourceUrlError(link.ok ? null : link.message);
          }}
          placeholder="https://www.example.com/recipe"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Source link, a web address starting with https or http"
          accessibilityHint="Optional. The web page this recipe came from."
          keyboardType="url"
          textContentType="URL"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={MAX_SOURCE_URL_CHARS + 64}
        />
        {sourceUrlError ? (
          <Text style={styles.fieldError} accessibilityLiveRegion="polite" accessibilityRole="alert">
            {sourceUrlError}
          </Text>
        ) : null}

        <Text style={styles.label}>Ingredients (one per line)</Text>
        <LongTextField
          label="Ingredients, one per line"
          title="Ingredients"
          value={ingredients}
          onChange={setIngredients}
          placeholder={'2 cups flour\n1 tsp salt'}
        />
        {imported && stillUnparsedLines.length > 0 ? (
          <View style={styles.notice} accessibilityLabel={`${stillUnparsedLines.length} ingredient lines need a check`}>
            <Text style={styles.noticeTitle}>Check these lines</Text>
            <Text style={styles.noticeText}>The importer could not tell the amount and name apart. Fix them above if needed.</Text>
            {stillUnparsedLines.map((l, i) => (
              <Text key={`${i}-${l}`} style={styles.noticeLine}>
                {l}
              </Text>
            ))}
          </View>
        ) : null}

        <Text style={styles.label}>Instructions (one step per line)</Text>
        <LongTextField
          label="Instructions, one step per line"
          title="Instructions"
          value={instructions}
          onChange={setInstructions}
          placeholder={'Mix the dry ingredients\nBake for 30 minutes'}
        />
        {check ? (
          <GeneratedConfirm
            check={check}
            ticked={check.ok && tickedKey === reviewKey(check)}
            onTick={(on) => setTickedKey(on && check.ok ? reviewKey(check) : null)}
          />
        ) : null}

        <Text style={styles.label}>Tags (optional)</Text>
        <ChipSelect
          options={tagOptions}
          selected={tags}
          multi
          onChange={setTags}
          onDraftChange={(draft) => {
            tagDraft.current = draft;
            setTagTyped(draft.trim() !== '');
          }}
          addLabel="Add tag"
          groupLabel="Tag"
        />

        <TouchableOpacity
          style={[styles.saveButton, { backgroundColor: accent }, !canSave && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityLabel={next ? 'Save recipe and show the next one' : 'Save recipe'}
          accessibilityState={{ disabled: !canSave, busy: saving }}
        >
          {saving ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.saveButtonText}>{next ? 'Save and Show Next' : 'Save Recipe'}</Text>}
        </TouchableOpacity>
        {imported ? (
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={generated ? 'Cancel and throw away' : listed ? 'Back to the list without saving' : 'Cancel import and discard'}
          >
            <Text style={styles.cancelButtonText}>{listed ? 'Back to the List' : 'Cancel'}</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scroll: { flex: 1 },
  scrollContent: { paddingVertical: 16, paddingBottom: 40 },
  label: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginBottom: 6, marginTop: 14 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    minHeight: 44,
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  inputError: { borderColor: colors.dangerText },
  fieldError: { fontSize: 14, color: colors.dangerText, marginTop: 4 },
  saveButton: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
    minHeight: 48,
  },
  saveButtonDisabled: { opacity: 0.5 },
  photoPreview: { width: '100%', height: 200, borderRadius: 12, marginBottom: 10, backgroundColor: colors.surfaceSecondary },
  photoActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: colors.surface,
  },
  photoButtonText: { fontSize: 16, fontWeight: '600' },
  photoRemove: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 8 },
  photoRemoveText: { fontSize: 16, color: colors.dangerText },
  importRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  notice: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginTop: 12,
    gap: 4,
  },
  several: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  severalText: { fontSize: 15, fontWeight: '600' },
  noticeTitle: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  noticeText: { fontSize: 14, color: colors.textSecondary },
  noticeWarn: { fontSize: 14, fontWeight: '600', color: colors.dangerText },
  noticeLine: { fontSize: 14, color: colors.textPrimary },
  cancelButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  cancelButtonText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
  saveButtonText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
});
