import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'llvm.org',
  name: 'llvm',
  revisions: { '23.1.5': 2 },
  description: 'The LLVM Project is a collection of modular and reusable compiler and toolchain technologies.',
  homepage: 'https://llvm.org',
  github: 'https://github.com/llvm/llvm-project',
  programs: ['lld', 'lldb', 'clang', 'clang++', 'cc', 'c++', 'cpp', 'nm', 'objcopy', 'ranlib', 'readelf', 'strings', 'strip', 'llvm-profdata', 'llvm-cov'],
  versionSource: {
    type: 'github-releases',
    repo: 'llvm/llvm-project',
    tagPattern: /^llvmorg-(.+)$/,
  },
  distributable: {
    url: 'https://github.com/llvm/llvm-project/releases/download/llvmorg-{{version}}/llvm-project-{{version}}.src.tar.xz',
    stripComponents: 1,
  },
  dependencies: {
    'zlib.net': '1',
    'facebook.com/zstd': '*',
    'invisible-island.net/ncurses': '^6.6.0.1',
    'gnome.org/libxml2': '~2.13',
    'python.org': '>=3<3.12',
  },
  buildDependencies: {
    'cmake.org': '>=3<3.29',
    'ninja-build.org': '1',
    'crates.io/semverator': '*',
    // LLDB looks for Python only after it finds SWIG 4; without it
    // LLDB_ENABLE_PYTHON=ON fails configure. Linux runners happened to ship a
    // system swig, macOS runners do not.
    'swig.org': '^4',
  },

  build: {
    'working-directory': 'build',
    script: [
      'RUNTIMES="-DLLVM_ENABLE_RUNTIMES=\'compiler-rt\'"',
      'if test {{hw.platform}} = "linux"; then',
      '  ARGS="$ARGS $RUNTIMES"',
      'elif semverator satisfies \'>=14\' {{version}}; then',
      '  ARGS="$ARGS $RUNTIMES"',
      'elif test {{hw.arch}} = "x86-64" && semverator satisfies \'>=14\' {{version}}; then',
      '  ARGS="$ARGS $RUNTIMES"',
      'fi',
      '',
      // Upstream clang finds the macOS SDK only through -isysroot, SDKROOT or a
      // built-in default, so without one `clang++ hello.cpp` cannot find
      // <cstdio>. The unversioned Command Line Tools SDK is the lowest-priority
      // default; -isysroot and SDKROOT still win.
      'if test {{hw.platform}} = "darwin"; then',
      '  MACOS_SDK=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk',
      '  test -d "$MACOS_SDK/usr/include/c++/v1" || { echo "llvm.org needs the Command Line Tools SDK at $MACOS_SDK" >&2; exit 1; }',
      '  ARGS="$ARGS -DDEFAULT_SYSROOT=$MACOS_SDK"',
      'fi',
      '',
      'cmake ../llvm -G Ninja $ARGS',
      'ninja',
      'ninja install',
      'cd "${{prefix}}/bin"',
      'ln -sf clang cc',
      'ln -sf clang++ c++',
      'ln -sf clang-cpp cpp',
      'for x in nm objcopy ranlib readelf strings strip; do',
      '  ln -sf llvm-$x $x',
      'done',
      '',
      'cd "${{prefix}}/lib"',
      'TARGET="$(find . -maxdepth 1 -type d -name \\*-unknown-linux-gnu)"',
      'if test -n "$TARGET"; then',
      '  mv "$TARGET"/* .',
      '  rmdir "$TARGET"',
      '  ln -s . "$TARGET"',
      'fi',
      '',
    ],
    env: {
      'ARGS': ['-DCMAKE_INSTALL_PREFIX={{prefix}}', '-DCMAKE_BUILD_TYPE=Release', '-DLLVM_ENABLE_PROJECTS=\'lld;lldb;clang;clang-tools-extra\'', '-DLLVM_INCLUDE_DOCS=OFF', '-DLLVM_INCLUDE_TESTS=OFF', '-DLLVM_ENABLE_RTTI=ON', '-DLLVM_BUILD_LLVM_DYLIB=ON', '-DLibXml2_ROOT={{deps.gnome.org/libxml2.prefix}}', '-DPython3_ROOT_DIR={{deps.python.org.prefix}}', '-DLLVM_ENABLE_LIBXML2=ON', '-DLLDB_ENABLE_PYTHON=ON', '-DLLDB_ENABLE_DYNAMIC_SCRIPTINTERPRETERS=OFF'],
      darwin: {
        MACOSX_DEPLOYMENT_TARGET: '14.0',
      },
    },
  },
  test: {
    required: true,
    script: [
      '"{{prefix}}/bin/clang" --version',
      '"{{prefix}}/bin/clang++" --version',
      '"{{prefix}}/bin/lldb" --version',
      'env -u LD_LIBRARY_PATH -u DYLD_LIBRARY_PATH -u DYLD_FALLBACK_LIBRARY_PATH -u PYTHONHOME -u PYTHONPATH "{{prefix}}/bin/lldb" --no-lldbinit --batch -o \'script print("PANTRY_LLDB_PYTHON_OK")\' > debugger-python.log',
      'cat debugger-python.log',
      'grep -Fx PANTRY_LLDB_PYTHON_OK debugger-python.log',
      `cat > compiler-consumer.cpp <<'PANTRY_CPP'
#include <cstdio>
#include <vector>
int main() {
  std::vector<int> values(3, 14);
  if (values[0] + values[1] + values[2] != 42) return 1;
  std::puts("PANTRY_LLVM_COMPILER_OK");
}
PANTRY_CPP`,
      '"{{prefix}}/bin/clang++" compiler-consumer.cpp -o compiler-consumer',
      'test "$(env -u LD_LIBRARY_PATH -u DYLD_LIBRARY_PATH -u DYLD_FALLBACK_LIBRARY_PATH ./compiler-consumer)" = PANTRY_LLVM_COMPILER_OK',
      // Darwin builds before LLVM 14 do not include compiler-rt in this recipe.
      'if test {{version.major}} -ge 14; then',
      '  "{{prefix}}/bin/clang++" -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=all compiler-consumer.cpp -o sanitized-consumer',
      '  test "$(env -u LD_LIBRARY_PATH -u DYLD_LIBRARY_PATH -u DYLD_FALLBACK_LIBRARY_PATH ./sanitized-consumer)" = PANTRY_LLVM_COMPILER_OK',
      `  cat > sanitizer-detection.c <<'PANTRY_C'
#include <stdlib.h>
int main(void) {
  volatile int *value = (int *)malloc(sizeof(int));
  if (!value) return 2;
  *value = 42;
  free((void *)value);
  return *value;
}
PANTRY_C`,
      '  "{{prefix}}/bin/clang" -O1 -g -fsanitize=address -fno-sanitize-recover=all sanitizer-detection.c -o sanitizer-detection',
      '  if env -u LD_LIBRARY_PATH -u DYLD_LIBRARY_PATH -u DYLD_FALLBACK_LIBRARY_PATH ./sanitizer-detection >sanitizer-detection.log 2>&1; then',
      '    cat sanitizer-detection.log',
      '    echo "LLVM AddressSanitizer did not reject a heap use after free" >&2',
      '    exit 1',
      '  fi',
      '  cat sanitizer-detection.log',
      '  grep -F "AddressSanitizer: heap-use-after-free" sanitizer-detection.log',
      'fi',
    ],
  },
}
