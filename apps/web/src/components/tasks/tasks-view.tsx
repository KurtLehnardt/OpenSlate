'use client'

import { useState, useCallback, useMemo, useTransition, useRef } from 'react'
import { CheckSquare, Monitor } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getTasks, getCompletions, completeTask, uncompleteTask, deleteTask } from '@/app/(dashboard)/tasks/actions'
import { TaskFormDialog } from '@/components/tasks/task-form'
import { MemberProgress } from '@/components/tasks/member-progress'
import { CompletionAnimation } from '@/components/tasks/completion-animation'
import { StarAnimation } from '@/components/rewards/star-animation'
import { TasksWallView } from '@/components/tasks/tasks-wall-view'
import type { Task, TaskCompletion, Member } from '@/types/database'

interface TaskMemberJoin {
  member_id: string
  member: { id: string; name: string; color: string } | null
}

interface TaskWithMember extends Task {
  assigned_member: { id: string; name: string; color: string } | null
  task_members?: TaskMemberJoin[]
}

const CATEGORY_LABELS: Record<string, string> = {
  morning_routine: 'Morning Routine',
  after_school: 'After School',
  evening_routine: 'Evening Routine',
  chores: 'Chores',
  custom: 'Custom',
}

const CATEGORY_ICONS: Record<string, string> = {
  morning_routine: '🌅',
  after_school: '🎒',
  evening_routine: '🌙',
  chores: '🧹',
  custom: '📋',
}

const CATEGORY_ORDER = ['morning_routine', 'after_school', 'evening_routine', 'chores', 'custom']

interface TasksViewProps {
  initialTasks: TaskWithMember[]
  initialCompletions: TaskCompletion[]
}

