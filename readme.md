# Lanternfin TV

A standalone TV player for your own media sources. Open the app, add a playlist, and browse live TV, films and series with your remote. Casting is optional and off by default.

**Community alpha.** Use the installed players independently or run Lanternfin Home to share accounts and watch progress. Android phone and TV builds, LG webOS and Samsung Tizen developer packages, and an iPhone/iPad development project are available.

## Set up your household

**[Open the device setup and download guide](https://jpaul-dev.github.io/Lanternfin-TV/)** to choose a screen, join an existing household or download the Home setup kit. The kit also includes an offline copy in `onboarding/index.html`.

1. Install Node.js 24 or newer on the computer that will host your library.
2. Open **setup.bat** on Windows or run **sh setup.sh** on macOS or Linux. Choose **Set up Lanternfin Home**, click **Install Home tools** if prompted, and generate a sign-in link. The same wizard can install the LG or Samsung TV app.
3. Open the entire link on your phone and add a playlist or Xtream account. On the installed TV app choose **Sign in with Home**, scan the QR from your signed-in phone and tap **Yes, sign in**.

Each household runs its own server. Keep it awake for browser playback and syncing. Public hosting is optional. For launcher commands, profile management, private storage, audio tools and remote access, read the [Home guide](home-server/README.md). For Apple setup and standalone playback, see the [iPhone and iPad guide](apple/README.md).

## Origin and license

Independent fork of [Extreme InfiniTV](https://github.com/infinitel8p/Extreme-InfiniTV), created by Ludovico Ferrara / InfiniteL8p and contributors. Original copyright (c) 2025 Ludovico Ferrara. Fork modifications (c) 2026 Lanternfin TV contributors. Licensed under [GPL-3.0-or-later](LICENSE). No upstream endorsement is implied. Full upstream Git history and license notices are preserved.

## Builds

[Download the community alpha](https://github.com/jpaul-dev/Lanternfin-TV/releases/tag/v0.1.0-alpha.1) for signed Android phone and TV APKs, the LG and Samsung packages, the Home setup kit, checksums and corresponding source revisions.

[GitHub Actions](https://github.com/jpaul-dev/Lanternfin-TV/actions/workflows/alpha.yml) builds the shared web app and standalone Android TV APKs for ARM64 and ARMv7. CI APKs are **unsigned**; they require your own signing key before installation. They are development artifacts, not store releases. See [build instructions](docs/ALPHA_BUILDS.md).

The Android identity is `io.github.jpauldev.lanternfin`, separate from the original app. The inherited update signing key is removed. There are no inherited store publishing workflows. No upstream metadata relay is contacted by default.

The first web, ARM64, and ARMv7 builds passed; local signed alpha packages have been verified. See [build results and limitations](docs/BUILD_STATUS.md). Development builds have been exercised on a Sony A80J and an LG C1.

## Review and roadmap

Read the [security review and LG/Samsung plan](docs/fork-review/README.md), and [fork change notes](FORK_NOTES.md). The initial review found no clear evidence of deliberate malware. Remaining work includes encrypted credential storage, tighter desktop permissions, outstanding dependency advisories, physical TV testing, and platform-specific LG/Samsung players.

Do not treat an alpha build as proof of device compatibility or security. Use test playlists first. No playlists, subscriptions, or rights to third-party media are supplied.

## Local development

Use Node.js 24 and pnpm 10.31.0. Run `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm test`, and `pnpm build`. The native Android toolchain is documented separately.
