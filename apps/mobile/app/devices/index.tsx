import React, { useCallback, useEffect, useState } from 'react'
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
} from 'react-native'
import { useRouter } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'

interface DeviceLink {
  id: string
  device_name: string
  device_type: string | null
  is_active: boolean
  last_seen_at: string | null
  linked_at: string | null
}

function formatLastSeen(timestamp: string | null): string {
  if (!timestamp) return 'Never'
  const date = new Date(timestamp)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMin = Math.floor(diffMs / 60000)

  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHrs = Math.floor(diffMin / 60)
  if (diffHrs < 24) return `${diffHrs}h ago`
  const diffDays = Math.floor(diffHrs / 24)
  return `${diffDays}d ago`
}

function deviceTypeIcon(type: string | null): string {
  switch (type) {
    case 'wall_display':
      return 'TV'
    case 'tablet':
      return 'Tablet'
    case 'phone':
      return 'Phone'
    default:
      return 'Device'
  }
}

export default function DeviceListScreen() {
  const router = useRouter()
  const { household } = useHousehold()
  const [devices, setDevices] = useState<DeviceLink[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const fetchDevices = useCallback(async () => {
    if (!household) {
      setDevices([])
      setLoading(false)
      setRefreshing(false)
      return
    }

    const { data, error } = await supabase
      .from('device_links')
      .select('id, device_name, device_type, is_active, last_seen_at, linked_at')
      .eq('household_id', household.id)
      .order('created_at', { ascending: false })

    if (!error && data) {
      setDevices(data)
    }
    setLoading(false)
    setRefreshing(false)
  }, [household])

  useEffect(() => {
    fetchDevices()
  }, [fetchDevices])

  const onRefresh = () => {
    setRefreshing(true)
    fetchDevices()
  }

  const renderDevice = ({ item }: { item: DeviceLink }) => (
    <View
      style={styles.deviceCard}
      accessibilityLabel={`${item.device_name}, ${item.is_active ? 'active' : 'inactive'}, last seen ${formatLastSeen(item.last_seen_at)}`}
    >
      <View style={styles.deviceInfo}>
        <View style={styles.deviceHeader}>
          <Text style={styles.deviceIcon}>{deviceTypeIcon(item.device_type)}</Text>
          <View style={styles.deviceText}>
            <Text style={styles.deviceName}>{item.device_name}</Text>
            <Text style={styles.deviceMeta}>
              Last seen: {formatLastSeen(item.last_seen_at)}
            </Text>
          </View>
        </View>
      </View>
      <View
        style={[
          styles.statusBadge,
          item.is_active ? styles.activeBadge : styles.inactiveBadge,
        ]}
      >
        <Text
          style={[
            styles.statusText,
            item.is_active ? styles.activeText : styles.inactiveText,
          ]}
        >
          {item.is_active ? 'Active' : 'Inactive'}
        </Text>
      </View>
    </View>
  )

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#4F46E5" />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <Text style={styles.screenTitle}>Devices</Text>

      <FlatList
        data={devices}
        keyExtractor={(item) => item.id}
        renderItem={renderDevice}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No devices paired</Text>
            <Text style={styles.emptySubtitle}>
              Pair a wall display or tablet to show your family calendar
            </Text>
          </View>
        }
      />

      <TouchableOpacity
        style={styles.pairButton}
        onPress={() => router.push('/devices/pair')}
        accessibilityLabel="Pair a new device"
        accessibilityRole="button"
      >
        <Text style={styles.pairButtonText}>Pair New Device</Text>
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  screenTitle: {
    fontSize: 28,
    fontWeight: '700',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
  },
  list: {
    padding: 20,
    paddingTop: 8,
  },
  deviceCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  deviceInfo: {
    flex: 1,
  },
  deviceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  deviceIcon: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4F46E5',
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    overflow: 'hidden',
    marginRight: 12,
  },
  deviceText: {
    flex: 1,
  },
  deviceName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  deviceMeta: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  activeBadge: {
    backgroundColor: '#ECFDF5',
  },
  inactiveBadge: {
    backgroundColor: '#FEF2F2',
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  activeText: {
    color: '#059669',
  },
  inactiveText: {
    color: '#DC2626',
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  pairButton: {
    backgroundColor: '#4F46E5',
    marginHorizontal: 20,
    marginBottom: 32,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  pairButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
})
