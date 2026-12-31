export interface ActionInputs {
  nativeApp?: 'check' | 'release'
  nativeGooglePlay?: { bundle: string, packageName: string, track: string, status: 'draft' | 'completed' | 'inProgress', userFraction?: number }
  version: string
  packages: string
  services: string
  configPath: string
  setupOnly: boolean
  publish: string
  packageDir: string
  registryUrl: string
  token: string
  discordWebhook: string
  slackWebhook: string
  notificationTitle: string
  notificationMentions: string
  release: boolean
  releaseFiles: string
  releaseTag: string
  releaseMakeLatest: string
  releaseDraft: boolean
  releasePrerelease: boolean
  releaseNotes: string
  releaseChangelog: string
  releaseAttachChangelog: string
  releaseChecksums: string
  releaseUpdaterManifest: string
  releaseToken: string
  releaseDryRun: boolean
  releaseAppStore: boolean
  releaseAppStorePlatform: 'auto' | 'macos' | 'ios'
  releaseAppStorePackage: string
  releaseAppStoreBundleId: string
  releaseAppStoreVersion: string
  releaseAppStoreBuildNumber: string
  releaseAppStoreApiKeyId: string
  releaseAppStoreIssuerId: string
  releaseAppStorePrivateKey: string
  releaseAppStoreValidateOnly: boolean
  releaseAppStoreRetryExisting: boolean
  releaseAppStoreTestFlightGroup: string
  releaseAppStoreWhatsNew: string
  releaseAppStoreWhatsNewScopes: string
  releaseAppStoreTesters: string
  releaseGooglePlay: boolean
  releaseGooglePlayBundle: string
  releaseGooglePlayPackageName: string
  releaseGooglePlayTrack: string
  releaseGooglePlayStatus: 'draft' | 'completed' | 'inProgress'
  releaseGooglePlayUserFraction?: number
  releaseGooglePlayServiceAccount: string
  releaseS3: boolean
  releaseS3Provider: 'aws' | 'backblaze' | 'hetzner'
  releaseS3Bucket: string
  releaseS3Region: string
  releaseS3Endpoint: string
  releaseS3Prefix: string
  releaseS3PublicUrl: string
  releaseS3ForcePathStyle: boolean
  releaseS3CacheControl: string
  releaseS3AccessKeyId: string
  releaseS3SecretAccessKey: string
  releaseS3SessionToken: string
  releasePantry: boolean
  releasePantryDomain: string
  releasePantryArtifact: string
  releasePantryVersion: string
  releasePantryPlatform: string
  releaseSourceRevision: string
  appleSigning: boolean | 'auto'
  appleSigningApplicationCertificate: string
  appleSigningInstallerCertificate: string
  appleSigningCertificatePassword: string
  appleSigningProvisioningProfile: string
  appleSigningInstallProfile: boolean
}

export interface Platform {
  os: 'darwin' | 'linux' | 'windows'
  arch: 'x64' | 'arm64'
  binaryName: string
  assetName: string
}
