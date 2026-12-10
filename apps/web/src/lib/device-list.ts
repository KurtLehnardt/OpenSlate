import type { DeviceLink } from '@/types/database'

/**
 * The device_links columns the Linked Devices UI renders.
 *
 * device_links also holds `device_token` (the bearer credential a paired wall
 * display authenticates with) and `pairing_code`. Both used to reach the
 * browser: the devices page and `getDevices` selected `*` and handed the rows
 * to a client component, so any household member could read every display's
 * token from the RSC payload. Select this list instead, never `*`.
 */
export const DEVICE_LIST_COLUMNS =
  'id, household_id, device_name, device_type, linked_at, last_seen_at, is_active, created_at'

export type DeviceListItem = Pick<
  DeviceLink,
  | 'id'
  | 'household_id'
  | 'device_name'
  | 'device_type'
  | 'linked_at'
  | 'last_seen_at'
  | 'is_active'
  | 'created_at'
>
