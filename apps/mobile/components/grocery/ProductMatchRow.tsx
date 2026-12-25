import React, { useMemo } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { formatDollars, shownPrice, type KrogerProduct } from '../../lib/grocery/kroger/match'
import { REJECTED_ITEM_MESSAGE, STORE_NAME, maxQuantityFor, searchingLabel, selectedProduct, type SendRow } from '../../lib/grocery/kroger/send-state'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { ProductImage } from './ProductImage'

interface ProductMatchRowProps {
  row: SendRow
  onToggle: (itemId: string, upc: string) => void
  onQuantity: (itemId: string, quantity: number) => void
  onRetry: (itemId: string) => void
}

function describe(p: KrogerProduct, included: boolean): string {
  const price = shownPrice(p.price)
  return [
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
 * One list item and its (up to three) Kroger matches. Nothing is included until the user taps a
 * product, and the quantity stepper appears only for the included product. Product text is shown
 * exactly as Kroger returned it: it wraps and is never cut short.
 */
function ProductMatchRowComponent({ row, onToggle, onQuantity, onRetry }: ProductMatchRowProps) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const chosen = selectedProduct(row)

  return (
    <View style={styles.card}>
      <Text style={styles.itemName} accessibilityRole="header">
        {row.text}
      </Text>

      {row.status === 'idle' ? <Text style={styles.hint}>Not searched yet.</Text> : null}
      {row.status === 'loading' ? (
        <View style={styles.statusRow} accessible accessibilityLabel={searchingLabel(row.text)}>
          <ActivityIndicator color={accent} />
          <Text style={styles.hint}>Searching {STORE_NAME}</Text>
        </View>
      ) : null}
      {row.status === 'too_short' ? <Text style={styles.hint}>This item is too short to search. Edit it on the list to add more words.</Text> : null}
      {row.status === 'error' ? (
        <View>
          <Text style={styles.error} accessibilityRole="alert">
            {row.error ?? `Could not search ${STORE_NAME}.`}
          </Text>
          <TouchableOpacity style={styles.link} onPress={() => onRetry(row.itemId)} accessibilityRole="button" accessibilityLabel={`Search again for ${row.text}`}>
            <Text style={[styles.linkText, { color: accent }]}>Search again</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {row.rejected ? (
        <Text style={styles.error} accessibilityRole="alert">
          {row.error ?? REJECTED_ITEM_MESSAGE}
        </Text>
      ) : null}
      {row.status === 'done' && row.matches.length === 0 ? <Text style={styles.hint}>{STORE_NAME} found nothing for this item at your store.</Text> : null}

      {row.matches.map((p) => {
        const included = row.selectedUpc === p.upc
        const price = shownPrice(p.price)
        return (
          <View key={p.upc} style={[styles.product, included && { borderColor: accent, borderWidth: 2 }]}>
            <TouchableOpacity
              style={styles.productTap}
              onPress={() => onToggle(row.itemId, p.upc)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: included }}
              accessibilityLabel={describe(p, included)}
            >
              <ProductImage url={p.imageUrl} size={72} label={`Picture of ${p.description}`} />
              <View style={styles.productText}>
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
                  disabled={row.quantity <= 1}
                  accessibilityRole="button"
                  accessibilityLabel={`Fewer ${p.description}`}
                  accessibilityState={{ disabled: row.quantity <= 1 }}
                >
                  <MaterialCommunityIcons name="minus" size={22} color={row.quantity <= 1 ? colors.textDisabled : colors.textPrimary} />
                </TouchableOpacity>
                <Text style={styles.qty} accessibilityLabel={`Quantity ${row.quantity}`}>
                  {row.quantity}
                </Text>
                <TouchableOpacity
                  style={styles.stepButton}
                  onPress={() => onQuantity(row.itemId, row.quantity + 1)}
                  disabled={row.quantity >= maxQuantityFor(chosen)}
                  accessibilityRole="button"
                  accessibilityLabel={`More ${p.description}`}
                  accessibilityState={{ disabled: row.quantity >= maxQuantityFor(chosen) }}
                >
                  <MaterialCommunityIcons name="plus" size={22} color={row.quantity >= maxQuantityFor(chosen) ? colors.textDisabled : colors.textPrimary} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

export const ProductMatchRow = React.memo(ProductMatchRowComponent)

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 14, marginBottom: 12 },
    itemName: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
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
