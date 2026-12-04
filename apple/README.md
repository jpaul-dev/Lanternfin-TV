# Lanternfin for iPhone and iPad

This iOS 17+ client starts with **Connect to Home**. Run Lanternfin Home on your computer and paste its complete sign-in link into the app. The app uses your own server's library, profiles, watch progress and web player. It saves the Home origin after sign-in and WebKit keeps the device cookie. **Connections → Manage Home connection → Forget this Home** clears the app's saved Home web data.

**Open standalone player** accepts an M3U/M3U8 URL or an Xtream account that provides an M3U Plus export. Search the playlist, choose a group and open a stream in Apple's player. Supported codecs, caption tracks and AirPlay depend on the stream and device. Standalone mode saves the source credentials in the device-only Keychain. **Edit source → Forget saved playlist** removes them. It does not sync standalone progress to Home. Use HTTPS for internet providers. HTTP is available for supported private network addresses and local names.

## Build and run

On a Mac with Xcode 16 or newer, install XcodeGen with `brew install xcodegen`. From the `apple` directory run `xcodegen generate` and open `Lanternfin.xcodeproj`. Select the Lanternfin scheme and an iPhone or iPad simulator running iOS 18.4 or newer, then press Run. The simulator minimum works around a [WebKit loading issue in the iOS 18.5 runtime](https://bugs.webkit.org/show_bug.cgi?id=293831). Physical devices target iOS 17 or newer. XcodeGen generates only the local project from the checked-in specification.

For your own physical device, choose a signing team under **Signing & Capabilities** and select your connected device. Community publishers should set their own bundle identifier in `project.yml`. TestFlight distribution requires your own Apple Developer account and signed archive. The GitHub workflow builds an unsigned device target, provides a Simulator app, and runs the two connection flows against local fixtures. Simulator artifacts run on a Mac with a compatible Xcode simulator.

This app is part of the GPL-3.0-or-later Lanternfin fork of Extreme InfiniTV by Ludovico Ferrara / InfiniteL8p and contributors. See the repository LICENSE.