export function TasksView({ initialTasks, initialCompletions }: TasksViewProps) {
  const { household, currentMember, members } = useHousehold()
  const [tasks, setTasks] = useState<TaskWithMember[]>(initialTasks)
  const [completions, setCompletions] = useState<TaskCompletion[]>(initialCompletions)
  const [showForm, setShowForm] = useState(false)
  const [editingTask, setEditingTask] = useState<Task | undefined>()
  const [filterMemberId, setFilterMemberId] = useState<string | null>(null)
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set())
  const [animatingTaskId, setAnimatingTaskId] = useState<string | null>(null)
  const [animatingStarValue, setAnimatingStarValue] = useState(1)
  const [starAnimTaskId, setStarAnimTaskId] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'list' | 'wall'>('list')
  const [isPending, startTransition] = useTransition()

  const today = new Date().toISOString().slice(0, 10)

  const refreshData = useCallback(() => {
    startTransition(async () => {
      const [tasksResult, completionsResult] = await Promise.all([
        getTasks(household.id),
        getCompletions(household.id, today),
      ])
      if (tasksResult.tasks) setTasks(tasksResult.tasks as TaskWithMember[])
      if (completionsResult.completions) setCompletions(completionsResult.completions)
    })
  }, [household.id, today])

  // Realtime sync for tasks
  useRealtime({
    table: 'tasks',
    filter: `household_id=eq.${household.id}`,
    onInsert: refreshData,
    onUpdate: refreshData,
    onDelete: refreshData,
  })

  // Realtime sync for completions
  useRealtime({
    table: 'task_completions',
    onInsert: refreshData,
    onUpdate: refreshData,
    onDelete: refreshData,
  })

  const filteredTasks = useMemo(() => {
    if (!filterMemberId) return tasks
    return tasks.filter((t) => {
      // Check task_members junction first
      const taskMemberIds = (t.task_members ?? []).map((tm) => tm.member_id)
      if (taskMemberIds.length > 0) {
        return taskMemberIds.includes(filterMemberId)
      }
      // Fallback to assigned_member_id (backward compat) or unassigned = everyone
      return t.assigned_member_id === filterMemberId || !t.assigned_member_id
    })
  }, [tasks, filterMemberId])

  // One pass over filteredTasks instead of one full scan per category (plus
  // another for the unknown-category bucket), recomputed on every render.
  const tasksByCategory = useMemo(() => {
    const knownCats = new Set<string>(CATEGORY_ORDER)
    const buckets = new Map<string, TaskWithMember[]>()

    for (const t of filteredTasks) {
      const rawCat = t.category || 'custom'
      const key = knownCats.has(rawCat) ? rawCat : t.category ? 'other' : 'custom'
      const existing = buckets.get(key)
      if (existing) existing.push(t)
      else buckets.set(key, [t])
    }

    // Preserve the original key ordering: CATEGORY_ORDER first, 'other' last.
    const out: Record<string, TaskWithMember[]> = {}
    for (const cat of CATEGORY_ORDER) {
      const b = buckets.get(cat)
      if (b && b.length > 0) out[cat] = b
    }
    const other = buckets.get('other')
    if (other && other.length > 0) out['other'] = other
    return out
  }, [filteredTasks])

  // `.find` / `.some` per task per render was O(tasks x completions). Index once.
  const { myCompletionByTask, completedTaskIds } = useMemo(() => {
    const mine = new Map<string, TaskCompletion>()
    const anyone = new Set<string>()
    for (const c of completions) {
      anyone.add(c.task_id)
      if (c.member_id === currentMember.id) mine.set(c.task_id, c)
    }
    return { myCompletionByTask: mine, completedTaskIds: anyone }
  }, [completions, currentMember.id])

  function getCompletionForTask(taskId: string): TaskCompletion | undefined {
    return myCompletionByTask.get(taskId)
  }

  function isTaskCompletedByAnyone(taskId: string): boolean {
    return completedTaskIds.has(taskId)
  }

  // Track in-flight toggles to prevent rapid double-clicks
  const pendingToggles = useRef(new Set<string>())

  async function handleToggleComplete(task: TaskWithMember, forMemberId?: string) {
    const memberId = forMemberId ?? currentMember.id

    // Block rapid clicks on the same task+member combo
    const toggleKey = `${task.id}:${memberId}`
    if (pendingToggles.current.has(toggleKey)) return
    pendingToggles.current.add(toggleKey)

    const existing = completions.find((c) => c.task_id === task.id && c.member_id === memberId)
    if (existing) {
      // Skip if it's an optimistic entry (server doesn't know about it yet)
      if (existing.id.startsWith('optimistic-')) {
        pendingToggles.current.delete(toggleKey)
        return
      }
      // Optimistic: remove completion immediately
      setCompletions((prev) => prev.filter((c) => c.id !== existing.id))
      startTransition(async () => {
        const result = await uncompleteTask(existing.id)
        if (result.error) toast.error(result.error)
        // Always refresh to get true state from server
        const [tasksResult, completionsResult] = await Promise.all([
          getTasks(household.id),
          getCompletions(household.id, today),
        ])
        if (tasksResult.tasks) setTasks(tasksResult.tasks as TaskWithMember[])
        if (completionsResult.completions) setCompletions(completionsResult.completions)
        pendingToggles.current.delete(toggleKey)
      })
    } else {
      // Optimistic: add completion immediately
      const optimisticCompletion: TaskCompletion = {
        id: `optimistic-${task.id}`,
        task_id: task.id,
        member_id: memberId,
        completed_at: new Date().toISOString(),
        stars_earned: task.star_value,
      }
      setCompletions((prev) => [...prev, optimisticCompletion])
      setAnimatingTaskId(task.id)
      setAnimatingStarValue(task.star_value)
      setStarAnimTaskId(task.id)
      startTransition(async () => {
        const result = await completeTask(task.id, memberId)
        if (result.error) {
          // Revert optimistic — but don't toast for "already completed" (race condition)
          if (!result.error.includes('already completed')) {
            toast.error(result.error)
          }
          setCompletions((prev) => prev.filter((c) => c.id !== optimisticCompletion.id))
        }
        // Always refresh to get true state (replaces optimistic with real completion)
        const [tasksResult, completionsResult] = await Promise.all([
          getTasks(household.id),
          getCompletions(household.id, today),
        ])
        if (tasksResult.tasks) setTasks(tasksResult.tasks as TaskWithMember[])
        if (completionsResult.completions) setCompletions(completionsResult.completions)
        pendingToggles.current.delete(toggleKey)
      })
    }
  }

  async function handleDeleteTask(taskId: string) {
    if (!confirm('Delete this task?')) return
    startTransition(async () => {
      const result = await deleteTask(taskId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Task deleted')
        refreshData()
      }
    })
  }

  function toggleCategory(cat: string) {
    setCollapsedCategories((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) {
        next.delete(cat)
      } else {
        next.add(cat)
      }
      return next
    })
  }

  if (viewMode === 'wall') {
    return (
      <div>
        {/* Floating toggle to switch back to list */}
        <div className="fixed top-20 right-4 z-[9999]">
          <Button
            variant="default"
            size="sm"
            onClick={() => setViewMode('list')}
            className="min-h-[44px] shadow-lg"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2">
              <line x1="8" y1="6" x2="21" y2="6" />
              <line x1="8" y1="12" x2="21" y2="12" />
              <line x1="8" y1="18" x2="21" y2="18" />
              <line x1="3" y1="6" x2="3.01" y2="6" />
              <line x1="3" y1="12" x2="3.01" y2="12" />
              <line x1="3" y1="18" x2="3.01" y2="18" />
            </svg>
            Exit Wall Display
          </Button>
        </div>
        <TasksWallView
          members={members}
          tasks={tasks}
          completions={completions}
          currentMemberId={currentMember.id}
          onToggleComplete={handleToggleComplete}
          animatingTaskId={animatingTaskId}
          animatingStarValue={animatingStarValue}
          onAnimationComplete={() => setAnimatingTaskId(null)}
          isPending={isPending}
        />
        <TaskFormDialog
          open={showForm}
          onOpenChange={setShowForm}
          task={editingTask}
          onSaved={refreshData}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Tasks</h1>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setViewMode('wall')}
            className="min-h-[48px]"
            title="Wall Display"
          >
            <Monitor className="size-4" />
          </Button>
          <Button onClick={() => { setEditingTask(undefined); setShowForm(true) }} className="min-h-[48px]">
            + Add Task
          </Button>
        </div>
      </div>

      {/* Member progress */}
      <MemberProgress members={members} tasks={tasks} completions={completions} />

      {/* Member filter chips */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setFilterMemberId(null)}
          className={`rounded-full px-4 py-2 text-sm font-medium transition-colors min-h-[40px] ${
            !filterMemberId
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:bg-muted/80'
          }`}
        >
          All
        </button>
        {members.map((m) => (
          <button
            key={m.id}
            onClick={() => setFilterMemberId(filterMemberId === m.id ? null : m.id)}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors min-h-[40px] ${
              filterMemberId === m.id
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:bg-muted/80'
            }`}
          >
            <span
              className="size-2.5 rounded-full shrink-0"
              style={{ backgroundColor: m.color }}
            />
            {m.name}
          </button>
        ))}
      </div>

      {/* Task categories */}
      {Object.keys(tasksByCategory).length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <CheckSquare className="size-12 mx-auto mb-3 opacity-40" />
          <p className="text-lg font-medium">No tasks yet</p>
          <p className="text-sm mt-1 mb-4">Add some tasks for your family.</p>
          <Button onClick={() => { setEditingTask(undefined); setShowForm(true) }}>
            + Add Your First Task
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {Object.entries(tasksByCategory).map(([cat, catTasks]) => {
            const isCollapsed = collapsedCategories.has(cat)
            const completedInCat = catTasks.filter((t) => isTaskCompletedByAnyone(t.id)).length

            return (
              <div key={cat} className="rounded-xl border bg-card overflow-hidden">
                {/* Category header */}
                <button
                  onClick={() => toggleCategory(cat)}
                  className="flex items-center justify-between w-full px-4 py-3 text-left hover:bg-muted/50 transition-colors min-h-[48px]"
                >
                  <div className="flex items-center gap-2">
                    <span>{CATEGORY_ICONS[cat] || '📋'}</span>
                    <span className="font-semibold">
                      {CATEGORY_LABELS[cat] || cat}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {completedInCat}/{catTasks.length}
                    </span>
                  </div>
                  <svg
                    className={`size-5 text-muted-foreground transition-transform ${
                      isCollapsed ? '' : 'rotate-180'
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {/* Task items */}
                {!isCollapsed && (
                  <div className="divide-y">
                    {catTasks.map((task) => {
                      const completion = getCompletionForTask(task.id)
                      const isCompleted = !!completion

                      return (
                        <div
                          key={task.id}
                          className="relative flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors min-h-[56px]"
                        >
                          {/* Large checkbox */}
                          <button
                            onClick={() => handleToggleComplete(task)}
                            disabled={isPending}
                            className={`flex items-center justify-center shrink-0 size-12 rounded-xl border-2 transition-all ${
                              isCompleted
                                ? 'bg-green-500 border-green-500 text-white'
                                : 'border-muted-foreground/30 hover:border-primary'
                            }`}
                          >
                            {isCompleted && (
                              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            )}
                          </button>

                          {/* Task info */}
                          <div className="flex-1 min-w-0">
                            <div className={`font-medium ${isCompleted ? 'line-through text-muted-foreground' : ''}`}>
                              {task.title}
                            </div>
                            {(() => {
                              // Show multi-member dots from task_members, falling back to assigned_member
                              const assignedMembers = (task.task_members ?? [])
                                .map((tm) => tm.member)
                                .filter((m): m is { id: string; name: string; color: string } => m !== null)
                              if (assignedMembers.length > 0) {
                                return (
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <div className="flex -space-x-1">
                                      {assignedMembers.map((m) => (
                                        <span
                                          key={m.id}
                                          className="size-2.5 rounded-full shrink-0 ring-1 ring-background"
                                          style={{ backgroundColor: m.color }}
                                          title={m.name}
                                        />
                                      ))}
                                    </div>
                                    <span className="text-xs text-muted-foreground">
                                      {assignedMembers.map((m) => m.name).join(', ')}
                                    </span>
                                  </div>
                                )
                              }
                              if (task.assigned_member) {
                                return (
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span
                                      className="size-2 rounded-full shrink-0"
                                      style={{ backgroundColor: task.assigned_member.color }}
                                    />
                                    <span className="text-xs text-muted-foreground">
                                      {task.assigned_member.name}
                                    </span>
                                  </div>
                                )
                              }
                              return null
                            })()}
                          </div>

                          {/* Star value */}
                          <div className="flex items-center gap-1 text-sm text-yellow-500 font-medium shrink-0">
                            <span>{task.star_value}</span>
                            <span>⭐</span>
                          </div>

                          {/* Edit/Delete buttons for admin */}
                          {currentMember.role === 'admin' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => { setEditingTask(task); setShowForm(true) }}
                                className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                                title="Edit task"
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                                </svg>
                              </button>
                              <button
                                onClick={() => handleDeleteTask(task.id)}
                                className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                                title="Delete task"
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                </svg>
                              </button>
                            </div>
                          )}

                          {/* Completion animation */}
                          {animatingTaskId === task.id && (
                            <CompletionAnimation
                              starValue={animatingStarValue}
                              onComplete={() => setAnimatingTaskId(null)}
                            />
                          )}

                          {/* Star float-up animation */}
                          {starAnimTaskId === task.id && (
                            <StarAnimation
                              starValue={task.star_value}
                              onComplete={() => setStarAnimTaskId(null)}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Task form dialog */}
      <TaskFormDialog
        open={showForm}
        onOpenChange={setShowForm}
        task={editingTask}
        onSaved={refreshData}
      />
    </div>
  )
}
