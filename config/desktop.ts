import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

/**
 * Pantry native desktop application (Craft + STX).
 *
 * Stacks infers bundleId ("dev.pantry.app"), version, buildNumber,
 * minimumSystemVersion ("13.0"), nativeScreens (Main, Settings),
 * nativeScreensDir ("resources/native/desktop"), initialScreen ("Main"),
 * icon ("resources/desktop/icon.png"), and the default Apple privacy manifest.
 */
const config: DesktopConfig = {
  macos: {
    appName: 'Pantry',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    category: 'public.app-category.developer-tools',
    url: envVars.PANTRY_REGISTRY_URL || 'https://pantry.dev',
    urlSchemes: ['pantry'],
    ...(envVars.DESKTOP_DISTRIBUTION === 'app-store' || envVars.MACOS_NATIVE_AGENT === '0'
      ? {}
      : {
          agent: {
            entry: 'app/Desktop/NativeAgent.ts',
            appRoutes: false,
            port: 47907,
          },
        }),
    window: { width: 1240, height: 800, minWidth: 940, minHeight: 600, titlebarStyle: 'transparent', trafficLights: [16, 16] },
    sandbox: false,
  },
}

export default config
