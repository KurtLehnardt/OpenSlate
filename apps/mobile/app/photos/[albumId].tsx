import React, { useCallback } from 'react'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { AlbumPhotosPane } from '../../components/photos/AlbumPhotosPane'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { ALL_PHOTOS, useAlbumsQuery } from '../../hooks/queries/usePhotosQuery'

/** One album (or All photos, id 'all') on a narrow screen. */
export default function AlbumScreen() {
  const router = useRouter()
  const { albumId } = useLocalSearchParams<{ albumId: string }>()
  const id = typeof albumId === 'string' && albumId ? albumId : ALL_PHOTOS
  const { albums } = useAlbumsQuery()
  const title = id === ALL_PHOTOS ? 'All photos' : albums.find((a) => a.id === id)?.title ?? 'Album'
  const back = useCallback(() => {
    if (router.canGoBack()) router.back()
    else router.replace('/photos' as never)
  }, [router])
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScreenContainer variant="wide">
        <AlbumPhotosPane albumId={id} onGone={back} showTitle={false} />
      </ScreenContainer>
    </>
  )
}
