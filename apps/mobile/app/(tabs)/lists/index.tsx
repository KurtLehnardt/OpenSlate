import { View, Text, StyleSheet } from 'react-native'

export default function ListsScreen() {
  return (
    <View style={styles.container} accessible accessibilityLabel="Lists screen">
      <Text style={styles.title}>Lists</Text>
      <Text style={styles.subtitle}>Your family lists will appear here</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#666' },
})
