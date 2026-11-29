import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'systemd.io',
  name: 'systemd',
  description: 'The systemd System and Service Manager ',
  homepage: 'https://systemd.io',
  github: 'https://github.com/systemd/systemd',
  // 262 removed SysV compatibility: no runlevel or telinit.
  programs: ['busctl', 'coredumpctl', 'hostnamectl', 'journalctl', 'kernel-install', 'localectl', 'loginctl', 'machinectl', 'networkctl', 'oomctl', 'portablectl', 'resolvectl', 'systemctl', 'systemd-ac-power', 'systemd-analyze', 'systemd-ask-password', 'systemd-cat', 'systemd-cgls', 'systemd-cgtop', 'systemd-confext', 'systemd-creds', 'systemd-delta', 'systemd-detect-virt', 'systemd-dissect', 'systemd-escape', 'systemd-firstboot', 'systemd-id128', 'systemd-inhibit', 'systemd-machine-id-setup', 'systemd-mount', 'systemd-notify', 'systemd-nspawn', 'systemd-path', 'systemd-repart', 'systemd-resolve', 'systemd-run', 'systemd-socket-activate', 'systemd-stdio-bridge', 'systemd-sysext', 'systemd-sysusers', 'systemd-tmpfiles', 'systemd-tty-ask-password-agent', 'systemd-umount', 'timedatectl', 'udevadm', 'userdbctl', 'halt', 'init', 'mount.ddi', 'poweroff', 'reboot', 'resolvconf', 'shutdown'],
  platforms: ['linux'],
  versionSource: {
    type: 'github-releases',
    repo: 'systemd/systemd',
  },
  distributable: {
    url: 'https://github.com/systemd/systemd/archive/refs/tags/{{version.tag}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    'libexpat.github.io': '*',
    'google.com/fullycapable': '*',
    'lz4.org': '*',
    'openssl.org': '^1.1',
    'github.com/util-linux/util-linux': '*',
    'tukaani.org/xz': '*',
    'facebook.com/zstd': '*',
    'github.com/besser82/libxcrypt': '*',
    'curl.se': '*',
    'gnu.org/libidn2': '*',
    'gnutls.org': '*',
    'sourceware.org/bzip2': '*',
    'pcre.org/v2': '*',
  },
  buildDependencies: {
    'gnu.org/coreutils': '*',
    'docbook.org': '*',
    'gnu.org/gettext': '*',
    'gnu.org/gperf': '*',
    'github.com/mattrobenolt/jinja2-cli': '*',
    'gnupg.org/libgpg-error': '*',
    'gnu.org/libtool': '*',
    'gnome.org/libxslt': '*',
    'gnome.org/libxml2': '~2.13',
    'gnu.org/m4': '*',
    'mesonbuild.com': '*',
    'ninja-build.org': '*',
    'freedesktop.org/pkg-config': '*',
    'python.org': '>=3<3.12',
    'rsync.samba.org': '*',
  },

  build: {
    script: [
      // Newer linux headers are needed beside the system's: the port lost
      // this prop, so sed read process-util.h itself as its script.
      {
        run: 'sed -i -f $PROP process-util.h',
        'working-directory': 'src/basic',
        prop: '/sched\\.h/i\\\n#include <linux/sched.h>\n',
      },
      'meson setup $ARGS build',
      'meson compile -C build',
      'meson install -C build',
      'cd {{prefix}}/lib',
      // Link what systemd keeps under lib/systemd beside the other libraries,
      // skipping names already there (262 installs some of them in lib itself,
      // and `ln -s systemd/lib* .` failed with "File exists").
      'if test -d systemd; then',
      '  for f in systemd/lib*; do',
      '    test -e "$f" || continue',
      '    n=$(basename "$f")',
      '    test -e "$n" || test -L "$n" || ln -s "$f" "$n"',
      '  done',
      'fi',
      '',
    ],
    env: {
      // systemd 262 dropped the SysV init options (sysvinit-path, sysvrcnd-path).
      // No boot loader, ukify or tests: their generated sources need Python's
      // pefile (src/boot/test-hwids-section.c), and the package ships none of them.
      'ARGS': ['--sysconfdir={{prefix}}/etc', '--localstatedir={{prefix}}/var', '-Dprefix={{prefix}}', '-Dpamconfdir={{prefix}}/etc/pam.d', '-Dcreate-log-dirs=false', '-Dhwdb=false', '-Dlz4=enabled', '-Dgcrypt=disabled', '-Dmode=release', '-Dbootloader=disabled', '-Dukify=disabled', '-Dtests=false'],
    },
  },
}
