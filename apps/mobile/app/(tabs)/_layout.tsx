import { Platform, useWindowDimensions } from 'react-native'
import { Tabs } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../contexts/ThemeContext'
import { TabContentWidthContext } from '../../contexts/TabContentWidthContext'
import { RAIL_WIDTH, contentWidth, useSidebar } from '../../lib/tab-shell'

export default function TabLayout() {
  const { accent } = useTheme()
  // Window width, so Split View / Slide Over resizes and rotation both flip it.
  // Same <Tabs> element either way: only a few options change, and
  // BottomTabView keys the bar and the screens, so React reorders them rather
  // than remounting (screen state survives the flip).
  const { width } = useWindowDimensions()
  // iPad only (iPhone Pro Max landscape keeps the bottom bar), and only when
  // the narrow rail still leaves >= 900pt for the two-pane screens.
  const isPad = Platform.OS === 'ios' && Platform.isPad
  const sidebar = useSidebar(width, isPad)
  // What the screens actually get, so their first frame is not laid out at the
  // (wider) window width and then collapsed once onLayout reports.
  const tabContentWidth = sidebar ? contentWidth(width, RAIL_WIDTH) : width

  return (
    <TabContentWidthContext.Provider value={tabContentWidth}>
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: accent,
          tabBarInactiveTintColor: '#9CA3AF',
          headerShown: false,
          tabBarPosition: sidebar ? 'left' : 'bottom',
          // Narrow rail: 'material' variant with labels under the icons. The
          // default left sidebar (uikit, labels beside icons) is a 360pt drawer
          // at window >= 768, which would leave the screens only window - 360.
          // 'material' is only valid for left/right, hence the conditionals. Its
          // active item is washed with 12% of the active tint (the accent).
          tabBarVariant: sidebar ? 'material' : undefined,
          tabBarLabelPosition: sidebar ? 'below-icon' : undefined,
          // Pin the rail: with labels below the icons the bar is content-sized.
          tabBarStyle: sidebar ? { width: RAIL_WIDTH } : undefined,
        }}
      >
        <Tabs.Screen
          name="calendar"
          options={{
            title: 'Calendar',
            tabBarAccessibilityLabel: 'Calendar tab',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="calendar-outline" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="tasks"
          options={{
            title: 'Tasks',
            tabBarAccessibilityLabel: 'Tasks tab',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="checkbox-outline" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="lists"
          options={{
            title: 'Lists',
            tabBarAccessibilityLabel: 'Lists tab',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="document-text-outline" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="meals"
          options={{
            title: 'Meals',
            tabBarAccessibilityLabel: 'Meals tab',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="restaurant-outline" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="more"
          options={{
            title: 'More',
            tabBarAccessibilityLabel: 'More options tab',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="menu-outline" size={size} color={color} />
            ),
          }}
        />
      </Tabs>
    </TabContentWidthContext.Provider>
  )
}
