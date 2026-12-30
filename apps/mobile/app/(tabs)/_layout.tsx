import { Platform, useWindowDimensions } from 'react-native'
import { Tabs } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useAppTheme } from '../../theme'
import { TabContentWidthContext } from '../../contexts/TabContentWidthContext'
import { RailTabBar } from '../../components/layout/RailTabBar'
import { RAIL_WIDTH, contentWidth, useSidebar } from '../../lib/tab-shell'
import { INITIAL_TAB_ROUTE } from '../../lib/shell/route'
import { useTodaySettings } from '../../hooks/useTodaySettings'

// Where the app opens: homePath() in lib/shell/route.ts.
export const unstable_settings = { initialRouteName: INITIAL_TAB_ROUTE }

export default function TabLayout() {
  const { colors } = useAppTheme()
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
  // Always registered, so a link to it finds a screen. Without its tab it stands last: the first route is where Back
  // leads from another tab, and that must stay the calendar.
  const { show: showToday, moreOnToday } = useTodaySettings()
  const today = (
    <Tabs.Screen
      key="today"
      name="today/index"
      options={{
        title: 'Today',
        tabBarLabel: 'Today',
        tabBarAccessibilityLabel: 'Today tab',
        tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="home" size={size} color={color} />,
        href: showToday ? undefined : null,
      }}
    />
  )

  return (
    <TabContentWidthContext.Provider value={tabContentWidth}>
      {/* Tab folders have no _layout, so expo-router names each route '<folder>/index'. */}
      {/* Matching on the bare folder name never applies these options, and the route name leaks into the label. */}
      <Tabs
        // Wide iPad: RailTabBar renders a pinned 96pt rail (the stock left bar
        // cannot pin More to the bottom and sizes itself from content).
        // Narrow windows keep the stock bottom bar, More last.
        tabBar={sidebar ? (props) => <RailTabBar {...props} /> : undefined}
        screenOptions={{
          tabBarActiveTintColor: colors.tabBarActive,
          tabBarInactiveTintColor: colors.textSecondary,
          tabBarStyle: { backgroundColor: colors.tabBar, borderColor: colors.tabBarBorder },
          headerShown: false,
          tabBarPosition: sidebar ? 'left' : 'bottom',
        }}
      >
        {/* Lists, because the navigator warns about a child that is null. */}
        {showToday ? [today] : []}
        <Tabs.Screen
          name="calendar/index"
          options={{
            title: 'Calendar',
            tabBarLabel: 'Calendar',
            tabBarAccessibilityLabel: 'Calendar tab',
            tabBarIcon: ({ color, size }) => (
              <MaterialCommunityIcons name="calendar" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="tasks/index"
          options={{
            title: 'Tasks',
            tabBarLabel: 'Tasks',
            tabBarAccessibilityLabel: 'Tasks tab',
            tabBarIcon: ({ color, size }) => (
              <MaterialCommunityIcons name="broom" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="lists/index"
          options={{
            title: 'Lists',
            tabBarLabel: 'Lists',
            tabBarAccessibilityLabel: 'Lists tab',
            tabBarIcon: ({ color, size }) => (
              <MaterialCommunityIcons name="format-list-bulleted" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="meals/index"
          options={{
            title: 'Meals',
            tabBarLabel: 'Meals',
            tabBarAccessibilityLabel: 'Meals tab',
            tabBarIcon: ({ color, size }) => (
              <MaterialCommunityIcons name="silverware-fork-knife" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="more/index"
          options={{
            title: 'More',
            tabBarLabel: 'More',
            tabBarAccessibilityLabel: 'More options tab',
            tabBarIcon: ({ color, size }) => (
              <MaterialCommunityIcons name="cog" size={size} color={color} />
            ),
            // An iPhone has room for five tabs. With Today, More is a button there; links still find the screen.
            href: moreOnToday ? null : undefined,
          }}
        />
        {showToday ? [] : [today]}
      </Tabs>
    </TabContentWidthContext.Provider>
  )
}
