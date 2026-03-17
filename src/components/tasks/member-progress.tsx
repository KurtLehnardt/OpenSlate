'use client'

import type { Member, Task, TaskCompletion } from '@/types/database'

interface TaskWithMember extends Task {
  assigned_member: { id: string; name: string; color: string } | null
}

interface MemberProgressProps {
  members: Member[]
  tasks: TaskWithMember[]
  completions: TaskCompletion[]
}

export function MemberProgress({ members, tasks, completions }: MemberProgressProps) {
  return (
    <div className="flex flex-wrap gap-3">
      {members.map((member) => {
        const memberTasks = tasks.filter(
          (t) => t.assigned_member_id === member.id || !t.assigned_member_id
        )
        const memberCompletions = completions.filter(
          (c) => c.member_id === member.id
        )
        const totalTasks = memberTasks.length
        const completedCount = memberCompletions.length
        const percent = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0

        return (
          <div
            key={member.id}
            className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 min-w-[160px] flex-1"
          >
            <div
              className="size-3 rounded-full shrink-0"
              style={{ backgroundColor: member.color }}
            />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium truncate">{member.name}</span>
                <span className="text-muted-foreground ml-1">
                  {completedCount}/{totalTasks}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500 ease-out"
                  style={{
                    width: `${percent}%`,
                    backgroundColor: member.color,
                  }}
                />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
