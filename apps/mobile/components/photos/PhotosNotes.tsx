import React, { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '../ui/Text'
import { PHOTOS_BACKUP_NOTE, photosStayNote } from '../../lib/photo-albums'
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags'
import { useAppTheme, type Palette } from '../../theme'

/** Where the photos live and how backups treat them (the #175 copy). */
export function PhotosNotes() {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  // A build without household sync says what it always said.
  const stay = photosStayNote(useHouseholdSyncFlags().available)
  return (
    <View style={styles.box} accessibilityLabel={`${stay} ${PHOTOS_BACKUP_NOTE}`} accessible>
      <Text style={styles.strong}>{stay}</Text>
      <Text style={styles.text}>{PHOTOS_BACKUP_NOTE}</Text>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { backgroundColor: colors.surface, borderRadius: 12, padding: 14, marginTop: 12, alignSelf: 'stretch' },
    strong: { color: colors.textPrimary, fontSize: 14, fontWeight: '600', marginBottom: 4 },
    text: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  })
