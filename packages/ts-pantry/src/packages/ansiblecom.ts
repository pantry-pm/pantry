/**
 * **ansible** - Ansible is a radically simple IT automation platform that makes your applications and systems easier to deploy and maintain. Automate everything from code deployment to network configuration to cloud management, in a language that approaches plain English, using SSH, with no agents to install on remote systems. https://docs.ansible.com.
 *
 * @domain `ansible.com`
 * @programs `ansible`, `ansible-config`, `ansible-console`, `ansible-doc`, `ansible-galaxy`, ... (+5 more)
 * @version `2.22.1` (190 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install ansible.com`
 * @homepage https://www.ansible.com/
 * @dependencies `pkgx.sh>=1`
 * @buildDependencies `python.org>=3.12` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.ansiblecom
 * console.log(pkg.name)        // "ansible"
 * console.log(pkg.description) // "Ansible is a radically simple IT automation pla..."
 * console.log(pkg.programs)    // ["ansible", "ansible-config", ...]
 * console.log(pkg.versions[0]) // "2.22.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/ansible-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const ansiblecomPackage = {
  /**
  * The display name of this package.
  */
  name: 'ansible' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'ansible.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Ansible is a radically simple IT automation platform that makes your applications and systems easier to deploy and maintain. Automate everything from code deployment to network configuration to cloud management, in a language that approaches plain English, using SSH, with no agents to install on remote systems. https://docs.ansible.com.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/ansible.com/package.yml' as const,
  homepageUrl: 'https://www.ansible.com/' as const,
  githubUrl: 'https://github.com/ansible/ansible' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install ansible.com' as const,
  pantryInstallCommand: 'pantry install ansible.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'ansible',
    'ansible-config',
    'ansible-console',
    'ansible-doc',
    'ansible-galaxy',
    'ansible-inventory',
    'ansible-playbook',
    'ansible-pull',
    'ansible-test',
    'ansible-vault',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'pkgx.sh>=1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'python.org>=3.12',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.22.1',
    '2.22.1rc1',
    '2.22.0',
    '2.22.0rc2',
    '2.22.0rc1',
    '2.22.0b2',
    '2.22.0b1',
    '2.21.7',
    '2.21.7rc1',
    '2.21.6',
    '2.21.6rc1',
    '2.21.5',
    '2.21.5rc1',
    '2.21.4',
    '2.21.4rc1',
    '2.21.3',
    '2.21.3rc1',
    '2.21.2',
    '2.21.2rc1',
    '2.21.1',
    '2.21.1rc1',
    '2.21.0',
    '2.21.0rc1',
    '2.21.0b3',
    '2.21.0b2',
    '2.21.0b1',
    '2.20.10',
    '2.20.10rc1',
    '2.20.9',
    '2.20.9rc1',
    '2.20.8',
    '2.20.8rc1',
    '2.20.7',
    '2.20.7rc1',
    '2.20.6',
    '2.20.6rc1',
    '2.20.5',
    '2.20.5rc1',
    '2.20.4',
    '2.20.4rc1',
    '2.20.3',
    '2.20.3rc1',
    '2.20.2',
    '2.20.2rc1',
    '2.20.1',
    '2.20.1rc1',
    '2.20.0',
    '2.20.0rc3',
    '2.20.0rc2',
    '2.20.0rc1',
    '2.20.0b2',
    '2.20.0b1',
    '2.19.13rc1',
    '2.19.12',
    '2.19.12rc1',
    '2.19.11',
    '2.19.11rc1',
    '2.19.10',
    '2.19.10rc1',
    '2.19.9',
    '2.19.9rc1',
    '2.19.8',
    '2.19.8rc1',
    '2.19.7',
    '2.19.7rc1',
    '2.19.6',
    '2.19.6rc1',
    '2.19.5',
    '2.19.5rc1',
    '2.19.4',
    '2.19.4rc1',
    '2.19.3',
    '2.19.3rc1',
    '2.19.2',
    '2.19.2rc1',
    '2.19.1',
    '2.19.1rc1',
    '2.19.0',
    '2.19.0rc2',
    '2.19.0rc1',
    '2.19.0b7',
    '2.19.0b6',
    '2.19.0b5',
    '2.19.0b4',
    '2.19.0b3',
    '2.19.0b2',
    '2.19.0b1',
    '2.18.19',
    '2.18.19rc1',
    '2.18.18',
    '2.18.18rc1',
    '2.18.17',
    '2.18.17rc1',
    '2.18.16',
    '2.18.16rc1',
    '2.18.15',
    '2.18.15rc1',
    '2.18.14',
    '2.18.14rc1',
    '2.18.13',
    '2.18.13rc1',
    '2.18.12',
    '2.18.12rc1',
    '2.18.11',
    '2.18.11rc1',
    '2.18.10',
    '2.18.10rc1',
    '2.18.9',
    '2.18.9rc1',
    '2.18.8',
    '2.18.8rc1',
    '2.18.7',
    '2.18.7rc1',
    '2.18.6',
    '2.18.6rc1',
    '2.18.5',
    '2.18.5rc1',
    '2.18.4',
    '2.18.3',
    '2.18.2',
    '2.18.1',
    '2.18.0',
    '2.17.14',
    '2.17.13',
    '2.17.12',
    '2.17.11',
    '2.17.10',
    '2.17.9',
    '2.17.7',
    '2.17.6',
    '2.17.5',
    '2.17.4',
    '2.17.3',
    '2.17.2',
    '2.17.1',
    '2.17.0',
    '2.16.18',
    '2.16.17',
    '2.16.16',
    '2.16.15',
    '2.16.14',
    '2.16.13',
    '2.16.12',
    '2.16.11',
    '2.16.10',
    '2.16.9',
    '2.16.8',
    '2.16.7',
    '2.16.6',
    '2.16.5',
    '2.16.4',
    '2.16.3',
    '2.16.2',
    '2.16.1',
    '2.16.0',
    '2.15.13',
    '2.15.12',
    '2.15.11',
    '2.15.10',
    '2.15.9',
    '2.15.8',
    '2.15.7',
    '2.15.6',
    '2.15.5',
    '2.15.4',
    '2.15.3',
    '2.15.2',
    '2.15.1',
    '2.15.0',
    '2.14.18',
    '2.14.17',
    '2.14.16',
    '2.14.15',
    '2.14.14',
    '2.14.13',
    '2.14.12',
    '2.14.11',
    '2.14.10',
    '2.14.9',
    '2.14.8',
    '2.14.7',
    '2.14.6',
    '2.14.5',
    '2.14.4',
    '2.14.3',
    '2.13.13',
    '2.13.12',
    '2.13.11',
    '2.13.10',
    '2.13.9',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type AnsiblecomPackage = typeof ansiblecomPackage
