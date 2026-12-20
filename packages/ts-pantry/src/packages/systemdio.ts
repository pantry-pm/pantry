/**
 * **systemd** - The systemd System and Service Manager
 *
 * @domain `systemd.io`
 * @programs `busctl`, `coredumpctl`, `hostnamectl`, `journalctl`, `kernel-install`, ... (+48 more)
 * @version `263` (69 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install systemd.io`
 * @homepage https://systemd.io
 * @dependencies `libexpat.github.io`, `google.com/fullycapable`, `lz4.org`, ... (+10 more)
 * @buildDependencies `gnu.org/coreutils`, `docbook.org`, `gnu.org/gettext`, ... (+12 more) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.systemdio
 * console.log(pkg.name)        // "systemd"
 * console.log(pkg.description) // "The systemd System and Service Manager "
 * console.log(pkg.programs)    // ["busctl", "coredumpctl", ...]
 * console.log(pkg.versions[0]) // "263" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/systemd-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const systemdioPackage = {
  /**
  * The display name of this package.
  */
  name: 'systemd' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'systemd.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The systemd System and Service Manager ' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/systemd.io/package.yml' as const,
  homepageUrl: 'https://systemd.io' as const,
  githubUrl: 'https://github.com/systemd/systemd' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install systemd.io' as const,
  pantryInstallCommand: 'pantry install systemd.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'busctl',
    'coredumpctl',
    'hostnamectl',
    'journalctl',
    'kernel-install',
    'localectl',
    'loginctl',
    'machinectl',
    'networkctl',
    'oomctl',
    'portablectl',
    'resolvectl',
    'systemctl',
    'systemd-ac-power',
    'systemd-analyze',
    'systemd-ask-password',
    'systemd-cat',
    'systemd-cgls',
    'systemd-cgtop',
    'systemd-confext',
    'systemd-creds',
    'systemd-delta',
    'systemd-detect-virt',
    'systemd-dissect',
    'systemd-escape',
    'systemd-firstboot',
    'systemd-id128',
    'systemd-inhibit',
    'systemd-machine-id-setup',
    'systemd-mount',
    'systemd-notify',
    'systemd-nspawn',
    'systemd-path',
    'systemd-repart',
    'systemd-resolve',
    'systemd-run',
    'systemd-socket-activate',
    'systemd-stdio-bridge',
    'systemd-sysext',
    'systemd-sysusers',
    'systemd-tmpfiles',
    'systemd-tty-ask-password-agent',
    'systemd-umount',
    'timedatectl',
    'udevadm',
    'userdbctl',
    'halt',
    'init',
    'mount.ddi',
    'poweroff',
    'reboot',
    'resolvconf',
    'shutdown',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'libexpat.github.io',
    'google.com/fullycapable',
    'lz4.org',
    'openssl.org^1.1',
    'github.com/util-linux/util-linux',
    'tukaani.org/xz',
    'facebook.com/zstd',
    'github.com/besser82/libxcrypt',
    'curl.se',
    'gnu.org/libidn2',
    'gnutls.org',
    'sourceware.org/bzip2',
    'pcre.org/v2',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'gnu.org/coreutils',
    'docbook.org',
    'gnu.org/gettext',
    'gnu.org/gperf',
    'github.com/mattrobenolt/jinja2-cli',
    'gnupg.org/libgpg-error',
    'gnu.org/libtool',
    'gnome.org/libxslt',
    'gnome.org/libxml2~2.13',
    'gnu.org/m4',
    'mesonbuild.com',
    'ninja-build.org',
    'freedesktop.org/pkg-config',
    'python.org>=3<3.12',
    'rsync.samba.org',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '263',
    '262.3',
    '262.2',
    '262.1',
    '262',
    '261.6',
    '261.5',
    '261.4',
    '261.3',
    '261.2',
    '261.1',
    '261',
    '260.8',
    '260.7',
    '260.6',
    '260.5',
    '260.4',
    '260.3',
    '260.2',
    '260.1',
    '260',
    '259.11',
    '259.10',
    '259.9',
    '259.8',
    '259.7',
    '259.6',
    '259.5',
    '259.4',
    '259.3',
    '259.2',
    '259.1',
    '259',
    '258.10',
    '258.9',
    '258.8',
    '258.7',
    '258.6',
    '258.5',
    '258.4',
    '258.3',
    '258.2',
    '258.1',
    '258',
    '257.13',
    '257.13.0',
    '257.12',
    '257.12.0',
    '257.11',
    '257.10',
    '257.9',
    '257.8',
    '257.7',
    '257.6',
    '257.5',
    '257.4',
    '257.3',
    '257.2',
    '257.1',
    '257',
    '256.17',
    '256.16',
    '256.15',
    '256.14',
    '256.13',
    '256.12',
    '256.11',
    '256.10',
    '256.9',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type SystemdioPackage = typeof systemdioPackage
