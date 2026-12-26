import { Capacitor } from '@capacitor/core'
import { Keyboard } from '@capacitor/keyboard'

/**
 * Keep the bar with "Done" above the iOS keyboard. The keyboard plugin, there
 * so the web view makes room for the keys (capacitor.config.js), hides it by
 * default, and the number pad of a year field has no other key to close it.
 */
export function keepKeyboardBar() {
  if (Capacitor.getPlatform() !== 'ios' || !Capacitor.isPluginAvailable('Keyboard')) return
  Keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => {})
}
