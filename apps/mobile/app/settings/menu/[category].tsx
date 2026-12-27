import React, { useEffect } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { ScreenContainer } from '../../../components/layout/ScreenContainer'
import { SettingsMenuSection } from '../../../components/settings/SettingsMenuSection'
import { WallDisplaySection } from '../../../components/settings/WallDisplaySection'
import { useSettingsItems } from '../../../hooks/useSettingsItems'
import { findSettingsCategory } from '../../../lib/settings/menu'

/**
 * One settings category (Family & members, Display, ...) opened from the More
 * tab: its rows, each pushing the same settings screen as before. Admin
 * screens keep their own PIN gate. The header title comes from the route
 * params (app/_layout.tsx). An unknown category goes back.
 */
export default function SettingsCategoryScreen() {
  const router = useRouter()
  const { category: id } = useLocalSearchParams<{ category?: string }>()
  const category = findSettingsCategory(id)
  const itemsOf = useSettingsItems()

  useEffect(() => {
    if (category) return
    if (router.canGoBack()) router.back()
    else router.replace('/(tabs)/more' as never)
  }, [category, router])

  if (!category) return null

  return (
    <ScreenContainer variant="list">
      <ScrollView style={styles.container} contentContainerStyle={styles.contentInset}>
        <SettingsMenuSection
          rows={itemsOf(category).map((item) => ({
            key: item.route,
            label: item.label,
            subtitle: item.subtitle,
            chevron: true,
            onPress: () => router.push(item.route as never),
          }))}
        />
        {category.id === 'display' ? <WallDisplaySection /> : null}
      </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  // Side padding comes from ScreenContainer.
  contentInset: { paddingVertical: 20, paddingBottom: 24 },
})
