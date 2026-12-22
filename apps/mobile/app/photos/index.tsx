import React, { useCallback, useState } from 'react'
import { useRouter } from 'expo-router'
import { AlbumPhotosPane } from '../../components/photos/AlbumPhotosPane'
import { AlbumsPane } from '../../components/photos/AlbumsPane'
import { TwoPane, useTwoPane } from '../../components/layout/TwoPane'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { ALL_PHOTOS } from '../../hooks/queries/usePhotosQuery'
import { presentation } from '../../lib/screensaver/presented'

function Master({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const router = useRouter()
  const { isSplit } = useTwoPane()
  const open = useCallback(
    (id: string) => {
      if (isSplit) onSelect(id)
      else presentation.requestPresent(() => router.push(`/photos/${id}` as never))
    },
    [isSplit, onSelect, router]
  )
  return <AlbumsPane selectedId={isSplit ? selected : undefined} onOpen={open} showAdd={!isSplit} />
}

/**
 * Photos (More > Display > Photos): albums as cover cards. On an iPad wide enough for
 * two panes the chosen album's photos show beside the list; otherwise tapping
 * an album opens it (app/photos/[albumId].tsx).
 */
export default function PhotosScreen() {
  const [selected, setSelected] = useState<string>(ALL_PHOTOS)
  const goAll = useCallback(() => setSelected(ALL_PHOTOS), [])
  return (
    <TwoPane
      masterWidth={380}
      master={<Master selected={selected} onSelect={setSelected} />}
      detail={
        <ScreenContainer variant="wide">
          <AlbumPhotosPane albumId={selected} onGone={goAll} />
        </ScreenContainer>
      }
    />
  )
}
