import type { Recipe } from '../../../../scripts/recipe-types'

// Desktop app — installs natively from pantry's registry into /Applications
// (see zig/src/install/native_apps.zig).
//
export const recipe: Recipe = {
  domain: 'logitech.com/options-plus',
  name: 'Logi Options+',
  description: 'Logitech device customization and settings application.',
  homepage: 'https://www.logitech.com/software/logi-options-plus.html',
  programs: [],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  versionSource: { type: 'desktop-bundle', url: 'https://download01.logi.com/web/ftp/pub/techsupport/optionsplus/logioptionsplus_installer.zip', bundle: 'logioptionsplus_installer.app', format: 'zip', versionKey: 'CFBundleVersion' },

  build: {
    script: [
      'curl -fSL -L -H "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" "https://download01.logi.com/web/ftp/pub/techsupport/optionsplus/logioptionsplus_installer.zip" -o "$PWD/logi.zip"',
      'rm -rf "$PWD/logi-x" && mkdir -p "$PWD/logi-x" && unzip -qo "$PWD/logi.zip" -d "$PWD/logi-x"',
      'mkdir -p {{prefix}}',
      'src_app="$(find "$PWD/logi-x" -maxdepth 2 -name "logioptionsplus_installer.app" -not -path "*/__MACOSX/*" -print -quit)" && cp -R "$src_app" {{prefix}}/logioptionsplus_installer.app',
    ],
  },
}
