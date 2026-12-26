import React from 'react'
import { StyleSheet, View } from 'react-native'

/** The small mark of a list's colour beside its name in a chip. The ring keeps it visible on an accent fill. */
export function ListColorDot({ color, ring }: { color: string; ring: string }) {
  return <View testID="list-color-dot" style={[styles.dot, { backgroundColor: color, borderColor: ring }]} />
}

const styles = StyleSheet.create({
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
})
