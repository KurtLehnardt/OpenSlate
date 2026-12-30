import { StyleSheet } from 'react-native'
import { BAR_WIDTH, BUTTON_PADDING, CARD_DETAIL_GAP, CARD_TITLE_GAP, HEADER_GAP, lineHeight, NOW_BORDER, ROW_GAP, type TodayMetrics } from '../../lib/today/layout'
import { MIN_TAP_TARGET, type Palette } from '../../theme'

const type = (fontSize: number) => ({ fontSize, lineHeight: lineHeight(fontSize) })

/**
 * The Today screen's styles. Every number that decides a height comes from lib/today/layout.ts, which plans with it.
 * The colour of a text is given where it is drawn (TodayText).
 */
export function makeStyles(colors: Palette, m: TodayMetrics) {
  return StyleSheet.create({
    // The header. Its text has its limits applied already, so it is not scaled again.
    header: { flexDirection: 'row', alignItems: 'center', gap: HEADER_GAP, minHeight: m.headerHeight },
    // What stands left of the clock: the date, and the forecast beside or below it.
    whenBeside: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: HEADER_GAP },
    whenBelow: { flex: 1, alignItems: 'flex-start' },
    dateBeside: { flex: 1 },
    dateBelow: { alignSelf: 'stretch' },
    // The date with the button to More at its right, on an iPhone.
    dateLine: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: HEADER_GAP },
    date: { ...type(m.dateSize), fontWeight: '700' },
    away: { ...type(m.size.second) },
    clock: { ...type(m.clockSize), fontWeight: '700', letterSpacing: -0.5 },

    agenda: { gap: m.gap },
    chips: { flexDirection: m.stacked ? 'column' : 'row', gap: m.gap },
    chip: { borderRadius: 12, minHeight: m.chip.minHeight, paddingVertical: m.chip.paddingVertical, paddingHorizontal: m.chip.paddingHorizontal, justifyContent: 'center' },
    // Side by side they share the width; one below the other each is as high as its words.
    chipShare: m.stacked ? {} : { flex: 1 },
    moreChip: { backgroundColor: colors.surfaceSecondary, alignItems: 'center', minWidth: MIN_TAP_TARGET },
    chipTitle: { ...type(m.size.chip), fontWeight: '600' },
    chipDetail: { ...type(m.size.chipDetail), fontWeight: '500' },

    row: { flexDirection: 'row', alignItems: 'center', gap: ROW_GAP, minHeight: m.row.minHeight, paddingVertical: m.row.paddingVertical },
    now: {
      flexDirection: 'row', alignItems: 'center', gap: ROW_GAP,
      minHeight: m.now.minHeight, paddingVertical: m.now.paddingVertical, paddingHorizontal: m.now.paddingHorizontal,
      backgroundColor: colors.surface, borderWidth: NOW_BORDER, borderColor: colors.border, borderRadius: 16,
    },
    bar: { width: BAR_WIDTH, alignSelf: 'stretch', marginVertical: 4, borderRadius: BAR_WIDTH / 2 },
    words: { flex: 1 },
    stackedHead: { flexDirection: 'row', alignItems: 'center', gap: ROW_GAP },
    time: { ...type(m.size.time), fontWeight: '600' },
    timeColumn: { width: m.timeColumn },
    // The card's border and padding are taken off, so the bars of the card and of the rows below stand in one line.
    nowLabel: { ...type(m.size.time), fontWeight: '600' },
    nowColumn: { width: m.timeColumn - m.now.paddingHorizontal - NOW_BORDER },
    title: { ...type(m.size.title), fontWeight: '600' },
    second: { ...type(m.size.second) },

    card: { backgroundColor: colors.primaryLight, borderRadius: 20, ...m.card },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: ROW_GAP },
    cardLabel: { ...type(m.size.label), fontWeight: '600' },
    cardTitle: { ...type(m.size.cardTitle), fontWeight: '700', letterSpacing: -0.3, marginTop: CARD_TITLE_GAP },
    cardDetail: { ...type(m.size.detail), fontWeight: '500', marginTop: CARD_DETAIL_GAP },
    calm: { backgroundColor: colors.primaryLight, borderRadius: 20, padding: m.calm.padding, gap: m.calm.gap },
    calmTitle: { ...type(m.size.cardTitle), fontWeight: '700' },

    dayName: { ...type(m.size.heading), fontWeight: '700', marginTop: m.day.marginTop, marginBottom: m.day.marginBottom },

    footer: {
      flexDirection: 'row', alignItems: 'center', gap: ROW_GAP,
      minHeight: m.footerHeight + 1, borderTopWidth: 1, borderTopColor: colors.border,
    },
    footerText: { ...type(m.size.footer), flex: 1, fontWeight: '600' },

    message: { backgroundColor: colors.surface, borderRadius: 20, padding: m.calm.padding, gap: m.calm.gap, alignItems: 'flex-start' },
    messageText: { ...type(m.size.title), fontWeight: '600' },
    button: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: BUTTON_PADDING, borderRadius: 26, backgroundColor: colors.primaryLight },
    // On the page itself: words only, as the footer.
    plainButton: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', paddingVertical: BUTTON_PADDING },
    buttonText: { ...type(m.size.second), fontWeight: '600' },
    // Below the events. Stacked, the words have the whole width and the button stands below them.
    unreadLine: { flexDirection: m.stacked ? 'column' : 'row', alignItems: m.stacked ? 'flex-start' : 'center', columnGap: ROW_GAP },
    unreadWords: m.stacked ? {} : { flex: 1 },
    unreadText: type(m.size.second),
    waiting: { backgroundColor: colors.surfaceSecondary, borderRadius: 20 },

    hidden: { opacity: 0 },
  })
}

export type TodayStyles = ReturnType<typeof makeStyles>
