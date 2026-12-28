import { useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/** Reads `text` out when it appears or changes. On Android the live region of the text does it, so there it would be said twice. */
export function useAnnounce(text: string | null): void {
  useEffect(() => {
    if (text && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}
