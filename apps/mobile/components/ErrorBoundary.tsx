import React, { Component, ErrorInfo, useMemo } from 'react'
import { View, TouchableOpacity, ScrollView, StyleSheet } from 'react-native'
import { Text } from './ui/Text'
import { useAppTheme, type Palette } from '../theme'

interface Props { children: React.ReactNode }
interface State { hasError: boolean; error: Error | null }

function ErrorFallback({ error, onReset }: { error: Error | null; onReset: () => void }) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Something went wrong</Text>
      <ScrollView style={styles.messageScroll} contentContainerStyle={styles.messageContent}>
        <Text style={styles.message}>{error?.message || 'An unexpected error occurred'}</Text>
      </ScrollView>
      <TouchableOpacity style={styles.button} onPress={onReset} accessibilityRole="button">
        <Text style={styles.buttonText}>Try Again</Text>
      </TouchableOpacity>
    </View>
  )
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // In production, report to Sentry
    console.error('ErrorBoundary caught:', error, errorInfo)
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback error={this.state.error} onReset={this.handleReset} />
    }
    return this.props.children
  }
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background },
  title: { fontSize: 20, fontWeight: 'bold', marginBottom: 8, color: colors.textPrimary },
  // Long error text scrolls instead of pushing the button off screen.
  messageScroll: { flexGrow: 0, flexShrink: 1, maxWidth: '100%', marginBottom: 24 },
  messageContent: { flexGrow: 1, justifyContent: 'center' },
  message: { fontSize: 14, color: colors.textSecondary, textAlign: 'center' },
  button: { backgroundColor: colors.primary, borderRadius: 8, padding: 14, minWidth: 160, alignItems: 'center' },
  buttonText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
})
