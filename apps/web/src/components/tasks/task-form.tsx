'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useHousehold } from '@/lib/hooks/use-household'
import { createTask, updateTask } from '@/app/(dashboard)/tasks/actions'
import type { Task } from '@/types/database'

interface TaskWithMembers extends Task {
  task_members?: { member_id: string }[]
}

const CATEGORIES = [
  { value: 'morning_routine', label: 'Morning Routine' },
  { value: 'after_school', label: 'After School' },
  { value: 'evening_routine', label: 'Evening Routine' },
  { value: 'chores', label: 'Chores' },
  { value: 'custom', label: 'Custom' },
]

const RECURRENCE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekly', label: 'Weekly' },
]

export function TaskFormDialog({
  open,
  onOpenChange,
  task,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  task?: Task
  onSaved: () => void
}) {
  const { household, members } = useHousehold()
  const isEditing = !!task

  // Derive initial selected member IDs from task_members junction or fallback to assigned_member_id
  const taskWithMembers = task as TaskWithMembers | undefined
  const initialMemberIds = taskWithMembers?.task_members?.length
    ? taskWithMembers.task_members.map((tm) => tm.member_id)
    : task?.assigned_member_id
      ? [task.assigned_member_id]
      : []

  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [category, setCategory] = useState(task?.category ?? 'chores')
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(initialMemberIds)
  const [recurrence, setRecurrence] = useState(task?.recurrence ?? 'none')
  const [starValue, setStarValue] = useState(task?.star_value ?? 1)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const form = e.currentTarget
    const formData = new FormData()

    formData.set('householdId', household.id)
    formData.set('title', (form.elements.namedItem('title') as HTMLInputElement).value)
    formData.set(
      'description',
      (form.elements.namedItem('description') as HTMLTextAreaElement).value
    )
    formData.set('category', category)
    formData.set('assigned_member_id', selectedMemberIds.length > 0 ? selectedMemberIds[0] : '')
    formData.set('assigned_member_ids', JSON.stringify(selectedMemberIds))
    formData.set('recurrence', recurrence)
    formData.set('star_value', String(starValue))

    if (isEditing) {
      formData.set('taskId', task.id)
    }

    const action = isEditing ? updateTask : createTask
    const result = await action(formData)

    if (result?.error) {
      setError(result.error)
      setLoading(false)
    } else {
      setLoading(false)
      onOpenChange(false)
      onSaved()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Task' : 'New Task'}</DialogTitle>
          <DialogDescription>
            {isEditing ? 'Update task details' : 'Add a new task for your household'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Title */}
          <div className="space-y-2">
            <Label htmlFor="task-title">Title</Label>
            <Input
              id="task-title"
              name="title"
              type="text"
              placeholder="Task title"
              defaultValue={task?.title}
              required
              className="h-12"
            />
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="task-description">Description</Label>
            <textarea
              id="task-description"
              name="description"
              placeholder="Optional description"
              defaultValue={task?.description ?? ''}
              className="flex min-h-[80px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>

          {/* Category */}
          <div className="space-y-2">
            <Label>Category</Label>
            <Select value={category} onValueChange={(v) => setCategory(v ?? 'chores')}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Assigned Members (multi-select) */}
          <div className="space-y-2">
            <Label>Assigned to</Label>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => {
                const isSelected = selectedMemberIds.includes(m.id)
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMemberIds((prev) =>
                        isSelected
                          ? prev.filter((id) => id !== m.id)
                          : [...prev, m.id]
                      )
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all border ${
                      isSelected
                        ? 'text-white border-transparent shadow-sm'
                        : 'bg-background text-foreground border-border hover:bg-muted'
                    }`}
                    style={isSelected ? { backgroundColor: m.color } : undefined}
                  >
                    <span
                      className={`inline-block size-3 rounded-full shrink-0 ${isSelected ? 'bg-white/30' : ''}`}
                      style={!isSelected ? { backgroundColor: m.color } : undefined}
                    />
                    {m.name}
                  </button>
                )
              })}
            </div>
            {selectedMemberIds.length === 0 && (
              <p className="text-xs text-muted-foreground">No one selected = assigned to everyone</p>
            )}
          </div>

          {/* Recurrence */}
          <div className="space-y-2">
            <Label>Recurrence</Label>
            <Select value={recurrence} onValueChange={(v) => setRecurrence(v ?? 'none')}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="No recurrence" />
              </SelectTrigger>
              <SelectContent>
                {RECURRENCE_OPTIONS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Star Value */}
          <div className="space-y-2">
            <Label htmlFor="star-value">Star value</Label>
            <Input
              id="star-value"
              name="star_value"
              type="number"
              min="1"
              max="10"
              value={starValue}
              onChange={(e) => setStarValue(parseInt(e.target.value) || 1)}
              className="h-12"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" className="min-h-[48px]" disabled={loading}>
              {loading
                ? isEditing
                  ? 'Saving...'
                  : 'Creating...'
                : isEditing
                  ? 'Save Changes'
                  : 'Create Task'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
