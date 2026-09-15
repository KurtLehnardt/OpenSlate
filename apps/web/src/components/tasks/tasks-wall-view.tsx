'use client'

import { useTransition } from 'react'
import { CompletionAnimation } from '@/components/tasks/completion-animation'
import type { Task, TaskCompletion, Member } from '@/types/database'

interface TaskWithMember extends Task {
  assigned_member: { id: string; name: string; color: string } | null
}

interface TasksWallViewProps {
  members: Member[]
  tasks: TaskWithMember[]
  completions: TaskCompletion[]
  currentMemberId: string
  onToggleComplete: (task: TaskWithMember, memberId: string) => void
  animatingTaskId: string | null
  animatingStarValue: number
  onAnimationComplete: () => void
  isPending: boolean
}

export function TasksWallView({
  members,
  tasks,
  completions,
  currentMemberId,
  onToggleComplete,
  animatingTaskId,
  animatingStarValue,
  onAnimationComplete,
  isPending,
}: TasksWallViewProps) {
  function getCompletionForTask(taskId: string, memberId: string): TaskCompletion | undefined {
    return completions.find((c) => c.task_id === taskId && c.member_id === memberId)
  }

  function getMemberTasks(memberId: string): TaskWithMember[] {
    return tasks.filter((t) => t.assigned_member_id === memberId || !t.assigned_member_id)
  }

  return (
    <div className="wall-display-container w-full h-full min-h-screen p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-4xl font-bold">Today&apos;s Tasks</h1>
        <div className="text-2xl text-muted-foreground">
          {new Date().toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </div>
      </div>

      {/* Member columns */}
      <div
        className="grid gap-6 h-[calc(100vh-140px)]"
        style={{ gridTemplateColumns: `repeat(${members.length}, 1fr)` }}
      >
        {members.map((member) => {
          const memberTasks = getMemberTasks(member.id)
          const memberCompletions = completions.filter((c) => c.member_id === member.id)
          const completedCount = memberCompletions.filter((c) =>
            memberTasks.some((t) => t.id === c.task_id)
          ).length
          const totalTasks = memberTasks.length
          const percent = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0

          return (
            <div
              key={member.id}
              className="flex flex-col rounded-2xl border bg-card overflow-hidden"
            >
              {/* Member header */}
              <div className="px-5 pt-5 pb-3 shrink-0">
                <div className="flex items-center gap-3 mb-3">
                  <div
                    className="size-5 rounded-full shrink-0"
                    style={{ backgroundColor: member.color }}
                  />
                  <span
                    className="text-2xl font-bold truncate"
                    style={{ color: member.color }}
                  >
                    {member.name}
                  </span>
                  <span className="text-lg text-muted-foreground ml-auto whitespace-nowrap">
                    {completedCount}/{totalTasks}
                  </span>
                </div>

                {/* Progress bar */}
                <div className="h-3 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500 ease-out"
                    style={{
                      width: `${percent}%`,
                      backgroundColor: member.color,
                    }}
                  />
                </div>
              </div>

              {/* Task list */}
              <div className="flex-1 overflow-y-auto px-3 pb-3">
                <div className="space-y-1">
                  {memberTasks.map((task) => {
                    const completion = getCompletionForTask(task.id, member.id)
                    const isCompleted = !!completion

                    return (
                      <div
                        key={task.id}
                        className={`relative flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${
                          isCompleted
                            ? 'opacity-60'
                            : 'hover:bg-muted/30'
                        }`}
                      >
                        {/* Large checkbox */}
                        <button
                          onClick={() => onToggleComplete(task, member.id)}
                          disabled={isPending}
                          className={`flex items-center justify-center shrink-0 rounded-xl border-2 transition-all ${
                            isCompleted
                              ? 'bg-green-500 border-green-500 text-white'
                              : 'border-muted-foreground/30 hover:border-primary'
                          }`}
                          style={{ width: 48, height: 48 }}
                        >
                          {isCompleted && (
                            <svg
                              width="28"
                              height="28"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </button>

                        {/* Task title */}
                        <span
                          className={`text-lg font-medium flex-1 min-w-0 line-clamp-2 ${
                            isCompleted ? 'line-through text-muted-foreground' : ''
                          }`}
                          style={{ fontSize: '18px' }}
                        >
                          {task.title}
                        </span>

                        {/* Star value */}
                        <span className="flex items-center gap-1 text-base text-yellow-500 font-semibold shrink-0">
                          {task.star_value} ⭐
                        </span>

                        {/* Completion animation */}
                        {animatingTaskId === task.id && (
                          <CompletionAnimation
                            starValue={animatingStarValue}
                            onComplete={onAnimationComplete}
                          />
                        )}
                      </div>
                    )
                  })}

                  {memberTasks.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground text-lg">
                      No tasks assigned
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
