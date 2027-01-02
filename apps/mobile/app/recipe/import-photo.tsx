import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, Alert, AppState, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../../components/ui/Text'
import { LongTextField } from '../../components/ui/LongTextField'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useAnnounce } from '../../hooks/useAnnounce'
import { useSharedItem } from '../../hooks/useSharedItem'
import { usePhotoProvider } from '../../hooks/usePhotoProvider'
import { PREPARING_PHOTOS, useSendPhotos } from '../../hooks/useSendPhotos'
import { SendPhotoSheets } from '../../components/ai/SendPhotoSheets'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { discardPagePhotos, openAppSettings, openPhotoPages, pickPagePhotos } from '../../components/recipes/importPhoto'
import { PageStrip } from '../../components/recipes/PageStrip'
import { ImportSwitch } from '../../components/share/ImportSwitch'
import { useDocumentProvider } from '../../hooks/useDocumentProvider'
import { clearPendingDraft, hasPendingDraft, setPendingDraft } from '../../lib/recipe-import/draft'
import { draftFromCopy, draftFromText, type ImportDraft } from '../../lib/recipe-import/review'
import { READ_WITH_HINT, addAgainText, endedText, noRecipeText, readWithLabel, readerName, readingWithText } from '../../lib/recipe-import/service-words'
import type { PickedPicture } from '../../lib/media-limits'
import type { PhotoSource } from '../../lib/recipe-import/photo-flow'
import {
  MAX_PHOTO_PAGES,
  boxAfterPages,
  isUnread,
  unreadableMessage,
  wholeText,
  type AppliedPages,
  type PhotoPage,
} from '../../lib/recipe-import/photo-pages'
import { deviceToday } from '../../lib/event-import/review'
import { guessSide } from '../../lib/share/guess'
import { moveContent } from '../../lib/share/move'

const KINDS = ['pictures'] as const

/**
 * Import from photos of one recipe. A single first photo is read at once. With
 * more pages, the user picks or takes them, puts them right and taps Read; the
 * device reads the text with Apple Vision, one page after the other, and shows
 * it in a box to correct. Continue parses the text
 * (OCR repairs on) and opens the recipe form filled in. Each photo is deleted
 * as soon as it is read, and all of them when this screen closes; nothing is
 * saved here.
 *
 * When the family's own AI service can read photos, "Read with ..." is offered
 * after that. Only then do the photos stay until it is used, the app goes to the
 * background or the screen closes. A parent sees and approves the pages
 * (hooks/useSendPhotos.ts), all of them go out in one request, and the answer
 * opens the same form. Until then, and when it fails, the text of the device stays.
 *
 * Pictures that were shared from another app come in as if they had been chosen here. When their text has events and is
 * no recipe, it goes on to the event import, and the switch at the top does the same by hand.
 */
