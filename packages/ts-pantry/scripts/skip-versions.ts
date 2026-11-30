// Versions the publisher deliberately never builds, and the lookup both it and
// catalog recovery use: a request is never owed a release excluded here.
import { versionSatisfies } from './build-package'

// Versions with fundamental toolchain incompatibilities that can't be resolved with overrides.
// These are skipped during multi-version builds because they fail deterministically.
// Key: package domain, Value: array of version specs to skip
//   - Exact version: '14.0.1' — skips that specific version
//   - '*' — skips ALL versions (package can't be built with current S3 deps)
export const SKIP_VERSIONS: Record<string, string[]> = {
  // Unsupported innovation families do not use the bundled-Boost 8.0
  // source archive. 8.4 LTS and calendar releases use native distributions.
  'mysql.com': ['>=8.1.0 <8.4.0', '>=8.5.0 <26.0.0'],
  // clap_mangen 0.2.31 uses private get_display_order() from clap_builder 4.6.0
  'crates.io/topgrade': ['14.0.1'],
  // nix crate restructured API — Pid, SigSet, Signal, sigaction moved/feature-gated
  'just.systems': ['<1.43.0'],
  // Old time crate v0.3.30 incompatible with newer rustc (type annotations needed)
  'gleam.run': ['<1.0.0'],
  // gnu.org/diffutils 3.2.0: gets() removed from glibc 2.32+ — FIXED via override
  // (prependScript patches c-stack.c SIGSTKSZ and stdio.h gets() warning)
  // fermyon.com/spin removed — switched to official per-platform release archives
  // dhall 1.42.3 on Hackage but no pre-built binary on GitHub (latest release is 1.42.2)
  'dhall-lang.org': ['>=1.42.3'],
  // Go 1.26 breaks vendored tokeninternal + linker/timeout issues.
  // Only Go 1.26 is available in S3. All versions below 0.13 fail.
  'cuelang.org': ['<0.13.0'],
  // gvisor build constraints exclude all Go files under Go 1.26 (gohacks package).
  // Old flyctl versions use old gvisor which is incompatible with Go 1.26.
  'fly.io': ['<0.3.0'],
  'github.com/containers/gvisor-tap-vsock': ['<0.7.0'],
  // frizbee crate restructured (E0405/E0425/E0432) + edition2024 issues — newer skim versions work
  'crates.io/skim': ['<3.0.0'],
  // Cython 0.29.x uses _PyLong_AsByteArray(5 args) — Python 3.14 needs 6 args.
  // Only Python 3.14 available on linux. Newer Cython 3.x already in S3.
  'cython.org/libcython': ['<3.0.0'],
  // Python 3.14 removed distutils; mkdocs 1.5.3 depends on babel→distutils.
  // mkdocs 1.6+ already in S3 and works fine.
  'mkdocs.org': ['1.5.3'],
  // Old ko.build 0.16.0 fails with Go 1.26. Newer versions already in S3.
  'ko.build': ['0.16.0'],
  // lxml 4.x C extension incompatible with Python 3.14 API changes; 5.4.0+ works
  'lxml.de': ['<5.0.0'],
  // markitdown alpha tags (v0.0.1a3 etc) get transformed to 4-part versions (0.0.1.3)
  // but no matching tag exists on GitHub for download. Stable v0.1.x versions work fine.
  'microsoft.com/markitdown': ['<0.1.0'],
  // mac-notification-sys crate fails with Xcode 26.3 ("could not build module 'Darwin'"); 2.0.1+ works
  'moonrepo.dev/moon': ['<2.0.0'],
  // setuptools_scm generates post-release version from git state — FIXED via override
  // (SETUPTOOLS_SCM_PRETEND_VERSION forces correct version for 7.0.x tarball builds)
  // Old time crate v0.3.x incompatible with Rust 1.93+ (type inference error)
  'rust-lang.org/rustup': ['<1.28.0'],
  // Go 1.26 broke net.errNoSuchInterface in 1.9.x; 1.8.x and 1.10.x+ work
  'sing-box.app': ['1.9.0', '1.9.1', '1.9.2', '1.9.3', '1.9.4', '1.9.5', '1.9.6', '1.9.7'],
  // SDL_image version resolver picks SDL3 tags (3.x) but distributableUrl is for SDL2.
  // SDL3 tags use different filenames (SDL3_image vs SDL2_image). Keep only SDL2 versions.
  'libsdl.org/SDL_image': ['>=3.0.0'],
  // Xcode 26.3 SDK declares strchrnul, conflicting with pg_query_go's static version
  'sqlc.dev': ['<1.29.0'],
  // pygit2 C API mismatch with newer libgit2 (git_error_set renamed)
  'github.com/canonical/charmcraft': ['<5.0.0'],
  // Go x/tools v0.25.0 tokeninternal incompatible with Go 1.26 (constant expression error)
  'github.com/maxbrunsfeld/counterfeiter': ['<7.0.0'],
  'github.com/gotestyourself/gotestsum': ['<1.12.3'],
  // Rust linker failure on darwin with old versions (newer versions succeed)
  'crates.io/rucola-notes': ['<1.0.0'],
  // Swift is macOS-only; old versions fail on linux
  'github.com/realm/SwiftLint': ['0.59.1'],
  // utfcpp 3.x: old cmake issues. 4.9.0: tag doesn't exist. Only 4.0.9 works.
  'github.com/nemtrif/utfcpp': ['<4.0.0', '4.9.0'],
  // duti configure broken on darwin24+ — FIXED via override
  // (env CFLAGS/LDFLAGS override + configure patching for arm64)
  // Gradle sourceCompatibility error in old version; 1.5.4/1.5.5 build fine
  'github.com/skylot/jadx': ['1.4.7'],
  // gnupg pinentry 1.2.1 requires old libassuan API; 1.3.0+ builds fine
  'gnupg.org/pinentry': ['1.2.1'],
  // Old samtools fail on linux (hts_version symbol mismatch); 1.23.0 works on both
  'htslib.org/samtools': ['<1.23.0'],
  // github.com/xiph/rav1e removed — official 0.8.x release binaries avoid Rust source build failure
  // Old time crate v0.3.x incompatible with Rust 1.93+ (type inference error);
  // lychee 0.15.1 (latest) builds fine
  'lychee.cli.rs': ['<0.15.1'],
  // pip requirements.txt missing trailing newline causes merged line; 3.8.1+ builds fine
  'localstack.cloud/cli': ['2.3.2'],
  // littlecms.com 2.12.0 — REMOVED: already built on linux (in S3), darwin failure is harmless
  // Requires python.org >=3<3.12 but only 3.14 available in S3.
  // Versions 1.15.0, 1.17.1, 1.18.2, 1.19.1 already in S3.
  'mypy-lang.org': ['1.16.0', '1.16.1'],
  // libiconv linking failure on darwin (libgit2-sys/onig-sys); built on linux.
  // Latest versions of each package work on both platforms.
  'crates.io/git-delta': ['<0.18.2'],
  'crates.io/bat': ['<0.26.0'],
  'crates.io/broot': ['<1.56.0'],
  'github.com/peltoche/lsd': ['<1.2.0'],
  // TryLockError API change in newer Rust; all versions fail
  // npm TAR_ENTRY_ERROR on both platforms; 1.18+ works
  'github.com/Everduin94/better-commits': ['<1.18.0'],
  // Linux linker flags (-z, -soname) on macOS; 1.15.1+ works on both
  'webmproject.org/libvpx': ['<1.15.1'],
  // Old cmake bootstrap failure on darwin; 4.0.6+ works on both
  'cmake.org': ['<4.0.0'],
  // glm.g-truc.net — MOVED to darwinOnlyDomains (fails linux, works darwin)
  // Old GMP configure error; 6.3.0 works on both
  'gnu.org/gmp': ['<6.3.0'],
  // Go module incompatibility; 1.1.0+ works
  'go.dev/govulncheck': ['<1.1.4'],
  // Old Go build failure; 2.11.2+ works
  'goreleaser.com': ['<2.0.0'],
  // Old wails Go build failure; 2.9.3+ works
  'wails.io': ['<2.9.0'],
  // Old flywaydb Java failure; 11.20.3+ works
  'flywaydb.org': ['<11.0.0'],
  // Old cedar-agent Rust build failure; 0.2.0+ works
  'permit.io/cedar-agent': ['<0.2.0'],
  // Old himalaya Rust build failure; 1.2.0 works
  'pimalaya.org/himalaya': ['<1.3.0'],
  // Very old brewkit versions; 1.16.0+ works
  'pkgx.sh/brewkit': ['<1.0.0'],
  // Old geni versions fail or 404; 1.1.9+ works
  'priver.dev/geni': ['<1.0.0', '2023.12.27'],
  'github.com/yashs662/rust_kanban': ['0.9.7'],
  // Tarball 404 for croc 10.4.0
  'schollz.com/croc': ['10.4.0'],
  // Old capnproto C++ build fails on linux; 1.3.0 works on both
  'capnproto.org': ['<1.3.0'],
  // protobuf-c: .label accessor removed in protobuf 34.0; skip all versions
  'github.com/protobuf-c/protobuf-c': ['<1.5.3'],
  // Old vanna.ai Python build failure; 2.0.2 works on both
  'vanna.ai': ['<2.0.0'],
  // zlib 1.3.1: download 404 (tarball removed); only 2.x works
  'zlib.net': ['<1.3.2'],
  // Old Apache APR releases removed from mirrors (404)
  'apache.org/apr': ['<1.7.6'],
  // Old libsodium releases removed from download server (404)
  'libsodium.org': ['<1.0.19'],
  // nasm 3.x: phantom versions (no stable 3.x release exists)
  'nasm.us': ['<2.17', '3.0.0', '3.1.0'],
  // download 404s (tags removed or phantom versions)
  'github.com/sharkdp/hyperfine': ['<0.18.0'],
  // HDF5 2.x changed tag format — handled by shell-based URL in override now
  // But keep skip for versions that may have other issues
  'hdfgroup.org/HDF5': ['2.0.0', '2.1.0'],
  // Phantom version — GitHub has v3.1.4 and v3.2.0, no v3.1.5 tag (404)
  'github.com/TomWright/dasel': ['3.1.5'],
  // mitmproxy.org 11.1.x — REMOVED: bpf-linker issue is linux-only, darwin builds should work
  // Old Rust build failures; 0.12.2 also fails on darwin; 0.13.0+ works
  'prql-lang.org': ['<0.13.0'],
  // Old scryer-prolog fails on darwin; 0.10.0 works on both
  'scryer.pl': ['0.9.4'],
  // Old sentry-cli fails on darwin (Rust libiconv); 3.2.0+ works on both
  // 3.2.3: apple-catalog-parsing crate fails with Xcode 26.3 RC2 module build error
  'sentry.io': ['<3.2.0', '3.2.3'],
  // Old typst fails (Rust build); 0.12.0+ works on both
  'typst.app': ['<0.12.0'],
  // ICU 71.1 is the declared ABI for the JDK's HarfBuzz 8.5; publish it
  // natively where an upstream binary is absent. Other legacy releases stay gated.
  'unicode.org': ['<71.1.0', '>71.1.0 <74.0.0', '78.1.0', '78.2.0'],
  // Old xcb-proto fails (missing dep); 1.15.2+ works
  'x.org/protocol/xcb': ['<1.15.2'],
  // Old xrender fails; 0.9.12 (latest) works
  'x.org/xrender': ['<0.9.12'],
  // Old watchexec Rust build fails on darwin; 2.3.3+ works
  'watchexec.github.io': ['<2.3.0'],
  // Android cmdline-tools: older versions had corrupted S3 data/build failures;
  // latest official ZIP URL is fixed in the native recipe.
  'android.com/cmdline-tools': ['<14742923.0.0'],
  // Old spdlog cmake failures; 1.15.3+ works on both
  'github.com/gabime/spdlog': ['<1.15.0'],
  // All versions fail (not installable via current recipe)
  // inetutils 2.4.0/2.5.0 fail on linux; 2.6.0 works on darwin, 2.7.0+ works on both
  'gnu.org/inetutils': ['2.4.0', '2.5.0'],
  // bc 1.7.1 fails on linux; 1.8.0+ works on both
  'gnu.org/bc': ['<1.8.0'],
  // spotify_player Xcode 26.3 IOKit/CoreGraphics errors on darwin; 0.22.0+ works
  'crates.io/spotify_player': ['<0.22.0'],
  // mockgen 0.5.x fails (Go x/tools tokeninternal); 0.3.0, 0.4.0, and 0.6.0 work
  'go.uber.org/mock/mockgen': ['0.5.0', '0.5.1', '0.5.2'],
  // Old hurl.dev Rust build fails on darwin; 7.0.0+ works
  'hurl.dev': ['<7.0.0'],
  // convco Rust libiconv on darwin; 0.6.2+ works on both
  'convco.github.io': ['<0.6.2'],
  // gifsicle 1.95.0 fails on linux; 1.96.0 works
  'lcdf.org/gifsicle': ['1.95.0'],
  // Old whisper versions fail (Python/pip issues); only latest works
  'openai.com/whisper': ['<20250625.0.0'],
  // Old operator-sdk Go build failure; 1.39.2+ works
  'operatorframework.io/operator-sdk': ['<1.39.0'],
  // Old tailcall Rust build fails; only 1.6.14 (latest) works
  'tailcall.run': ['<1.6.0'],
  // Old version format (1.x) incompatible; date-based versions (24.x+) work
  'xtls.github.io': ['<24.0.0'],
  // git-crypt 0.7.0 fails on linux; 0.8.0 works
  'agwa.name/git-crypt': ['<0.8.0'],
  // fselect libiconv linker error on darwin; 0.10.0+ works on both
  'crates.io/fselect': ['<0.10.0'],
  // silicon 0.5.2 fails; 0.5.1 and 0.5.3 work
  'crates.io/silicon': ['0.5.2'],
  // Old cryptography.io Python/Rust build fails; 43.0.3+ works
  'cryptography.io': ['<43.0.0'],
  // xdg-user-dirs 0.18.0 fails on linux; 0.19.0 works
  'freedesktop.org/xdg-user-dirs': ['<0.19.0'],
  // oneTBB builds only on darwin; all versions fail on linux (cmake/threading)
  'github.com/oneapi-src/oneTBB': ['<2022.4.0'],
  // Old nushell Rust build fails on darwin; 0.108.0+ works
  'nushell.sh': ['<0.108.0'],
  // Old duckdb cmake fails on darwin; 1.1.3+ works on both (1.0.0 also fails)
  'duckdb.org': ['<1.1.0'],
  // Old pakku fails on darwin; 0.4.2+ works on both
  'github.com/mycreepy/pakku': ['<0.4.0'],
  // Old z3 cmake fails on darwin; 4.13.4+ works on both
  'github.com/Z3Prover/z3': ['<4.13.0'],
  // metis 5.2.1.1 fails (old cmake); 5.1.0.3+ and 5.2.1.2 work
  'glaros.dtc.umn.edu/metis': ['5.2.1.1'],
  // SPIRV-Tools cmake fails; 2025.2.0+ works
  'khronos.org/SPIRV-Tools': ['<2025.2.0'],
  // Old rtx-cli Rust build fails on darwin; 2025.12.13+ works on both
  'crates.io/rtx-cli': ['<2025.0.0'],
  // termusic Rust build fails (missing libprotoc); 0.13.0+ works
  // eas-cli npm/yarn build fails; 18.1.0+ works
  'expo.dev/eas-cli': ['<18.1.0'],
  // Old kubebuilder Go build fails; 4.10.1+ works
  'kubebuilder.io': ['<4.10.0'],
  // Old luarocks configure fails; 3.13.0 (latest) works
  'luarocks.org': ['<3.13.0'],
  // libxml2 cmake fails on darwin; 2.15.1+ works on both (2.15.0 also fails)
  'gnome.org/libxml2': ['<2.15.1'],
  // gettext is 0.x (latest 0.26); a stray ancient v1.0 mirror tag sorts highest
  // and builds a broken 1995 release — skip 1.x so the build uses real 0.x.
  // pkgx.sh 1.x fails; 2.5.0+ works on both
  'pkgx.sh': ['<2.0.0'],
  // Old pycairo fails on linux; 1.27.0+ works on both
  'cairographics.org/pycairo': ['<1.27.0'],
  // Old squawkhq Rust build fails on darwin; 2.40.1+ works on both
  'squawkhq.com': ['<2.0.0'],
  // Old wasmer Rust build fails on linux; 7.0.1 works on both
  'wasmer.io': ['<7.0.0'],
  // Old mise Rust build fails on darwin; 2025.12.13+ works on both
  'mise.jdx.dev': ['<2025.0.0'],
  // ninja before 1.10.0 has no CMakeLists.txt (the recipe's build system); it
  // only bootstraps through configure.py/bootstrap.py scripts of that era.
  'ninja-build.org': ['<1.10.0'],
  // Open MPI prerelease and vendor tags already in the catalog (the recipe's
  // tagPattern now admits final releases only). The 6.0.0 candidates need
  // PMIx 7, which does not exist; the amzn tags have no upstream tarball.
  'open-mpi.org': [
    '6.0.0rc3', '6.0.0rc2', '6.0.0rc1', '5.0.11rc1', '5.0.10rc2', '5.0.10rc1',
    '5.0.9rc2', '5.0.9rc1', '5.0.9amzn1', '5.0.8rc3', '5.0.8rc2', '5.0.8rc1',
    '5.0.8amzn1', '5.0.7rc2', '5.0.7rc1',
  ],
  // gitui Rust build fails on darwin; 0.27.0+ works (0.26.3 also fails)
  'crates.io/gitui': ['<0.27.0'],
  // Old dxc cmake fails; 1.8.2505.1+ works on both
  'microsoft.com/dxc': ['<1.8.0'],
  // Old gobject-introspection meson fails; 1.82.0+ works
  'gnome.org/gobject-introspection': ['<1.82.0'],
  // binutils: 2.44.0 download 404, 2.43.1/2.45.1 fail on darwin; widen range
  'gnu.org/binutils': ['<2.46.0'],
  // All versions fail (no working builds in S3)
  'imageflow.io/imageflow_tool': ['*'],
  // Old lftp fails on linux; 4.10+ works
  'lftp.yar.ru': ['<4.10.0'],
  // Old neovim cmake fails; 0.10.4+ works
  'neovim.io': ['<0.10.0'],
  // openmp: CC path trailing period breaks cmake; only latest works
  'openmp.llvm.org': ['<22.0.0'],
  // All versions fail (no working builds in S3)
  'opensuse.org/libsolv': ['*'],
  // Monero: extremely slow build (~60min each), times out CI. Linux-only.
  'getmonero.org': ['*'],
  // fontconfig 2.16+ meson build regression + 2.17.0 download 404; 2.15.0 works
  'freedesktop.org/fontconfig': ['2.16.2', '2.17.0', '2.17.1'],
  // opus-codec old versions fail on darwin; 1.6.1+ works (1.6.0 also fails)
  'opus-codec.org': ['<1.6.1'],
  // sfcgal cmake fails on linux; 2.3+ works
  'sfcgal.org': ['<2.3.0'],
  // doxygen 1.12.0 fails on darwin; 1.13.2+ works
  'doxygen.nl': ['<1.13.0'],
  // graphviz.org — MOVED to darwinOnlyDomains (fontconfig API mismatch on linux, works darwin)
  // kubectl: vendored Go deps incompatible with auto-detected Go version; 1.35+ works
  'kubernetes.io/kubectl': ['<1.35.0'],
  // faad2 old versions fail on darwin; 2.11.1 works on both
  'sourceforge.net/faad2': ['<2.11.1'],
  // gdk-pixbuf old version fails; 2.43.5+ works
  'gnome.org/gdk-pixbuf': ['<2.43.0'],
  // theora 1.1.1 fails; 1.2.0 works on both
  'theora.org': ['<1.2.0'],
  // edencommon old versions fail on darwin (2026.2.2.0, 2026.2.9.0 also fail); 2026.2.23.0 works
  'facebook.com/edencommon': ['<2026.2.16.0'],
  // mvfst fails on both platforms (fizz API mismatch); needs version-matched deps
  'facebook.com/mvfst': ['*'],
  // The managed JDK requires HarfBuzz 8.5. Its source recipe uses ICU 71
  // and disables unused introspection; keep other unverified old releases gated.
  'harfbuzz.org': ['<8.5.0', '>8.5.0 <12.0.0'],
  // glib fails on both platforms (darwin build errors, linux msgfmt/libxml2); 2.88.0+ works
  'gnome.org/glib': ['<2.88.0'],
  // dozzle old versions fail; 10.0.4+ works on both
  'dozzle.dev': ['<10.0.0'],
  // elementsproject 22.x needs Boost::System library (header-only in Boost 1.90+)
  'elementsproject.org': ['<23.0.0'],
  // procps-ng watch old versions fail; 4.0.6 works
  'gitlab.com/procps-ng/watch': ['<4.0.6'],
  // HDF5 old versions fail to download (404); latest works
  'hdfgroup.org': ['2.0.0', '1.14.1'],
  // fbthrift old versions fail on darwin (glog header incompatibility); 2026.2.16.0 works
  'facebook.com/fbthrift': ['<2026.2.16.0'],
  // gtk4 linker errors on darwin; fails on darwin, works on linux
  'gtk.org/gtk4': ['<4.19.0'],
  // libvips GIR generation fails on darwin for all tested versions
  'libvips.org': ['<8.18.0'],
  // MariaDB server: slow build (~40-60min). Only the latest (the version
  // ts-cloud provisions) is built; older versions stay skipped so the daily
  // multi-version sweep doesn't time out.
  'mariadb.com/server': ['<12.3.1'],
  // starship fails on darwin (Xcode 26.3 mac-notification-sys); 1.25.0+ works
  'starship.rs': ['<1.25.0'],
  // cargo-c 0.9.32 fails on darwin; 0.10.0+ works
  'github.com/lu-zero/cargo-c': ['<0.10.0'],
  // jnv 0.2.3 fails on darwin; 0.3.0+ works
  'crates.io/jnv': ['<0.3.0'],
  // versio old versions fail on linux; 0.9.0+ works
  'crates.io/versio': ['<0.9.0'],
  // zellij old versions fail on linux; 0.41.0+ works
  'crates.io/zellij': ['<0.41.0'],
  // p11-kit 0.24.1 fails on linux; 0.25.0+ works
  'freedesktop.org/p11-kit': ['<0.25.0'],
  // libheif build failure on darwin; 1.22+ works
  'github.com/strukturag/libheif': ['<1.22.0'],
  // gnuplot — FIXED via libiconv override in package-overrides.ts
  // tdnf 3.6.3 fails on linux; 3.7.0+ works
  'github.com/vmware/tdnf': ['<3.7.0'],
  // elizaOS: massive Node.js monorepo (2659 pnpm packages), causes runner timeout
  'elizaOS.github.io': ['*'],
  // PHP: 8.5.x unreleased (download 404), 8.4.18+ phantom, older than 8.2 EOL/incompatible
  'php.net': ['<8.2.0', '8.4.18', '8.5.0', '8.5.1', '8.5.2', '8.5.3'],
  // opencode.ai removed: pre-built binary download from GitHub releases
  // openresty: mercurial Python library path issue on darwin; 502 on linux
  'openresty.org': ['*'],
  // opensearch older versions fail (nmslib cmake unrecognized compiler)
  'opensearch.org': ['<3.3.0'],
  // ceres-solver <=2.2.0 requires Eigen ~3.3 but only 5.0.1 available
  'ceres-solver.org': ['<2.3.0'],
  // ctags — FIXED via libiconv override in package-overrides.ts
  // apache thrift download failures (mirror issues)
  'apache.org/thrift': ['<0.21.0'],
  // gnu groff 1.24.0 download failure (ftpmirror.gnu.org)
  'gnu.org/groff': ['1.24.0'],
  // curlie — FIXED via go build override in package-overrides.ts
  // mbedtls old releases removed from GitHub (404)
  'tls.mbed.org': ['<3.6.0'],
  // nx 20.11.0 npm tarball missing (404)
  'nrwl.io/nx': ['20.11.0'],
  // iso-codes old Debian pool URLs broken (404)
  'debian.org/iso-codes': ['<4.20.0'],
  // openexr 3.2.126 phantom version (tag doesn't exist)
  'github.com/AcademySoftwareFoundation/openexr': ['3.2.126'],
  // putty — FIXED via override (URL used 'latest' instead of version, wrong domain key)
  // libass — FIXED via GLIBTOOL_FIX + libiconv override in package-overrides.ts
  // Elixir 1.15-1.17 require OTP <=27 but only OTP 28 is in S3; 1.18.3+ works
  'elixir-lang.org': ['<1.18.0'],
  // mpv 0.38-0.40 use FF_PROFILE_* (renamed to AV_PROFILE_* in FFmpeg 8.0); 0.41.0+ works
  'mpv.io': ['<0.41.0'],
  // Facebook C++ stack: wangle/fb303/fizz all require version-locked deps (folly/glog/fizz).
  // Only latest matching versions work; older versions have cross-library API mismatch.
  'facebook.com/wangle': ['*'],
  'facebook.com/fb303': ['<2026.2.16.0'],
  'github.com/facebookincubator/fizz': ['<2026.2.16.0'],
  // bitcoin.org removed — switched to official Bitcoin Core release archives
  // localai.io: curl ABI mismatch (linux) + gRPC cmake (darwin); complex dep issues
  'localai.io': ['*'],
  // libsoup: meson/vala build fails on linux (glib-networking/TLS issues)
  'libsoup.org': ['*'],
  // gnu.org/guile: POLLIN undeclared on darwin + scmconfig.h race on linux
  'gnu.org/guile': ['*'],
  // libtirpc: buildkit cc wrapper doesn't handle libtool -version-info flag on linux
  'sourceforge.net/libtirpc': ['*'],
  // augeas.net: build failure on both platforms (libtool/autoconf issues)
  'augeas.net': ['*'],
  // cairographics.org 1.16.0: build regression; 1.18.4 already works
  'cairographics.org': ['<1.18.0'],
  // gnome.org/librsvg: see widened skip below (<2.63.0)
  // isc.org/bind9 — FIXED via --without-lmdb override in package-overrides.ts
  // imagemagick old versions: ltdl + jpeg12/16 linkage on darwin; only latest works reliably
  'imagemagick.org': ['<7.1.2.14'],
  // kaspa-miner: all versions fail on linux (Rust/GPU build issues)
  'crates.io/kaspa-miner': ['*'],
  // freetds: old versions fail on linux + libiconv cmake on darwin; latest 1.6.0+ works
  'freetds.org': ['<1.6.0'],
  // glm.g-truc.net removed from skipVersions — cmake build step removed in override (header-only)
  // ntp.org 4.2.8.17 build failure on linux
  'ntp.org': ['<4.2.9'],
  // openslide 3.4.1 fails on linux; 4.0.0+ works
  'openslide.org': ['<4.0.0'],
  // rpm.org 6.0.1 fails on linux (missing deps); 6.1.0+ works
  'rpm.org/rpm': ['<6.1.0'],
  // xmlstar 1.6.1 fails on darwin; only version
  'sourceforge.net/xmlstar': ['*'],
  // strace 6.2.0 incompatible with modern kernel headers (btrfs.o compile error); only version
  'strace.io': ['*'],
  // podlators — version discovery regex doesn't match v-prefixed filenames; 5.1.0 tarball removed from server
  'eyrie.org/eagle/podlators': ['*'],
  // mitmproxy 11.1.x bpf-linker failure on linux (eBPF requires bpf-linker tool); 12.0+ works
  'mitmproxy.org': ['11.1.0', '11.1.1', '11.1.2', '11.1.3'],
  // littlecms 2.12.0 fails on darwin; 2.16.0+ works
  'littlecms.com': ['<2.16.0'],
  // facebook watchman old versions fail (glog ABI); already in darwinOnlyDomains
  'facebook.com/watchman': ['<2026.2.16.0'],
  // kornel.ski/dssim 3.2.3: ahash 0.7.6 uses removed Rust stdsimd feature; 3.4.0+ works
  'kornel.ski/dssim': ['<3.3.0'],
  // modal.com 1.2.6: Python <3.14 upper bound; 1.3.0+ raises it
  'modal.com': ['<1.3.0'],
  // rucio-client: Python 3.14 incompatibility (pyo3/pydantic-core + old deps); 39.0+ works
  'rucio.cern.ch/rucio-client': ['<39.0.0'],
  // qemu: capstone header missing (linux) + iconv for curses (darwin); only 10.1+ works
  'qemu.org': ['<10.1.0'],
  // freetds — override in package-overrides.ts for darwin libiconv; older versions skipped above
  // gnu.org/inetutils 2.4.0 already skipped above (2.5.0)
  // pwmt.org/zathura already in darwinOnlyDomains
  // angular.dev: npm cache ENOENT on darwin — transient CI issue, skip affected versions
  'angular.dev': ['<21.0.0'],
  // mbedtls: old releases removed from GitHub; download 404
  'github.com/Mbed-TLS/mbedtls': ['<3.6.0'],
  // aomedia aom: older version tarballs 404 from googlesource
  'aomedia.googlesource.com/aom': ['<3.12.0', '3.12.1', '3.13.0', '3.13.1'],
  // pwgen 2.8.0: download 404 from sourceforge
  'pwgen.sourceforge.io': ['<2.9.0'],
  // gnome.org/librsvg: pango dep chain broken on darwin; extend skip
  'gnome.org/librsvg': ['<2.63.0'],
  // apache.org/httpd 2.4.66: stale apr compiler path in configure; latest works
  'apache.org/httpd': ['<2.4.67'],
  // Rust crate build failures (old versions incompatible with current Rust)
  'amber-lang.com': ['<0.6.0'],
  'crates.io/git-trim': ['*'],
  'crates.io/eza': ['<0.20.0'],
  'cocogitto.io': ['<7.0.0'],
  'sshx.io': ['<2024.0.0'],
  // apache.org/apr-util: build failure on darwin
  'apache.org/apr-util': ['<1.7.0'],
  // fukuchi.org/qrencode: build failure on darwin
  'fukuchi.org/qrencode': ['<4.2.0'],
  // graphicsmagick: build failure on darwin
  'graphicsmagick.org': ['<1.4.0'],
  // jemalloc: build failure on darwin
  'jemalloc.net': ['<5.4.0'],
  // leonerd.org.uk/libtermkey: build failure on darwin
  'leonerd.org.uk/libtermkey': ['*'],
  // sourceforge.net/faac: build failure on darwin
  'sourceforge.net/faac': ['<1.31.0'],
  // matio.sourceforge.io: build failure on linux
  'matio.sourceforge.io': ['<1.6.0'],
  // linux-pam.org: build failure on linux
  'linux-pam.org': ['<1.6.0'],
  // musl.libc.org: build failure on linux
  'musl.libc.org': ['<1.3.0'],
  // gnu.org/help2man: build failure on linux
  'gnu.org/help2man': ['<1.50.0'],
  // crates.io/rust_kanban: download 404
  'crates.io/rust_kanban': ['*'],
  // github.com/markuskimius/SDL2_Pango: build failure on darwin
  'github.com/markuskimius/SDL2_Pango': ['*'],
  // gnome.org/gtk-mac-integration-gtk3: build failure on darwin
  'gnome.org/gtk-mac-integration-gtk3': ['*'],
  // github.com/zaach/jsonlint: npm build failure on both platforms
  'github.com/zaach/jsonlint': ['*'],
  // foundry switched from date-based tags (2024.4.12) to semver (v1.5.1); skip old scheme
  'getfoundry.sh': ['>=2023.0.0'],
  // pipenv phantom version (3000.0.0 doesn't exist on GitHub)
  'pipenv.pypa.io': ['>=3000.0.0'],
  // poppler uses YY.MM.patch format; version discovery strips zero-pad from month
  // producing versions like 26.3.0 when actual file is poppler-26.03.0.tar.xz
  'poppler.freedesktop.org': ['26.1.0', '26.2.0', '26.3.0'],
  // cookiecutter 2.7.x tags use v prefix but version resolver strips it; older 2.x without v also 404
  'github.com/cookiecutter/cookiecutter': ['<2.5.0'],
  // fossies libelf: compiler check fails (toolchain issue)
  'fossies.org/libelf': ['*'],
  // lsof: Configure -n darwin generates bad Makefile; newer versions use autoconf
  'github.com/lsof-org/lsof': ['*'],
  // util-linux: cc_wrapper -version flag incompatible + configure failure
  'github.com/util-linux/util-linux': ['*'],
  // agpt (auto-gpt): upstream repo Significant-Gravitas/Auto-GPT was renamed to
  // AutoGPT and restructured into a multi-package "platform" monorepo — the old
  // single-CLI release tarballs 404 and there is no equivalent buildable CLI.
  'agpt.co': ['*'],
  // ronn: gemspec errors, old unmaintained project
  'rtomayko.github.io/ronn': ['*'],
  // licensee: racc gem native extension build failure
  'github.com/licensee/licensed': ['*'],
  // tea-package-builder: broken recipe (copies dir into itself)
  'github.com/ArionThinker/tea-package-builder': ['*'],
  // tea (the CLI pkgx replaced) compiles only with deno 1.x (>=1.23 <1.25 ||
  // ^1.25.3), and the registry carries deno 2 alone, on every platform; tea
  // has never been published. Excluded rather than left failing every request.
  'tea.xyz': ['*'],
  // gnupg.org base now builds: its GnuPG dep-chain (libgpg-error, libgcrypt,
  // libassuan, libksba, npth, pinentry) is built from source via recipes in
  // recipes/gnupg.org/, so a fresh libgcrypt >= 1.11 is available in the registry.
  'gnupg.org/v2.5': ['*'],
}

