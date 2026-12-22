import React, { useEffect } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { ScreenContainer } from '../../../components/layout/ScreenContainer'
import { SettingsMenuSection } from '../../../components/settings/SettingsMenuSection'
import { findSettingsCategory, useCategoryItems } from '../../(tabs)/more'

/**
 * One settings category (Family & members, Display, ...) opened from the More
 * tab: its rows, each pushing the same settings screen as before. Admin
 * screens keep their own PIN gate. An unknown category goes back to More.
 */
export default function SettingsCategoryScreen() {
  const router = useRouter()
  const { category: id } = useLocalSearchParams<{ category?: string }>()
  const category = findSettingsCategory(id)
  const itemsOf = useCategoryItems()

  useEffect(() => {
    if (!category) router.replace('/(tabs)/more' as never)
  }, [category, router])

  if (!category) return null

  return (
    <ScreenContainer variant="list">
      <Stack.Screen options={{ title: category.title }} />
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
      </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  // Side padding comes from ScreenContainer.
  contentInset: { paddingVertical: 20, paddingBottom: 24 },
})
