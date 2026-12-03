import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'spotify.com',
  name: 'Spotify',
  description: 'A digital music streaming service.',
  homepage: 'https://spotify.com',
  programs: ['spotify'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: { type: 'desktop-bundle', url: 'https://download.scdn.co/SpotifyARM64.dmg', bundle: 'Spotify.app', format: 'dmg' },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then DMG="SpotifyARM64.dmg"; else DMG="Spotify.dmg"; fi',
      'curl -fSL "https://download.scdn.co/${DMG}" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Spotify.app" {{prefix}}/Spotify.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Spotify.app/Contents/MacOS/Spotify" {{prefix}}/bin/spotify',
    ],
  },
}
