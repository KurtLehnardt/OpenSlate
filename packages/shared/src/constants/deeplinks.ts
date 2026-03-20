export const DEEP_LINK_SCHEME = 'skylite'

export const DEEP_LINKS = {
  authCallback: `${DEEP_LINK_SCHEME}://auth/callback`,
  event: (id: string) => `${DEEP_LINK_SCHEME}://event/${id}`,
  eventNew: (date?: string) => `${DEEP_LINK_SCHEME}://event/new${date ? `?date=${date}` : ''}`,
  task: (id: string) => `${DEEP_LINK_SCHEME}://task/${id}`,
  list: (id: string) => `${DEEP_LINK_SCHEME}://list/${id}`,
  meal: (date: string) => `${DEEP_LINK_SCHEME}://meal/${date}`,
  recipe: (id: string) => `${DEEP_LINK_SCHEME}://recipe/${id}`,
  invite: (token: string) => `${DEEP_LINK_SCHEME}://invite/${token}`,
  devicePair: (code: string) => `${DEEP_LINK_SCHEME}://device/pair?code=${code}`,
  settings: `${DEEP_LINK_SCHEME}://settings`,
  rewards: `${DEEP_LINK_SCHEME}://rewards`,
} as const
