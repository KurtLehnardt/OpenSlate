import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, View, TouchableOpacity, StyleSheet, ActivityIndicator, findNodeHandle } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { MAX_SEARCH_CHARS, formatDollars, shownPrice, type KrogerProduct } from '../../lib/grocery/kroger/match'
import {
  BACK_TO_ORIGINAL_LABEL,
  CANCEL_SEARCH_LABEL,
  CHANGE_SEARCH_LABEL,
  ITEM_TOO_SHORT_MESSAGE,
  KEPT_LABEL,
  NO_MORE_MATCHES,
  REJECTED_ITEM_MESSAGE,
  SEARCH_WORDS_HINT,
  SEARCH_WORDS_LABEL,
  SEE_MORE_LABEL,
  STORE_NAME,
  hasMore,
  maxQuantityFor,
  nothingFoundMessage,
  rowProducts,
  searchedForMessage,
  searchingLabel,
  selectedProduct,
  type SendRow,
} from '../../lib/grocery/kroger/send-state'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { ProductImage } from './ProductImage'

/** What a row can ask the screen to do about its search. */
export interface RowSearchActions {
  retry: (itemId: string) => void
  open: (itemId: string) => void
  edit: (itemId: string, text: string) => void
  cancel: (itemId: string) => void
  /** True when the words were sent and the field closed. */
  submit: (itemId: string) => boolean
  original: (itemId: string) => void
  more: (itemId: string) => void
  /** The search field took or lost the keyboard: the screen keeps it in view. */
  focus: (itemId: string | null) => void
}

interface ProductMatchRowProps {
  row: SendRow
  onToggle: (itemId: string, upc: string) => void
  onQuantity: (itemId: string, quantity: number) => void
  search: RowSearchActions
  /** True while a send is being confirmed or is running: no search and no "See more". */
  searchDisabled: boolean
  /** True while this screen's own send runs: products and quantities cannot be changed. */
  tapsDisabled: boolean
  /** Where the row starts in the list, for scrolling to it. */
  onPlace: (itemId: string, top: number) => void
  /** Where the search field starts in the row. */
  onPlaceField: (itemId: string, top: number) => void
}

function describe(p: KrogerProduct, included: boolean, kept: boolean): string {
  const price = shownPrice(p.price)
  return [
    kept ? KEPT_LABEL : null,
    p.description,
    p.brand ? `by ${p.brand}` : null,
    p.size,
    price ? formatDollars(price.amount) : 'no price listed',
    included ? 'Included. Double tap to leave out.' : 'Not included. Double tap to include.',
  ]
    .filter(Boolean)
    .join(', ')
}

/**
 * One list item and its Kroger matches: three, and three more with each "See more". The shopper can search
 * with their own words. Nothing is included until they tap a product, and the quantity stepper appears only
 * for the included product. Product text is shown exactly as Kroger returned it: it wraps and is never cut
 * short.
 */
