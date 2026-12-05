import React from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Share,
} from 'react-native'
import Constants from 'expo-constants'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme } from '../../theme'

// Set from EXPO_PUBLIC_APP_URL in app.config.ts (extra.appUrl).
const DISPLAY_URL =
  (Constants.expoConfig?.extra as { appUrl?: string } | undefined)?.appUrl ??
  process.env.EXPO_PUBLIC_APP_URL ??
  ''

export default function WallDisplayScreen() {
  const { accent } = useAppTheme()

  const handleShare = async () => {
    await Share.share({
      message: `View our family calendar at ${DISPLAY_URL}`,
      url: DISPLAY_URL,
    })
  }

  return (
    <View style={styles.container}>

      <View style={styles.content}>
        <View style={styles.iconContainer}>
          <Ionicons name="tv-outline" size={80} color={accent} />
        </View>

        <View style={styles.urlCard}>
          <Text style={styles.urlLabel}>Display URL</Text>
          <Text style={[styles.urlText, { color: accent }]}>{DISPLAY_URL}</Text>
        </View>

        <Text style={styles.description}>
          Open this URL on any browser, tablet, or wall-mounted screen. Your
          household calendar syncs automatically — no pairing needed.
        </Text>

        <TouchableOpacity
          style={[styles.shareButton, { backgroundColor: accent }]}
          onPress={handleShare}
          accessibilityLabel="Share display URL"
          accessibilityRole="button"
        >
          <Ionicons name="share-outline" size={20} color="#fff" style={styles.shareIcon} />
          <Text style={styles.shareButtonText}>Share URL</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 40,
    alignItems: 'center',
  },
  iconContainer: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 32,
  },
  urlCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    width: '100%',
    alignItems: 'center',
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  urlLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  urlText: {
    fontSize: 18,
    fontWeight: '600',
  },
  description: {
    fontSize: 15,
    color: '#666',
    textAlign: 'center',
    lineHeight: 22,
    paddingHorizontal: 16,
    marginBottom: 32,
  },
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
    minHeight: 52,
  },
  shareIcon: {
    marginRight: 8,
  },
  shareButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
})
