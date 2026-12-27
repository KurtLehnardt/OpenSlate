import { StyleSheet } from 'react-native'
import { MIN_TAP_TARGET, type Palette } from '../../theme'

/** What the two sheets of a list with sections share (#250). Text gets its color in the sheet (theme/text-color.test.ts). */
export const makeSheetStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingLeft: 20,
      paddingRight: 8,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    title: { flexShrink: 1, fontSize: 20, fontWeight: '700' },
    done: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center' },
    doneText: { fontSize: 17, fontWeight: '600' },
    content: { padding: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: MIN_TAP_TARGET + 8,
      marginBottom: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    icon: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  })