function ProductMatchRowComponent({ row, onToggle, onQuantity, search, searchDisabled, tapsDisabled, onPlace, onPlaceField }: ProductMatchRowProps) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const chosen = selectedProduct(row)
  const loading = row.status === 'loading'
  const dim = searchDisabled && styles.dim
  const off = { disabled: searchDisabled }
  const showMore = row.matches.length > 0 && !loading && !row.paging && !row.pageError

  // The field goes away when the words are sent, so VoiceOver is put back on the item's name.
  const name = useRef<Text>(null)
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current)
    },
    []
  )
  const submit = () => {
    if (!search.submit(row.itemId)) return
    if (focusTimer.current) clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(() => {
      const node = name.current ? findNodeHandle(name.current) : null
      if (node) AccessibilityInfo.setAccessibilityFocus(node)
    }, 150)
  }

  return (
    <View style={styles.card} onLayout={(e) => onPlace(row.itemId, e.nativeEvent.layout.y)}>
      <View style={styles.header}>
        <Text ref={name} style={styles.itemName} accessibilityRole="header">
          {row.text}
        </Text>
        {row.draft === null ? (
          <TouchableOpacity
            style={[styles.link, dim]}
            onPress={() => search.open(row.itemId)}
            disabled={searchDisabled}
            accessibilityRole="button"
            accessibilityState={off}
            accessibilityLabel={`${CHANGE_SEARCH_LABEL} for ${row.text}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>{CHANGE_SEARCH_LABEL}</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {row.draft !== null ? (
        <View style={styles.searchBox} onLayout={(e) => onPlaceField(row.itemId, e.nativeEvent.layout.y)}>
          <TextInput
            style={styles.input}
            value={row.draft}
            onChangeText={(t) => search.edit(row.itemId, t)}
            onSubmitEditing={submit}
            maxLength={MAX_SEARCH_CHARS}
            onFocus={() => search.focus(row.itemId)}
            onBlur={() => search.focus(null)}
            editable={!searchDisabled}
            autoFocus
            returnKeyType="search"
            autoComplete="off"
            textContentType="none"
            clearButtonMode="while-editing"
            accessibilityLabel={`Search words for ${row.text}`}
          />
          {row.draftError ? (
            <Text style={styles.error} accessibilityRole="alert">
              {row.draftError}
            </Text>
          ) : (
            <Text style={styles.meta}>{SEARCH_WORDS_HINT}</Text>
          )}
          <View style={styles.searchButtons}>
            <TouchableOpacity
              style={[styles.button, { backgroundColor: accent }, dim]}
              onPress={submit}
              disabled={searchDisabled}
              accessibilityRole="button"
              accessibilityState={off}
              accessibilityLabel={`Search ${STORE_NAME} with these words for ${row.text}`}
            >
              <Text style={styles.buttonTextOnAccent}>{SEARCH_WORDS_LABEL}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, dim]}
              onPress={() => search.cancel(row.itemId)}
              disabled={searchDisabled}
              accessibilityRole="button"
              accessibilityState={off}
              accessibilityLabel={`Cancel the search change for ${row.text}`}
            >
              <Text style={styles.buttonText}>{CANCEL_SEARCH_LABEL}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {row.words !== null || row.retryWords !== null ? (
        <View>
          {row.words !== null ? <Text style={styles.hint}>{searchedForMessage(row.words)}</Text> : null}
          <TouchableOpacity
            style={[styles.link, dim]}
            onPress={() => search.original(row.itemId)}
            disabled={searchDisabled}
            accessibilityRole="button"
            accessibilityState={off}
            accessibilityLabel={`${BACK_TO_ORIGINAL_LABEL} for ${row.text}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>{BACK_TO_ORIGINAL_LABEL}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {row.status === 'idle' ? <Text style={styles.hint}>Not searched yet.</Text> : null}
      {row.status === 'loading' ? (
        <View style={styles.statusRow} accessible accessibilityLabel={searchingLabel(row.text)}>
          <ActivityIndicator color={accent} />
          <Text style={styles.hint}>Searching {STORE_NAME}</Text>
        </View>
      ) : null}
      {row.status === 'too_short' ? <Text style={styles.hint}>{ITEM_TOO_SHORT_MESSAGE}</Text> : null}
      {row.status === 'error' ? (
        <View>
          <Text style={styles.error} accessibilityRole="alert">
            {row.error ?? `Could not search ${STORE_NAME}.`}
          </Text>
          <TouchableOpacity
            style={[styles.link, dim]}
            onPress={() => search.retry(row.itemId)}
            disabled={searchDisabled}
            accessibilityRole="button"
            accessibilityState={off}
            accessibilityLabel={`Search again for ${row.text}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>Search again</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {row.rejected ? (
        <Text style={styles.error} accessibilityRole="alert">
          {row.error ?? REJECTED_ITEM_MESSAGE}
        </Text>
      ) : null}
      {row.status === 'done' && row.matches.length === 0 ? <Text style={styles.hint}>{nothingFoundMessage(row.words !== null)}</Text> : null}

      {rowProducts(row).map((p) => {
        const kept = row.kept?.upc === p.upc
        const included = row.selectedUpc === p.upc
        const price = shownPrice(p.price)
        return (
          <View key={p.upc} style={[styles.product, included && { borderColor: accent, borderWidth: 2 }]}>
            <TouchableOpacity
              style={[styles.productTap, tapsDisabled && styles.dim]}
              onPress={() => onToggle(row.itemId, p.upc)}
              disabled={tapsDisabled}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: included, disabled: tapsDisabled }}
              accessibilityLabel={describe(p, included, kept)}
            >
              <ProductImage url={p.imageUrl} size={72} label={`Picture of ${p.description}`} />
              <View style={styles.productText}>
                {kept ? <Text style={[styles.badge, { color: accent }]}>{KEPT_LABEL}</Text> : null}
                <Text style={styles.description}>{p.description}</Text>
                {p.brand ? <Text style={styles.meta}>{p.brand}</Text> : null}
                {p.size ? <Text style={styles.meta}>{p.size}</Text> : null}
                <View style={styles.priceRow}>
                  {price ? <Text style={styles.price}>{formatDollars(price.amount)}</Text> : <Text style={styles.meta}>No price listed</Text>}
                  {price?.regular !== null && price?.regular !== undefined ? <Text style={styles.was}>{formatDollars(price.regular)}</Text> : null}
                </View>
                {row.suggestedUpc === p.upc && !included ? <Text style={[styles.badge, { color: accent }]}>You chose this earlier</Text> : null}
              </View>
              <MaterialCommunityIcons
                name={included ? 'checkbox-marked-circle' : 'checkbox-blank-circle-outline'}
                size={28}
                color={included ? accent : colors.textTertiary}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            </TouchableOpacity>
            {included ? (
              <View style={styles.stepper}>
                <Text style={styles.meta}>Quantity</Text>
                <TouchableOpacity
                  style={styles.stepButton}
                  onPress={() => onQuantity(row.itemId, row.quantity - 1)}
                  disabled={tapsDisabled || row.quantity <= 1}
                  accessibilityRole="button"
                  accessibilityLabel={`Fewer ${p.description}`}
                  accessibilityState={{ disabled: tapsDisabled || row.quantity <= 1 }}
                >
                  <MaterialCommunityIcons name="minus" size={22} color={row.quantity <= 1 ? colors.textDisabled : colors.textPrimary} />
                </TouchableOpacity>
                <Text style={styles.qty} accessibilityLabel={`Quantity ${row.quantity}`}>
                  {row.quantity}
                </Text>
                <TouchableOpacity
                  style={styles.stepButton}
                  onPress={() => onQuantity(row.itemId, row.quantity + 1)}
                  disabled={tapsDisabled || row.quantity >= maxQuantityFor(chosen)}
                  accessibilityRole="button"
                  accessibilityLabel={`More ${p.description}`}
                  accessibilityState={{ disabled: tapsDisabled || row.quantity >= maxQuantityFor(chosen) }}
                >
                  <MaterialCommunityIcons name="plus" size={22} color={row.quantity >= maxQuantityFor(chosen) ? colors.textDisabled : colors.textPrimary} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        )
      })}

      {row.paging ? (
        <View style={styles.statusRow} accessible accessibilityLabel={`Loading more matches for ${row.text}`}>
          <ActivityIndicator color={accent} />
          <Text style={styles.hint}>Loading more matches</Text>
        </View>
      ) : null}
      {row.pageError ? (
        <View>
          <Text style={styles.error} accessibilityRole="alert">
            {row.pageError}
          </Text>
          <TouchableOpacity
            style={[styles.link, dim]}
            onPress={() => search.more(row.itemId)}
            disabled={searchDisabled}
            accessibilityRole="button"
            accessibilityState={off}
            accessibilityLabel={`Try again to see more for ${row.text}`}
          >
            <Text style={[styles.linkText, { color: accent }]}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {showMore && hasMore(row) ? (
        <TouchableOpacity
          style={[styles.button, styles.more, dim]}
          onPress={() => search.more(row.itemId)}
          disabled={searchDisabled}
          accessibilityRole="button"
          accessibilityState={off}
          accessibilityLabel={`${SEE_MORE_LABEL} matches for ${row.text}`}
        >
          <Text style={styles.buttonText}>{SEE_MORE_LABEL}</Text>
        </TouchableOpacity>
      ) : null}
      {showMore && !hasMore(row) ? <Text style={[styles.hint, styles.end]}>{NO_MORE_MATCHES}</Text> : null}
    </View>
  )
}

export const ProductMatchRow = React.memo(ProductMatchRowComponent)

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 14, marginBottom: 12 },
    header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, marginBottom: 4 },
    itemName: { flexShrink: 1, fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    searchBox: { gap: 8, marginBottom: 8 },
    input: { minHeight: MIN_TAP_TARGET, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, color: colors.textPrimary, backgroundColor: colors.background },
    searchButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    button: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 8, backgroundColor: colors.surfaceSecondary },
    buttonText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    buttonTextOnAccent: { fontSize: 15, fontWeight: '600', color: colors.textOnAccent },
    more: { marginTop: 8 },
    end: { marginTop: 8, textAlign: 'center' },
    dim: { opacity: 0.5 },
    hint: { fontSize: 14, color: colors.textSecondary },
    error: { fontSize: 14, color: colors.dangerText },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TAP_TARGET },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
    linkText: { fontSize: 15, fontWeight: '600' },
    product: { borderRadius: 10, borderWidth: 1, borderColor: colors.border, marginTop: 8, overflow: 'hidden' },
    productTap: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, minHeight: MIN_TAP_TARGET },
    productText: { flex: 1 },
    description: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 4 },
    price: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    was: { fontSize: 13, color: colors.textSecondary, textDecorationLine: 'line-through' },
    badge: { fontSize: 13, fontWeight: '600', marginTop: 4 },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
    stepButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.surfaceSecondary },
    qty: { minWidth: 40, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  })
