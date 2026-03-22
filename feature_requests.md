# Feature Requests

## Drag-and-Drop Calendar Events

### Summary
Allow users to drag and drop events on the calendar to change their time or day.

### Desktop Behavior
- **Week view**: Drag an event bar vertically to change time, horizontally to change day
- **Month view**: Drag an event dot/pill from one day cell to another
- **Day view**: Drag vertically to change time
- Visual feedback: ghost/shadow of the event follows the cursor during drag
- On drop: call `updateEvent` server action with new start_time/end_time
- Snap to 5-minute increments (matching the event form time picker)
- Show a brief toast: "Event moved to [new time/day]"
- Undo support: toast includes "Undo" button for 5 seconds

### Mobile / Touchscreen Behavior
- **Long press** (500ms) to initiate drag — distinguishes from scroll gestures
- Haptic feedback on drag start (if supported via `navigator.vibrate`)
- During drag: page scrolls if finger moves near top/bottom edges
- Drop zones highlight as the finger moves over them
- Cancel by dragging off the calendar area
- Alternative: tap event → edit dialog → change time/date (existing flow, no drag needed)

### Technical Approach
- Use HTML5 Drag and Drop API for desktop
- Use touch events (`touchstart`, `touchmove`, `touchend`) for mobile with a custom drag handler
- Consider libraries: `@dnd-kit/core` (lightweight, touch-friendly) or `react-beautiful-dnd` (more opinionated)
- Optimistic UI update: move the event visually immediately, reconcile with server response
- Recurrence handling: if dragging a recurring event, prompt "Move this occurrence or all?"

### Edge Cases
- Dragging across week boundaries (week view navigation)
- Dragging all-day events to timed slots (and vice versa)
- Multi-member events: should dragging update for all members?
- Parental lock: drag should be blocked when lock is active
- Synced events (Google Calendar): show "Cannot move synced events" tooltip

### Priority
Low — the existing tap-to-edit flow works. Drag-and-drop is a UX enhancement for power users.

### Dependencies
None — can be built independently of other features.
