import AVKit
import SwiftUI
import WebKit

@main
struct LanternfinApp: App {
    var body: some Scene { WindowGroup { Shell().tint(Color(red: 89/255, green: 219/255, blue: 195/255)).preferredColorScheme(.dark) } }
}

private enum Page { case welcome, connect, standalone, library, home }

private struct Shell: View {
    @AppStorage("homeOrigin") private var savedHome = ""
    @AppStorage("lastMode") private var lastMode = ""
    @State private var page = Page.welcome
    @State private var started = false
    @State private var homeText = ""
    @State private var homeURL: URL?
    @State private var account = Account()
    @State private var streams: [Stream] = []
    @State private var selection: Stream?
    @State private var search = ""
    @State private var group = ""
    @State private var issue = ""
    @State private var busy = false
    @State private var task: Task<Void, Never>?
    @State private var loadID = UUID()
    @State private var forgetHome = false
    private let ink = Color(red: 0.055, green: 0.10, blue: 0.14)

    var body: some View {
        NavigationStack {
            Group {
                switch page {
                case .welcome: welcome
                case .connect: homeForm
                case .standalone: accountForm
                case .library: library
                case .home:
                    if let url = homeURL, issue.isEmpty {
                        HomeView(start: url, onReady: { base in
                            if page == .home && homeURL == url { savedHome = base.absoluteString; lastMode = "home" }
                        }, onError: { message in if page == .home && homeURL == url { issue = message } }).id(url)
                    } else {
                        ContentUnavailableView { Label("Home unavailable", systemImage: "house") }
                        description: { Text(issue) }
                        actions: { Button("Open connection settings") { go(.connect) } }
                    }
                }
            }
            .navigationTitle(page == .library ? "Library" : page == .home ? "Lanternfin Home" : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if page != .welcome {
                    ToolbarItem(placement: .topBarLeading) { Button("Connections", systemImage: "rectangle.connected.to.line.below") { go(.welcome) } }
                }
            }
        }
        .task {
            guard !started else { return }; started = true
            if let saved = Vault.read() { account = saved }
            if lastMode == "home", let url = try? address(savedHome) { openHome(url) }
            else if lastMode == "standalone", !account.location.isEmpty { load() }
        }
        .sheet(item: $selection) { item in MovieView(stream: item) }
        .onOpenURL { link in
            guard link.scheme == "lanternfin", link.host == "approve-tv",
                  link.path.range(of: "^/[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { return }
            guard let base = try? address(savedHome) else { go(.connect); return }
            selection = nil
            openHome(base.appendingPathComponent("_home/tv").appendingPathComponent(link.lastPathComponent))
        }
        .confirmationDialog("Forget this Home and remove its saved web data from this app?", isPresented: $forgetHome) {
            Button("Forget Home", role: .destructive) {
                go(.welcome); homeURL = nil; savedHome = ""; homeText = ""; lastMode = ""; busy = true
                WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { busy = false }
            }
        }
    }

    func go(_ target: Page) {
        task?.cancel(); loadID = UUID(); task = nil; busy = false; issue = ""; page = target
        if target == .connect { homeText = savedHome }
    }
    func openHome(_ url: URL) { go(.home); homeURL = url; homeText = "" }

    var welcome: some View {
        ZStack {
            LinearGradient(colors: [ink, Color(red: 0.065, green: 0.18, blue: 0.19)], startPoint: .bottomLeading, endPoint: .topTrailing).ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Image(systemName: "play.rectangle.fill").font(.system(size: 48)).foregroundStyle(.mint)
                    Text("Lanternfin").font(.system(size: 44, weight: .bold))
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Lanternfin Home").font(.title2.bold())
                        Text("Use your household’s sources, profiles, and watch progress.").foregroundStyle(.secondary)
                        Button(savedHome.isEmpty ? "Connect to Home" : "Open Home") {
                            if let url = try? address(savedHome) { openHome(url) } else { go(.connect) }
                        }.buttonStyle(.borderedProminent)
                        if !savedHome.isEmpty { Button("Manage Home connection") { go(.connect) } }
                    }.card()
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Standalone player").font(.title2.bold())
                        Text("Open your own playlist directly on this device.").foregroundStyle(.secondary)
                        Button("Open standalone player") { if account.location.isEmpty { go(.standalone) } else { load() } }.buttonStyle(.bordered)
                    }.card()
                }.padding(24).frame(maxWidth: 540)
            }
        }.disabled(busy)
    }

    var homeForm: some View {
        Form {
            Section {
                TextField("Home address or full sign-in link", text: $homeText).addressInput()
                Button("Open connection") {
                    do { openHome(try address(homeText)) } catch { issue = error.localizedDescription }
                }
                if !savedHome.isEmpty { Button("Forget this Home", role: .destructive) { forgetHome = true } }
            } header: { Text("Connect to your Home") } footer: { Text("On your Home computer, run start.bat or ./start.sh. Paste its sign-in link here. On the same Wi-Fi you can also enter its local address and pairing code.") }
            if !issue.isEmpty { Text(issue).foregroundStyle(.orange) }
        }
    }

    var accountForm: some View {
        Form {
            Section {
                Picker("Source", selection: $account.kind) { ForEach(Account.Kind.allCases, id: \.self) { Text($0.rawValue) } }.pickerStyle(.segmented)
                TextField(account.kind == .playlist ? "Playlist URL" : "Xtream server URL", text: $account.location).addressInput()
                if account.kind == .xtream {
                    TextField("Username", text: $account.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Password", text: $account.password)
                }
                Button("Open playlist") { load() }.disabled(busy)
                if busy { ProgressView("Loading playlist") }
            } header: { Text("Standalone source") } footer: { Text("The account is saved in this device’s Keychain after the playlist opens. Xtream uses the provider’s M3U export.") }
            if !issue.isEmpty { Text(issue).foregroundStyle(.orange) }
            if Vault.read() != nil { Button("Forget saved playlist", role: .destructive) {
                do { try Vault.forget(); account = Account(); streams = []; lastMode = ""; go(.welcome) }
                catch { issue = error.localizedDescription }
            } }
        }
    }

    func load() {
        go(.standalone)
        let id = loadID, source = account
        busy = true
        task = Task {
            do {
                let list = try await Catalog.load(source)
                guard id == loadID && !Task.isCancelled else { return }
                try Vault.save(source)
                streams = list; group = ""; search = ""; busy = false; lastMode = "standalone"; page = .library
            } catch {
                guard id == loadID && !Task.isCancelled else { return }
                busy = false; issue = (error as? InputError)?.localizedDescription ?? InputError.unavailable.localizedDescription
            }
        }
    }
    var library: some View {
        let filtered = streams.filter { (group.isEmpty || $0.group == group) && (search.isEmpty || $0.title.localizedCaseInsensitiveContains(search)) }
        return List {
            Section {
                Picker("Group", selection: $group) {
                    Text("All groups").tag("")
                    ForEach(Set(streams.map(\.group).filter { !$0.isEmpty }).sorted(), id: \.self) { Text($0).tag($0) }
                }
                Button("Edit source") { go(.standalone) }
            }
            if filtered.isEmpty { Text("No matching streams").foregroundStyle(.secondary) }
            ForEach(filtered) { item in
                Button { selection = item } label: {
                    VStack(alignment: .leading) { Text(item.title).foregroundStyle(.primary); if !item.group.isEmpty { Text(item.group).font(.caption).foregroundStyle(.secondary) } }
                }
            }
        }.searchable(text: $search, prompt: "Find a stream")
    }
}

private extension View {
    func addressInput() -> some View { keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled() }
    func card() -> some View { padding(22).frame(maxWidth: .infinity, alignment: .leading).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 20)) }
}

private struct MovieView: View {
    let stream: Stream
    @State private var player = AVPlayer()
    @State private var failure = false
    @Environment(\.dismiss) var dismiss
    var body: some View {
        NavigationStack {
            VideoPlayer(player: player).overlay { if failure { ContentUnavailableView("Playback unavailable", systemImage: "video.slash", description: Text("Check provider access and whether the stream uses an Apple-supported format.")) } }
                .navigationTitle(stream.title).navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Done") { dismiss() } }
        }.task {
            let item = AVPlayerItem(url: stream.url)
            player.replaceCurrentItem(with: item); player.play()
            while !Task.isCancelled {
                if item.status == .failed { failure = true; break }
                do { try await Task.sleep(for: .seconds(1)) } catch { break }
            }
        }.onDisappear { player.pause(); player.replaceCurrentItem(with: nil) }
    }
}
