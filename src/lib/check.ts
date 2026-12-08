import { isTauri } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'

export function isMobileDevice() {
  if (isTauri()) {
    const name = platform()
    return name === 'android' || name === 'ios'
  }
  return typeof navigator !== 'undefined' && /android|iphone|ipad|ipod/i.test(navigator.userAgent)
}

export function checkIsTauri() {
  return isTauri()
}
