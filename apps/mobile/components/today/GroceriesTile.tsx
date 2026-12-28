/**
 * How much there is to buy, and the way to add something (docs/specs/today-screen.md 3.3, 3.5, 4). The list is the one
 * that groceries go to everywhere (lib/today/groceries.ts), and the tile bears its name, which need not be
 * "Groceries". Without one, Add makes it.
 */
import React, { memo, useMemo, useRef } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useCreateList } from '../../hooks/mutations/useListMutations'
import { useListsQuery } from '../../hooks/queries/useListsQuery'
import { GROCERIES_LIST_NAME } from '../../lib/list-types'
import { logError } from '../../lib/logger'
import { groceryList, groceryWords } from '../../lib/today/groceries'
import { buttonBelow } from '../../lib/today/layout'
import type { TileProps, TodayTile } from './tile'
import { TileButton, TileCard, TileHeading, TileOpen, tileText, TileUnread, TileWaiting, useTileRead } from './TileCard'
import { TodayText } from './TodayText'

const LABEL = 'Groceries'
const SHOWN = {}
const useGroceriesTile = (on: boolean) => (on ? SHOWN : null)

function GroceriesTileView({ metrics, width }: TileProps) {
  const router = useRouter()
  const { household } = useHousehold()
  const lists = useListsQuery()
  const read = useTileRead([lists])
  const createList = useCreateList()
  const making = useRef(false)
  // Undefined until read, null without a shopping list.
  const list = useMemo(() => (lists.data ? groceryList(lists.data, household?.settings) : undefined), [lists.data, household?.settings])
  // A count that was read is shown even when a later read failed; "Nothing to buy" is not.
  const known = list !== undefined && (!read.failed || !!list?.open)

  // The tile's own name until there is a list to name: while the lists are read, and without a shopping list.
  const name = list?.name || LABEL
  const openList = (id: string, add = false) => router.navigate(`/list/${encodeURIComponent(id)}${add ? '?add=1' : ''}` as never)
  const add = async () => {
    if (list) return openList(list.id, true)
    if (making.current) return
    making.current = true
    try {
      const made = await createList.mutateAsync({ name: GROCERIES_LIST_NAME, list_type: 'shopping' })
      openList(made.id, true)
    } catch (err) {
      logError('today', err, { op: 'create-list' })
      Alert.alert('Could not create the list', err instanceof Error ? err.message : 'Please try again.')
    } finally {
      making.current = false
    }
  }

  const words = known ? groceryWords(list?.open ?? 0) : ''
  // A number to buy is large; "Nothing to buy" is a quiet line.
  const wordsSize = list?.open ? metrics.size.count : metrics.size.message
  // The heading stands beside the button too.
  const below = buttonBelow(metrics, width, [{ text: name, size: metrics.size.tileLabel, icon: true }, { text: words, size: wordsSize }], { text: 'Add', icon: true })
  const heading = <TileHeading metrics={metrics} icon="cart-outline" label={name} />
  if (!known && read.failed) {
    return (
      <TileCard metrics={metrics}>
        {heading}
        <TileUnread metrics={metrics} what="the list" read={read} />
      </TileCard>
    )
  }
  return (
    <TileCard metrics={metrics}>
      <View style={[below ? styles.stacked : styles.row, { gap: metrics.tileGap }]}>
        <View style={below ? styles.wide : styles.fill}>
          {heading}
          {known ? (
            <TileOpen
              metrics={metrics}
              label={`${name}, ${list?.open ? words : words.toLowerCase()}`}
              hint={list ? 'Opens the list' : 'Opens the lists'}
              onPress={() => (list ? openList(list.id) : router.navigate('/(tabs)/lists' as never))}
            >
              <TodayText style={[tileText(wordsSize), styles.count]}>{words}</TodayText>
            </TileOpen>
          ) : (
            <TileWaiting metrics={metrics} what="the list" />
          )}
        </View>
        <TileButton metrics={metrics} strong icon="plus" text="Add" label={`Add to ${name}`} onPress={() => void add()} disabled={!known} />
      </View>
    </TileCard>
  )
}

export const groceriesTile: TodayTile = { name: 'groceries', label: LABEL, column: 'right', useTile: useGroceriesTile, Tile: memo(GroceriesTileView) }

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { alignItems: 'flex-start' },
  fill: { flex: 1 },
  wide: { alignSelf: 'stretch' },
  count: { fontWeight: '700' },
})
