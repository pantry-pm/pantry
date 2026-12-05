import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'stacksjs.com/buddy',
  name: 'stacks-buddy',
  description: 'The Stacks framework CLI for project setup, development, database migrations, and deployment',
  homepage: 'https://stacksjs.com',
  github: 'https://github.com/stacksjs/stacks',
  programs: ['buddy'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'linux/aarch64', 'linux/x86-64'],
  versionSource: {
    type: 'github-releases',
    repo: 'stacksjs/stacks',
    tagPattern: /^v(\d+\.\d+\.\d+)$/,
    stable: true,
  },
  distributable: null,
  buildDependencies: {
    'curl.se': '*',
    'stedolan.github.io/jq': '*',
    'gnu.org/coreutils': '*',
    'info-zip.org/unzip': '*',
  },
  build: {
    script: [
      'case {{hw.platform}}+{{hw.arch}} in',
      '  darwin+aarch64) ASSET="buddy-darwin-arm64" ;;',
      '  darwin+x86-64) ASSET="buddy-darwin-x64" ;;',
      '  linux+aarch64) ASSET="buddy-linux-arm64" ;;',
      '  linux+x86-64) ASSET="buddy-linux-x64" ;;',
      '  *) echo "Unsupported Stacks Buddy platform: {{hw.platform}}+{{hw.arch}}" >&2; exit 42 ;;',
      'esac',
      'TAG="v{{version}}"',
      'RELEASE="https://github.com/stacksjs/stacks/releases/download/${TAG}"',
      'curl -fSL --connect-timeout 30 --max-time 300 "$RELEASE/release-manifest.json" -o release-manifest.json',
      'curl -fSL --connect-timeout 30 --max-time 600 "$RELEASE/$ASSET.zip" -o "$ASSET.zip"',
      'jq -er --arg asset "$ASSET.zip" --arg tag "$TAG" \'. | select(.repository == "stacksjs/stacks" and .tag == $tag) | [.assets[] | select(.name == $asset and (.sha256 | test("^[a-f0-9]{64}$")))] | select(length == 1) | .[0] | "\\(.sha256)  \\(.name)"\' release-manifest.json > artifact.sha256',
      'sha256sum --check artifact.sha256',
      'unzip -qj "$ASSET.zip" "$ASSET"',
      'install -Dm755 "$ASSET" "{{prefix}}/bin/buddy"',
    ],
    skip: ['fix-patchelf', 'fix-machos'],
  },
  test: {
    required: true,
    script: [
      'case "$(buddy --version)" in',
      '  "buddy/{{version}} stacks/{{version}} "*) ;;',
      '  *) echo "Unexpected Stacks Buddy version" >&2; exit 1 ;;',
      'esac',
    ],
  },
}
