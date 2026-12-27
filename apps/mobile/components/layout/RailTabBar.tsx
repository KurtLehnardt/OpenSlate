import React, { type ComponentProps } from 'react'
import { View, TouchableOpacity, StyleSheet, Platform, type ViewStyle } from 'react-native'
import { Text } from '../ui/Text'
import type { Tabs } from 'expo-router'
import { useAppTheme } from '../../theme'
import { RAIL_WIDTH, railItems } from '../../lib/tab-shell'

/** Props the navigator hands a custom tab bar (bottom-tabs BottomTabBarProps). */
export type RailTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0]

const ITEM_MIN_HEIGHT = 56

/**
 * Left rail for wide iPad windows. The stock bottom-tabs left bar cannot pin
 * one item to the bottom, so this renders the tabs itself: Today (where it is
 * turned on), Calendar, Tasks, Lists and Meals stacked at the top, More alone at the bottom-left (see
 * railItems). Width stays pinned to RAIL_WIDTH, which is what the two-pane
 * screens' >= 900pt content budget in lib/tab-shell.ts assumes.
 * Not used for the bottom bar: narrow windows keep the stock bar, More last.
 */
export function RailTabBar({ state, descriptors, navigation, insets }: RailTabBarProps) {
  const { colors } = useAppTheme()
  // expo-router turns `href: null` into this style, which hides the item in the stock bar.
  const { top, bottom } = railItems(
    state.routes,
    (route) => StyleSheet.flatten(descriptors[route.key].options.tabBarItemStyle as ViewStyle | undefined)?.display === 'none'
  )

  const renderItem = (route: (typeof state.routes)[number]) => {
    const { options } = descriptors[route.key]
    const focused = state.routes[state.index]?.key === route.key
    const active = options.tabBarActiveTintColor ?? colors.tabBarActive
    const inactive = options.tabBarInactiveTintColor ?? colors.textSecondary
    const color = focused ? active : inactive
    const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : (options.title ?? '')

    const onPress = () => {
      const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
      if (!focused && !event.defaultPrevented) {
        navigation.navigate(route.name, route.params)
      }
    }
    const onLongPress = () => {
      navigation.emit({ type: 'tabLongPress', target: route.key })
    }

    return (
      <TouchableOpacity
        key={route.key}
        style={[styles.item, focused && { backgroundColor: `${active}1F` }]}
        onPress={onPress}
        onLongPress={onLongPress}
        // Same as the stock bar: iOS does not honour the 'tab' role.
        accessibilityRole={Platform.OS === 'ios' ? 'button' : 'tab'}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
        accessibilityState={{ selected: focused }}
        testID={options.tabBarButtonTestID}
      >
        {options.tabBarIcon?.({ focused, color, size: 26 })}
        <Text style={[styles.label, { color }]} numberOfLines={1} allowFontScaling={false}>
          {label}
        </Text>
      </TouchableOpacity>
    )
  }

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.rail,
        {
          backgroundColor: colors.tabBar,
          borderRightColor: colors.tabBarBorder,
          paddingTop: insets.top + 12,
          paddingBottom: insets.bottom + 12,
          paddingLeft: insets.left + 12,
        },
      ]}
    >
      <View style={styles.group}>{top.map(renderItem)}</View>
      <View style={styles.spacer} />
      <View style={styles.group}>{bottom.map(renderItem)}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  rail: {
    width: RAIL_WIDTH,
    paddingRight: 12,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  group: {
    gap: 4,
  },
  spacer: {
    flex: 1,
  },
  item: {
    minHeight: ITEM_MIN_HEIGHT,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  label: {
    fontSize: 10,
    fontWeight: '500',
  },
})
