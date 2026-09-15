import { Redirect } from 'expo-router'
import { View, ActivityIndicator, StyleSheet } from 'react-native'
import { useAuth } from '../contexts/AuthContext'
import { useHousehold } from '../contexts/HouseholdContext'

export default function Index() {
  const { user, isLoading } = useAuth()
  const { household, isLoading: householdLoading } = useHousehold()

  if (isLoading || (user && householdLoading)) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    )
  }

  if (!user) {
    return <Redirect href="/(auth)/login" />
  }

  // A signed-in user with no household has nothing to look at on the calendar
  // and no way to create one from there.
  if (!household) {
    return <Redirect href="/onboarding" />
  }

  return <Redirect href="/(tabs)/calendar" />
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
})
