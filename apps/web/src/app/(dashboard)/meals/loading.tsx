import { Skeleton } from '@/components/ui/skeleton'

export default function MealsLoading() {
  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-20" />
        <div className="flex gap-2">
          <Skeleton className="h-11 w-24 rounded-lg" />
          <Skeleton className="h-11 w-40 rounded-lg" />
        </div>
      </div>

      {/* Week navigation */}
      <div className="flex items-center justify-between">
        <Skeleton className="size-11 rounded-lg" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="size-11 rounded-lg" />
      </div>

      {/* Desktop grid skeleton */}
      <div className="hidden md:grid grid-cols-[auto_repeat(7,1fr)] gap-1">
        {/* Header row */}
        <div />
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="text-center py-2">
            <Skeleton className="h-3 w-8 mx-auto mb-1" />
            <Skeleton className="h-3 w-12 mx-auto" />
          </div>
        ))}

        {/* 4 meal rows */}
        {Array.from({ length: 4 }).map((_, row) => (
          <div key={row} className="contents">
            <div className="flex items-center pr-2">
              <Skeleton className="h-3 w-16" />
            </div>
            {Array.from({ length: 7 }).map((_, col) => (
              <div key={col} className="p-0.5">
                <Skeleton className="h-12 w-full rounded-lg" />
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Mobile skeleton */}
      <div className="md:hidden space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-xl border bg-card p-3">
            <Skeleton className="h-4 w-28 mb-3" />
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, j) => (
                <div key={j} className="flex items-center gap-2">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-12 flex-1 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
