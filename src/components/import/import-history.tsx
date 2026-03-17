'use client'

import Link from 'next/link'
import { FileText, ImageIcon, Mail } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

interface ImportRow {
  id: string
  source: string
  original_filename: string | null
  status: string
  created_at: string
  item_count: number
}

interface Props {
  imports: ImportRow[]
}

const sourceIcons: Record<string, React.ElementType> = {
  pdf: FileText,
  photo: ImageIcon,
  email: Mail,
}

const statusVariants: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'outline',
  processing: 'secondary',
  ready: 'default',
  completed: 'secondary',
  failed: 'destructive',
}

export function ImportHistory({ imports }: Props) {
  if (imports.length === 0) {
    return (
      <div className="text-center py-8">
        <p className="text-sm text-muted-foreground">No imports yet</p>
      </div>
    )
  }

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">History</h2>
      <div className="space-y-2">
        {imports.map((imp) => {
          const SourceIcon = sourceIcons[imp.source] ?? FileText
          const date = new Date(imp.created_at).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })

          return (
            <Link
              key={imp.id}
              href={`/import/${imp.id}`}
              className="flex items-center gap-3 rounded-xl border p-3 hover:bg-muted/50 transition-colors min-h-[48px]"
            >
              <SourceIcon className="size-5 text-muted-foreground shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">
                  {imp.original_filename ?? 'Import'}
                </p>
                <div className="flex items-center gap-2 mt-0.5">
                  <Badge variant="outline" className="text-[10px]">
                    {imp.source}
                  </Badge>
                  <Badge variant={statusVariants[imp.status] ?? 'outline'} className="text-[10px]">
                    {imp.status}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {date}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {imp.item_count} item{imp.item_count !== 1 ? 's' : ''}
                  </span>
                </div>
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
