import { Tabs } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../contexts/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'

export default function TabLayout() {
  const { accent } = useTheme()
  // Window width, so Split View / Slide Over resizes and rotation both flip it.
  // Same <Tabs> element either way: only the tabBarPosition option changes, and
  // BottomTabView keys the bar and the screens, so React reorders them rather
  // than remounting (screen state survives the flip).
  const { breakpoint } = useBreakpoint()
  const sidebar = breakpoint === 'expanded'

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: accent,
        tabBarInactiveTintColor: '#9CA3AF',
        headerShown: false,
        tabBarPosition: sidebar ? 'left' : 'bottom',
        // The sidebar's active item is filled with the navigation theme's
        // primary by default, which would clash with the accent-coloured
        // label. Use a light wash of the accent instead ('1F' is ~12% alpha;
        // accents are 6-digit hex).
        tabBarActiveBackgroundColor: sidebar ? `${accent}1F` : undefined,
        tabBarLabelStyle: sidebar ? { fontSize: 16, fontWeight: '600' } : undefined,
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
  )
}
