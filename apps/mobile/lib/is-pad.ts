import { Platform } from 'react-native'

/** Whether this is an iPad (the default shared display). Without React, for the start in the background. */
export const isPadDevice = (): boolean => Platform.OS === 'ios' && Platform.isPad === true