// Domains whose SKIP_VERSIONS entry exists ONLY because of a darwin build
// failure (the "build failure on darwin" comments). These build fine on Linux,
// so the skip must NOT apply there — otherwise apr-util etc. (and their
// consumers like apache.org/serf) are blocked on Linux for no reason.
export const DARWIN_ONLY_BROKEN: Set<string> = new Set<string>([
  'apache.org/apr-util',
  'fukuchi.org/qrencode',
  'graphicsmagick.org',
  'jemalloc.net',
  'leonerd.org.uk/libtermkey',
  'sourceforge.net/faac',
])

/**
 * Whether `version` of `domain` is excluded from source builds for
 * `platform`. An empty platform applies every rule, darwin-only ones included.
 */
export function skippedVersion(domain: string, version: string, platform: string): boolean {
  // darwin-only-broken packages are buildable on non-darwin platforms
  if (DARWIN_ONLY_BROKEN.has(domain) && platform && !platform.startsWith('darwin'))
    return false
  const specs = SKIP_VERSIONS[domain]
  if (!specs) return false
  if (specs.includes(version) || specs.includes('*')) return true
  // Use the installer constraint parser so all bounds in a compound range
  // apply together; treating ">8.5.0 <12.0.0" as one threshold blocked 14.x too.
  return specs.some(spec => /^[<>]/.test(spec) && versionSatisfies(version, spec))
}
