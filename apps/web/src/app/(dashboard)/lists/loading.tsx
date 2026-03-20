import { Skeleton } from "@/components/ui/skeleton"

export default function ListsLoading() {
  return (
    <div className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-12 w-28 rounded-lg" />
      </div>

      <div className="flex gap-4">
        {/* Left panel */}
        <div className="w-full lg:w-64 shrink-0 space-y-1">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-xl px-3 py-3">
              <Skeleton className="h-5 w-28 mb-1" />
              <Skeleton className="h-3 w-20" />
            </div>
          ))}
        </div>

        {/* Right panel */}
        <div className="flex-1 min-w-0 hidden lg:block">
          <div className="rounded-xl border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b">
              <Skeleton className="h-5 w-32 mb-1" />
              <Skeleton className="h-3 w-20" />
            </div>
            <div className="divide-y">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-2 min-h-[48px]">
                  <Skeleton className="w-4 h-4" />
                  <Skeleton className="size-12 rounded-xl" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="size-10 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
