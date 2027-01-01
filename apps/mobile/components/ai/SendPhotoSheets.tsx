import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Image } from 'expo-image'
import type { SendQuestion } from '../../hooks/useQuestion'
import { documentPreview, photoRequestText, photoSheetText, textSheetText, type RequestPreview } from '../../lib/ai/consent'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text } from '../ui/Text'
import { TextBlocks } from '../ui/TextBlocks'
import { AiConsentSheet } from './AiConsentSheet'
import { AskSheet } from './AskSheet'

interface SendPhotoSheetsProps {
  question: SendQuestion | null
  onHide: () => void
  onAnswer: (yes: boolean) => void
}

/**
 * What a parent is asked before a photo or the text of a document goes to an AI service (hooks/useSendPhotos.ts and
 * useSendDocument.ts): the consent, when there is none for this service and this kind, and then the photo or the text
 * itself, every time. A sheet keeps its content while it slides away.
 */
export function SendPhotoSheets({ question, onHide, onAnswer }: SendPhotoSheetsProps) {
  const [consent, setConsent] = useState<Extract<SendQuestion, { ask: 'consent' }> | null>(null)
  const [photos, setPhotos] = useState<Extract<SendQuestion, { ask: 'photos' }> | null>(null)
  const [text, setText] = useState<Extract<SendQuestion, { ask: 'text' }> | null>(null)
  useEffect(() => {
    if (question?.ask === 'consent') setConsent(question)
    if (question?.ask === 'photos') setPhotos(question)
    if (question?.ask === 'text') setText(question)
  }, [question])
  const answers = { onClose: onHide, yes: () => onAnswer(true), no: () => onAnswer(false) }
  return (
    <>
      {consent ? <AiConsentSheet visible={question === consent} to={consent.to} kind={consent.kind} onAgree={answers.yes} onRefuse={answers.no} onClose={onHide} /> : null}
      {photos ? <PhotosSheet visible={question === photos} question={photos} onYes={answers.yes} onNo={answers.no} onClose={onHide} /> : null}
      {text ? <TextSheet visible={question === text} question={text} onYes={answers.yes} onNo={answers.no} onClose={onHide} /> : null}
    </>
  )
}

interface SheetProps<K extends SendQuestion['ask']> {
  visible: boolean
  question: Extract<SendQuestion, { ask: K }>
  onYes: () => void
  onNo: () => void
  onClose: () => void
}

function PhotosSheet({ visible, question: { to, task, photos }, onYes, onNo, onClose }: SheetProps<'photos'>) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const text = photoSheetText(to, task, photos.length)
  const request = photoRequestText(to, task, photos)
  return (
    <AskSheet visible={visible} title={text.title} yesLabel={text.send} onYes={onYes} onClose={onClose} onNo={onNo}>
      <Text style={styles.body}>{text.body}</Text>
      {photos.map(({ uri, width, height }, i) => (
        <View key={uri} style={styles.page}>
          {photos.length > 1 ? <Text style={styles.heading}>{`Page ${i + 1}`}</Text> : null}
          {/* The file that is sent, not the original. It is shown from the disk and kept in no cache. */}
          <Image
            source={{ uri }}
            style={[styles.photo, { aspectRatio: width / height }]}
            contentFit="contain"
            cachePolicy="none"
            recyclingKey={uri}
            enforceEarlyResizing
            accessible
            accessibilityRole="image"
            accessibilityLabel={photos.length > 1 ? `Photo of page ${i + 1} of ${photos.length}` : 'The photo to send'}
          />
        </View>
      ))}
      <ExactlySent request={request} visible={visible} />
    </AskSheet>
  )
}

/** The text of the document as it is sent, so that a parent sees what was cut off and what was taken out. */
function TextSheet({ visible, question: { to, payload, cut }, onYes, onNo, onClose }: SheetProps<'text'>) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const text = textSheetText(to, cut)
  const request = useMemo(() => documentPreview(payload, to), [payload, to])
  return (
    <AskSheet visible={visible} title={text.title} yesLabel={text.send} onYes={onYes} onClose={onClose} onNo={onNo}>
      <Text style={styles.body}>{text.body}</Text>
      <View style={styles.document}>
        <TextBlocks text={payload.text} style={styles.documentText} testID="document-to-send" />
      </View>
      <ExactlySent request={request} visible={visible} />
    </AskSheet>
  )
}

/** "See exactly what is sent". It is closed again whenever its sheet appears. */
function ExactlySent({ request, visible }: { request: RequestPreview; visible: boolean }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (visible) setOpen(false)
  }, [visible])
  return (
    <>
      <TouchableOpacity
        style={styles.link}
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityLabel="See exactly what is sent"
        accessibilityState={{ expanded: open }}
      >
        <Text style={[styles.linkText, { color: accent }]}>See exactly what is sent</Text>
      </TouchableOpacity>
      {open ? (
        <View style={styles.preview}>
          <Text style={styles.previewHeading}>{request.heading}</Text>
          <TextBlocks text={request.text} style={styles.previewText} testID="request-to-send" />
          <Text style={styles.previewText}>The key, the name of the model and the form the answer must have are sent with it.</Text>
        </View>
      ) : null}
    </>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    body: { fontSize: 15, lineHeight: 21, color: colors.textPrimary, marginBottom: 12 },
    page: { marginBottom: 12, alignItems: 'center' },
    heading: { alignSelf: 'flex-start', fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 4 },
    photo: { maxWidth: '100%', height: 360, borderRadius: 10, backgroundColor: colors.surfaceSecondary },
    document: { backgroundColor: colors.surface, borderRadius: 12, padding: 12, marginBottom: 12 },
    documentText: { fontSize: 15, lineHeight: 21, color: colors.textPrimary },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 16, fontWeight: '600' },
    preview: { backgroundColor: colors.surface, borderRadius: 12, padding: 12, gap: 6 },
    previewHeading: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    previewText: { fontSize: 13, color: colors.textSecondary },
  })
