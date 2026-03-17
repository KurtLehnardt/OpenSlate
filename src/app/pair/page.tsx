import { Suspense } from 'react'
import { PairForm } from './pair-form'

export default function PairPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background p-4">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      }
    >
      <PairForm />
    </Suspense>
  )
}
