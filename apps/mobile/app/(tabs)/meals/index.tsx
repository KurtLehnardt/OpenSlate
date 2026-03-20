import { View, Text, StyleSheet } from 'react-native'

export default function MealsScreen() {
  return (
    <View style={styles.container} accessible accessibilityLabel="Meals screen">
      <Text style={styles.title}>Meals</Text>
      <Text style={styles.subtitle}>Your family meals will appear here</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#666' },
})
