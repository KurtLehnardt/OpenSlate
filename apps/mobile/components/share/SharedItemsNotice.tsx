import { useEffect } from 'react'
import { usePathname } from 'expo-router'
import { useAnnounce } from '../../hooks/useAnnounce'
import { presentation } from '../../lib/screensaver/presented'
import { PantryToast } from '../pantry/PantryToast'

/** Above the tab bar, and above a message with Undo that the screen itself may show. */
const CLEAR_OF_THE_BOTTOM = 110

interface SharedItemsNoticeProps {
  count: number
  onOpen: () => void
  onDismiss: () => void
  /** Another screen or a sheet is open now. */
  onMoved: () => void
}

/** Something that was shared from another app waits, because the person may be typing. Opening it loses nothing: the screen stays below. */
export function SharedItemsNotice({ count, onOpen, onDismiss, onMoved }: SharedItemsNoticeProps) {
  const text = count === 1 ? '1 shared item is waiting' : `${count} shared items are waiting`
  useAnnounce(text)
  const path = usePathname()
  useEffect(onMoved, [path, onMoved])
  useEffect(() => presentation.subscribe(onMoved), [onMoved])
  return (
    <PantryToast
      toast={{ text, action: { text: 'Open', label: count === 1 ? 'Open the shared item' : 'Open the first shared item', onPress: onOpen } }}
      onDismiss={onDismiss}
      bottomOffset={CLEAR_OF_THE_BOTTOM}
    />
  )
}
