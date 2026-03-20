import { View, Text, StyleSheet } from 'react-native'

export default function TasksScreen() {
  return (
    <View style={styles.container} accessible accessibilityLabel="Tasks screen">
      <Text style={styles.title}>Tasks</Text>
      <Text style={styles.subtitle}>Your family tasks will appear here</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#666' },
})
