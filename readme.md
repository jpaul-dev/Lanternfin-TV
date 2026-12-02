<img src="branding/lanternfin.svg" alt="" width="72" height="72">

# Lanternfin TV

Watch live channels, movies, and series from your own M3U playlist or Xtream account. Install a player on one screen, or run **Lanternfin Home** on your computer to share a library across your household.

**[Get started](https://jpaul-dev.github.io/Lanternfin-TV/)** · **[Download the community alpha](https://github.com/jpaul-dev/Lanternfin-TV/releases/tag/v0.1.0-alpha.1)**

## Choose your screen

| Where you want to watch | What to use |
| --- | --- |
| Android TV or Google TV | Install the 32-bit (ARMv7) or 64-bit (ARM64) TV APK. The guide includes a model lookup. [Choose a TV build](https://jpaul-dev.github.io/Lanternfin-TV/#android-tv) |
| Android phone or tablet | Install the phone APK to watch directly. You can also browse on the phone and send a title to a paired Android TV. [Set up Android](https://jpaul-dev.github.io/Lanternfin-TV/#android-phone) |
| LG webOS | The setup kit includes the TV preview and walks you through Developer Mode and installation. [Set up LG](https://jpaul-dev.github.io/Lanternfin-TV/#lg) |
| Samsung Tizen | The wizard builds and signs the TV preview using your Samsung TV certificate. [Set up Samsung](https://jpaul-dev.github.io/Lanternfin-TV/#samsung) |
| iPhone or iPad | Open a Home invite in Safari. A native development app also supports standalone playback and requires Xcode to install. [Apple options](https://jpaul-dev.github.io/Lanternfin-TV/#apple) |
| Desktop or laptop | Open an invite in your browser to watch. A Windows, Mac, or Linux computer can also host the library. [Join Home](https://jpaul-dev.github.io/Lanternfin-TV/#browser) · [Host Home](https://jpaul-dev.github.io/Lanternfin-TV/#home) |

## Set up a household

1. On a computer that can stay awake, install Node.js 24 or newer. Download and extract the **Home setup kit** from the [device guide](https://jpaul-dev.github.io/Lanternfin-TV/#home).
2. Open `setup.bat` on Windows or run `sh setup.sh` on macOS or Linux. Choose **Set up Lanternfin Home**, install the tools when prompted, then select **Start Home and get sign-in link**.
3. Open the complete invite on your phone, choose a viewer, and add your source under **Accounts**. On the TV, select **Sign in with Home**, scan the QR code with that phone, and tap **Yes, sign in**.

If someone already runs Home, ask them for an invite and start at step 3. For a single installed player, open the app and add your source directly.

## Once you’re watching

- **Find what’s on.** Open the Live TV guide for channels and schedules supplied by your provider, or browse movies and series on demand.
- **Pick up an episode.** Home remembers Xtream movie and episode progress for the selected browser viewer. Current installed Android and smart TV players share progress through the Household profile.
- **Use your phone as the remote.** Enable **Settings → Phone companion** on Android TV, then choose **Connect to TV** on the Android phone. Select a movie, jump to a timestamp, or change available subtitle tracks from the couch.
- **Find your next watch.** Home’s **Because you watched** row explains recommendations using your catalog and that viewer’s history. Matching runs on your Home computer.

## Guides and source

The [Home handbook](https://github.com/jpaul-dev/Lanternfin-TV/blob/ports/webos-tizen/home-server/README.md) covers invites, profile PINs, backups, optional remote access, and audio and subtitle compatibility. The [release notes](https://github.com/jpaul-dev/Lanternfin-TV/releases/tag/v0.1.0-alpha.1) list the signed Android downloads, TV packages, checksums, and corresponding source revisions.

Development of the full suite is on the [`ports/webos-tizen` branch](https://github.com/jpaul-dev/Lanternfin-TV/tree/ports/webos-tizen). Use Node.js 24 and pnpm 10.31.0 there. Run `pnpm install --frozen-lockfile --ignore-scripts`, then `pnpm test` and `pnpm home:build`.

Lanternfin is an independent fork of [Extreme InfiniTV](https://github.com/infinitel8p/Extreme-InfiniTV), created by Ludovico Ferrara (InfiniteL8p) and contributors. Original copyright © 2025 Ludovico Ferrara. Fork modifications © 2026 Lanternfin TV contributors. [GPL-3.0-or-later](LICENSE).
