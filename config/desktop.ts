import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

/**
 * Pantry native desktop application (Craft + STX).
 *
 * - `macos`: Pure native Craft AppKit host (`resources/native/desktop/Main.stx` + `Settings.stx`)
 *   with a local loopback agent (`app/Desktop/NativeAgent.ts`) that installs and updates
 *   desktop apps (including the HQ Suite) directly from the Pantry registry, manages CLI
 *   packages, and auto-discovers local Stacks/Pantry projects.
 */
const config: DesktopConfig = {
  macos: {
    appName: 'Pantry',
    bundleId: 'dev.pantry.app',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    version: envVars.MACOS_APP_VERSION || '1.0.0',
    buildNumber: envVars.APPLE_BUILD_NUMBER || '1',
    minimumSystemVersion: '13.0',
    category: 'public.app-category.developer-tools',
    url: envVars.PANTRY_REGISTRY_URL || 'https://pantry.dev',
    nativeScreens: ['Main', 'Settings'],
    nativeScreensDir: 'resources/native/desktop',
    initialScreen: 'Main',
    ...(envVars.DESKTOP_DISTRIBUTION === 'app-store' || envVars.MACOS_NATIVE_AGENT === '0'
      ? {}
      : {
          agent: {
            entry: 'app/Desktop/NativeAgent.ts',
            appRoutes: false,
            port: 47907,
          },
        }),
    urlSchemes: ['pantry'],
    window: { width: 1240, height: 800, minWidth: 940, minHeight: 600, titlebarStyle: 'transparent', trafficLights: [16, 16] },
    icon: 'resources/desktop/icon.png',
    sandbox: false,
    privacy: {
      tracking: false,
      collectedDataTypes: [],
      accessedApiTypes: [
        {
          type: 'NSPrivacyAccessedAPICategoryUserDefaults',
          reasons: ['CA92.1'],
        },
      ],
    },
  },
}

export default config
