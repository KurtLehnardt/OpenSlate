import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { Session, User, AuthChangeEvent } from '@supabase/supabase-js'
import { db } from '../lib/supabase'
import { logError } from '../lib/logger'

interface AuthContextType {
  session: Session | null
  user: User | null
  isLoading: boolean
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  isLoading: true,
  signOut: async () => {},
})

/**
 * Owns the Supabase session only.
 *
 * NOT MOUNTED: the local-only app has no accounts, and app/_layout.tsx no
 * longer renders AuthProvider. Routing lives in hooks/useFirstRunGate.ts
 * (lib/shell/route.ts), driven by local household state. This file remains
 * only because hooks/usePushRegistration.ts still imports it; the Supabase
 * purge task deletes both.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // Get initial session
    db.auth
      .getSession()
      .then(({ data: { session: initialSession }, error }) => {
        if (error) logError('auth', error, { phase: 'getSession' })
        setSession(initialSession)
      })
      .catch((err) => {
        logError('auth', err, { phase: 'getSession' })
      })
      .finally(() => {
        setIsLoading(false)
      })

    // Listen for auth changes
    const { data: { subscription } } = db.auth.onAuthStateChange(
      (event: AuthChangeEvent, nextSession: Session | null) => {
        if (event === 'SIGNED_OUT' || (event === 'TOKEN_REFRESHED' && !nextSession)) {
          // Session expired or user signed out
          setSession(null)
          return
        }
        setSession(nextSession)
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  /*
   * The offline queue is deliberately *not* cleared here. Entries are stamped
   * with their owning user (`lib/offline-queue.ts`) and the flush is scoped to
   * the signed-in user, so another account signing in on this device can never
   * replay them — while this user's unsynced writes survive until they sign
   * back in. Clearing would close the same hole by destroying that work.
   */
  const signOut = useCallback(async () => {
    const { error } = await db.auth.signOut()
    if (error) logError('auth', error, { phase: 'signOut' })
    setSession(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        isLoading,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