export default function ImportPhotoScreen() {
  const { host, shared } = useLocalSearchParams<{ host?: string; shared?: string }>()
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const by = usePhotoProvider()
  const documents = useDocumentProvider()
  // The event import can ask about a shared picture too, and gets it from here. A shared picture is read as soon as the
  // screen opens, which can be before the app knows whether there is a service.
  const wanted = by !== null || (Boolean(shared) && (documents.photo !== null || !documents.known))
  const askable = useRef(wanted)
  askable.current = wanted
  const { question, preparing, asking, send, answer, hide } = useSendPhotos()
  const [session] = useState(() => openPhotoPages(() => askable.current))
  /** Whether the app still has to look if shared pictures have events on them. 'ready': the screen has slid in. */
  const guess = useRef<'done' | 'waiting' | 'ready'>('done')
  const pages = useSyncExternalStore(session.subscribe, session.get)
  const [text, setText] = useState('')
  // What the pages last put in the box, to tell it from what the user typed or corrected.
  const applied = useRef<AppliedPages | null>(null)
  const [busy, setBusy] = useState(false)
  // A short message under the buttons: why nothing was read, or what to do next.
  const [message, setMessage] = useState<string | null>(null)
  // The camera permission was refused: offer a way to the Settings page where it can be turned on.
  const [cameraDenied, setCameraDenied] = useState(false)
  // The unreadable page that the next photo takes the place of.
  const [replacing, setReplacing] = useState<number | null>(null)
  const canContinue = text.trim().length > 0 && !busy
  const continued = useRef(false)
  // Set at once on the first tap, before React re-renders, so a double tap opens one picker.
  const running = useRef(false)
  const mounted = useRef(true)
  // The service is being asked. `sent`: the request is out, so it can cost something.
  const service = useRef<AbortController | null>(null)
  const sent = useRef(false)
  sent.current = asking !== null

  const unread = pages.filter(isUnread).length
  const readingPage = pages.findIndex((p) => p.state === 'reading') + 1
  const room = MAX_PHOTO_PAGES - pages.length
  const replacingNumber = pages.findIndex((p) => p.id === replacing) + 1

  const readingText =
    readingPage === 0
      ? null
      : pages.length > 1
        ? `Reading page ${readingPage} of ${pages.length}...`
        : 'Reading the photo...'
  const askingText = preparing ? PREPARING_PHOTOS : asking && readingWithText(asking, pages.length)
  useAnnounce(readingText)
  useAnnounce(askingText)
  useAnnounce(message)
  useAnnounce(replacingNumber > 0 ? `New photo for page ${replacingNumber}` : null)

  useEffect(
    () => () => {
      mounted.current = false
      service.current?.abort()
      session.close()
      // Leaving without Continue must not leave a draft behind for a later screen.
      if (!continued.current) clearPendingDraft()
    },
    [session]
  )

  // Photos that were read are here only for the service.
  useEffect(() => {
    if (!wanted) session.discardRead()
  }, [wanted, session])
  useEffect(() => {
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return
      if (service.current && sent.current) setMessage(endedText('background'))
      service.current?.abort()
      session.discardRead()
    })
    return () => app.remove()
  }, [session])

  const addPages = async (photos: readonly PickedPicture[]) => {
    const single = pages.length === 0 && photos.length === 1
    const left = session.add(photos)
    if (left > 0) setMessage(`A recipe can have up to ${MAX_PHOTO_PAGES} pages. ${left === 1 ? '1 photo was' : `${left} photos were`} left out.`)
    // One photo is the usual case: its text comes without another tap, and further pages can follow.
    if (single) {
      await session.readWaiting()
      if (mounted.current) updateBox()
    }
  }

  /** `box`: the text in the box. When it is still that of the pages, the event import gets all that is on them. */
  const toEvents = (box: string) => {
    const words = box === applied.current?.text ? wholeText(session.get()) : box
    router.replace({ pathname: '/event/import', params: { shared: moveContent({ text: words, applied: applied.current, pages: session.release() }) } })
  }

  /** Shared pictures with events on them go to the event import by themselves, once, when every page was read and nobody changed the text. */
  const goOn = () => {
    if (guess.current !== 'ready' || running.current || !mounted.current || !applied.current || !session.get().every((p) => p.state === 'read')) return
    guess.current = 'done'
    if (guessSide(wholeText(session.get()), deviceToday()) === 'events') toEvents(applied.current.text)
  }

  useSharedItem(KINDS, {
    arrived: async (content) => {
      if (content.kind === 'moved') {
        applied.current = content.applied
        session.adopt(content.pages)
        setText(content.applied && content.text === wholeText(content.pages) ? content.applied.text : content.text)
        return
      }
      guess.current = 'waiting'
      running.current = true
      setBusy(true)
      try {
        await addPages(content.files.map((uri) => ({ uri })))
      } finally {
        running.current = false
        if (mounted.current) setBusy(false)
      }
      goOn()
    },
    settled: () => {
      if (guess.current === 'waiting') guess.current = 'ready'
      goOn()
    },
    // Text that was read, and pages that wait for it, would be lost with the screen.
    unchanged: () => text === '' && unread === 0 && replacing === null,
    running: () => running.current,
  })

  const pickPages = async (source: PhotoSource) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage(null)
    setCameraDenied(false)
    try {
      const result = await pickPagePhotos(source, replacingNumber > 0 ? 1 : room)
      if (!mounted.current) {
        if (result.kind === 'picked') discardPagePhotos(result.photos)
      } else if (result.kind === 'picked') {
        if (replacing !== null && replacingNumber > 0) {
          session.replace(replacing, result.photos[0])
          discardPagePhotos(result.photos.slice(1))
        } else {
          await addPages(result.photos)
        }
        if (mounted.current) setReplacing(null)
      } else if (result.kind !== 'cancelled') {
        setMessage(result.message)
        setCameraDenied(result.kind === 'denied')
      }
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  /** Brings the text box in line with the pages. What the user typed or corrected is never replaced without a question. */
  const updateBox = () => {
    const now = session.get()
    const change = boxAfterPages(text, applied.current, now)
    const problem = unreadableMessage(now)
    const dropped = change.kind === 'none' || change.dropped.length === 0 ? null : `Left out because it repeats on the pages: ${change.dropped.join('; ')}.`
    const say = (help: string | null) => setMessage([problem, help, dropped].filter(Boolean).join('\n') || null)
    const helpText = `Check the text below against your ${now.length > 1 ? 'photos' : 'photo'} and fix any mistakes, then tap Continue.`
    if (change.kind === 'none') {
      say(null)
    } else if (change.kind === 'set') {
      applied.current = change.applied
      setText(change.text)
      say(change.applied ? helpText : null)
    } else {
      // Do not silently throw away what the user typed or corrected.
      Alert.alert('Replace the text?', `Replace the text in the box with the text from ${now.length > 1 ? 'these pages' : 'this photo'}?`, [
        {
          text: 'Keep mine',
          style: 'cancel',
          onPress: () => {
            if (applied.current) applied.current = change.applied
            say(null)
          },
        },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () => {
            applied.current = change.applied
            setText(change.text)
            say(helpText)
          },
        },
      ])
    }
  }

  const readPages = async () => {
    if (running.current) return
    const own = text.trim() !== '' && text !== applied.current?.text
    running.current = true
    setBusy(true)
    setMessage(null)
    try {
      await session.readWaiting()
      if (mounted.current) updateBox()
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
    if (!own) goOn()
  }

  /** The switch: pages that nobody read yet are read first, so that the event import gets their text too. */
  const switchToEvents = async () => {
    if (running.current) return
    let words = text
    if (unread > 0) {
      running.current = true
      setBusy(true)
      setMessage(null)
      await session.readWaiting()
      running.current = false
      if (!mounted.current) return
      const change = boxAfterPages(text, applied.current, session.get())
      if (change.kind === 'set') {
        applied.current = change.applied
        words = change.text
      } else if (change.kind === 'ask') {
        // The box holds what the person wrote. That stays, and the text of the new pages goes below it.
        const before = applied.current?.ids ?? []
        words = `${text.trimEnd()}\n\n${wholeText(session.get().filter((p) => !before.includes(p.id)))}`
      }
    }
    toEvents(words)
  }

  /** Every page was read on the device, and its photo is still there. */
  const canAsk = by !== null && !busy && pages.length > 0 && unread === 0
  const photosThere = pages.every((p) => p.uri !== null)

  const askService = async () => {
    if (running.current || !canAsk || !photosThere) return
    running.current = true
    setBusy(true)
    setMessage(null)
    setCameraDenied(false)
    const { signal } = (service.current = new AbortController())
    try {
      const result = await send('recipe_photo', pages.flatMap(({ uri, width, height }) => (uri === null ? [] : { uri, width, height })), signal)
      if (!mounted.current || signal.aborted) return
      if (result.kind === 'failed') setMessage(result.text)
      if (result.kind === 'read') {
        const draft = draftFromCopy(result.answer, readerName(result.by))
        // The box cannot be changed meanwhile. What the person typed or corrected before is not replaced without a question.
        if (draft.empty) setMessage(noRecipeText(result.by))
        else if (text.trim() === '' || text === applied.current?.text) open(draft)
        else
          Alert.alert(`Use what ${readerName(result.by)} read?`, 'It replaces the text in the box, with your corrections.', [
            { text: 'Keep mine', style: 'cancel' },
            { text: 'Use it', style: 'destructive', onPress: () => open(draft) },
          ])
      }
    } finally {
      service.current = null
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const stopService = () => {
    if (sent.current) setMessage(endedText('cancel'))
    service.current?.abort()
  }

  const removePage = (page: PhotoPage) => {
    if (running.current) return
    if (page.id === replacing) setReplacing(null)
    session.remove(page.id)
    updateBox()
  }

  const handleContinue = () => {
    if (!canContinue) return
    if (unread === 0) {
      finish()
      return
    }
    Alert.alert(unread === 1 ? 'A page is not read yet' : `${unread} pages are not read yet`, 'Go on without that text?', [
      { text: 'Stay here', style: 'cancel' },
      { text: 'Go on without it', style: 'destructive', onPress: finish },
    ])
  }

  const finish = () => {
    const draft = draftFromText(text, { ocr: true })
    if (draft.empty) {
      Alert.alert('No recipe found', 'Could not find a title, ingredients or steps in that text.')
      return
    }
    open(draft)
  }

  const open = (draft: ImportDraft) => {
    continued.current = true
    setPendingDraft(draft)
    // From the form, the form is open underneath and takes the draft at once.
    // If nobody took it (this screen was opened by a link), open the review.
    if (host === 'form' && !hasPendingDraft()) router.back()
    else router.replace('/recipe/new?import=1')
  }

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: 'Recipe from a photo',
          headerRight: () => (
            <TouchableOpacity
              style={styles.headerButton}
              onPress={handleContinue}
              disabled={!canContinue}
              accessibilityRole="button"
              accessibilityLabel="Continue to review"
              accessibilityState={{ disabled: !canContinue }}
            >
              <Text style={[styles.headerButtonText, { color: canContinue ? accent : colors.textDisabled }]}>Continue</Text>
            </TouchableOpacity>
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={[contentStyle, styles.content]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {shared ? <ImportSwitch side="recipe" disabled={busy} onSwitch={() => void switchToEvents()} /> : null}
        <Text style={styles.help}>
          Choose a photo of a printed recipe or a recipe card, or take one. A recipe on several pages can have a photo of
          each page, in order. Printed text works best; handwriting may need more corrections. You can edit everything before
          saving.
        </Text>
        {pages.length > 0 ? <PageStrip pages={pages} disabled={busy} onRemove={removePage} onReplace={(p) => setReplacing(p.id)} /> : null}
        {replacingNumber > 0 ? (
          <Text style={styles.addTitle} accessibilityRole="header" accessibilityLiveRegion="polite">
            New photo for page {replacingNumber}
          </Text>
        ) : room <= 0 ? (
          <Text style={styles.help}>{`${MAX_PHOTO_PAGES} pages is the most for one recipe.`}</Text>
        ) : pages.length > 0 ? (
          <Text style={styles.addTitle} accessibilityRole="header">
            Add another page
          </Text>
        ) : null}
        {room > 0 || replacingNumber > 0 ? (
          <View style={styles.buttons}>
            <TouchableOpacity
              style={[styles.button, { borderColor: accent }, busy && styles.buttonDisabled]}
              onPress={() => void pickPages('library')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={
                replacingNumber > 0
                  ? `Choose a photo for page ${replacingNumber} from your library`
                  : pages.length > 0
                    ? 'Add another page from your library'
                    : 'Choose photos from your library'
              }
              accessibilityState={{ disabled: busy }}
            >
              <Text style={[styles.buttonText, { color: accent }]}>{replacingNumber > 0 || room === 1 ? 'Choose a photo' : 'Choose photos'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, { borderColor: accent }, busy && styles.buttonDisabled]}
              onPress={() => void pickPages('camera')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={
                replacingNumber > 0
                  ? `Take a photo of page ${replacingNumber}`
                  : pages.length > 0
                    ? 'Add another page with the camera'
                    : 'Take a photo of the recipe'
              }
              accessibilityState={{ disabled: busy }}
            >
              <Text style={[styles.buttonText, { color: accent }]}>Take a photo</Text>
            </TouchableOpacity>
            {replacingNumber > 0 ? (
              <TouchableOpacity
                style={[styles.button, styles.plainButton]}
                onPress={() => setReplacing(null)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Do not replace the page"
                accessibilityState={{ disabled: busy }}
              >
                <Text style={[styles.buttonText, { color: colors.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {unread > 0 && !busy ? (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: accent, borderColor: accent }]}
            onPress={() => void readPages()}
            accessibilityRole="button"
            accessibilityHint="Reads the text in the photos"
          >
            <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>{unread === 1 ? 'Read the page' : `Read ${unread} pages`}</Text>
          </TouchableOpacity>
        ) : null}
        {readingText ? (
          <View style={styles.busyRow} accessibilityLiveRegion="polite">
            <ActivityIndicator color={accent} />
            <Text style={styles.busyText}>{readingText}</Text>
          </View>
        ) : null}
        {askingText ? (
          <View style={styles.busyRow} accessibilityLiveRegion="polite">
            <ActivityIndicator color={accent} />
            <Text style={styles.busyText}>{askingText}</Text>
            <TouchableOpacity style={[styles.button, styles.plainButton]} onPress={stopService} accessibilityRole="button" accessibilityLabel={asking ? `Stop reading with ${readerName(asking)}` : 'Cancel'}>
              <Text style={[styles.buttonText, { color: colors.textSecondary }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {message ? (
          <Text style={styles.message} accessibilityLiveRegion="polite">
            {message}
          </Text>
        ) : null}
        {cameraDenied ? (
          <TouchableOpacity
            style={[styles.button, { borderColor: accent, alignSelf: 'flex-start' }]}
            onPress={() => void openAppSettings()}
            accessibilityRole="button"
            accessibilityLabel="Open Settings to allow the camera"
          >
            <Text style={[styles.buttonText, { color: accent }]}>Open Settings</Text>
          </TouchableOpacity>
        ) : null}
        {canAsk && photosThere ? (
          <View style={styles.service}>
            <TouchableOpacity
              style={[styles.button, styles.serviceButton, { borderColor: accent }]}
              onPress={() => void askService()}
              accessibilityRole="button"
              accessibilityLabel={readWithLabel(by)}
              accessibilityHint="Shows what would be sent first"
            >
              <Text style={[styles.buttonText, { color: accent }]}>{readWithLabel(by)}</Text>
            </TouchableOpacity>
            <Text style={styles.help}>{READ_WITH_HINT}</Text>
          </View>
        ) : canAsk ? (
          <Text style={styles.help}>{addAgainText(by, pages.length)}</Text>
        ) : null}
        <LongTextField
          label={pages.length > 1 ? 'Recipe text read from the photos' : 'Recipe text read from the photo'}
          title="Recipe text"
          value={text}
          onChange={setText}
          placeholder="The text from the photo appears here. You can also tap to type or paste a recipe."
          editorPlaceholder="Type or paste the recipe text"
          disabled={busy}
        />
      </ScrollView>
      <SendPhotoSheets question={question} onHide={hide} onAnswer={answer} />
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
    help: { fontSize: 14, color: colors.textSecondary },
    addTitle: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    button: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
    },
    plainButton: { borderColor: colors.border },
    buttonDisabled: { opacity: 0.5 },
    buttonText: { fontSize: 16, fontWeight: '600' },
    service: { gap: spacing.xs },
    serviceButton: { alignSelf: 'flex-start' },
    busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    busyText: { flexShrink: 1, fontSize: 15, color: colors.textSecondary },
    message: { fontSize: 15, color: colors.textPrimary },
    headerButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
    headerButtonText: { fontSize: 17, fontWeight: '600' },
  })
