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
    private let ink = Color(red: 16/255, green: 21/255, blue: 39/255)
    private let surface = Color(red: 25/255, green: 33/255, blue: 57/255)
    private let accent = Color(red: 89/255, green: 219/255, blue: 195/255)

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
            LinearGradient(colors: [ink, Color(red: 0.15, green: 0.19, blue: 0.34)], startPoint: .bottomLeading, endPoint: .topTrailing).ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(spacing: 12) {
                        Image(systemName: "play.rectangle.fill").foregroundStyle(accent)
                        Text("Lanternfin").fontWeight(.semibold)
                    }.font(.largeTitle).padding(.vertical, 10)
                    VStack(alignment: .leading, spacing: 14) {
                        Label("Lanternfin Home", systemImage: "house.fill").font(.title2.bold())
                        Text("Use your household’s sources, profiles, and watch progress.").foregroundStyle(.secondary)
                        Button {
                            if let url = try? address(savedHome) { openHome(url) } else { go(.connect) }
                        } label: {
                            Text(savedHome.isEmpty ? "Connect to Home" : "Open Home")
                                .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 30)
                        }.buttonStyle(.borderedProminent).tint(accent).foregroundStyle(ink)
                        if !savedHome.isEmpty { Button("Manage Home connection") { go(.connect) } }
                    }.card().overlay(RoundedRectangle(cornerRadius: 20).stroke(accent.opacity(0.5)))
                    VStack(alignment: .leading, spacing: 10) {
                        Label("Standalone player", systemImage: "play.tv").font(.title2.bold())
                        Text("Open your own playlist directly on this device.").foregroundStyle(.secondary)
                        Button {
                            if account.location.isEmpty { go(.standalone) } else { load() }
                        } label: {
                            Text("Open standalone player").fontWeight(.medium).frame(maxWidth: .infinity, minHeight: 30)
                        }.buttonStyle(.bordered)
                    }.card()
                }.padding(20).frame(maxWidth: 560).frame(maxWidth: .infinity)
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
        }.scrollContentBackground(.hidden).background(ink.ignoresSafeArea())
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
        }.scrollContentBackground(.hidden).background(ink.ignoresSafeArea())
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
        let groups = Set(streams.map(\.group).filter { !$0.isEmpty }).sorted()
        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !groups.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 8) {
                            ForEach([""] + groups, id: \.self) { name in
                                Button { group = name } label: {
                                    Text(name.isEmpty ? "All groups" : name)
                                        .lineLimit(1).padding(.horizontal, 18).frame(minHeight: 44)
                                        .foregroundStyle(name == group ? ink : Color.white)
                                        .background(name == group ? accent : surface, in: Capsule())
                                }.accessibilityAddTraits(name == group ? .isSelected : [])
                            }
                        }
                    }
                }
                HStack {
                    Text(filtered.count == 1 ? "1 stream" : "\(filtered.count) streams").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    Spacer()
                    Button("Edit source") { go(.standalone) }.frame(minHeight: 44)
                }
                if filtered.isEmpty {
                    ContentUnavailableView("No matching streams", systemImage: "magnifyingglass", description: Text("Try another group or a shorter search."))
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 12)], spacing: 10) {
                    ForEach(filtered) { item in
                        Button { selection = item } label: {
                            HStack(spacing: 12) {
                                Text(String(item.title.prefix(2)).uppercased()).font(.headline)
                                    .lineLimit(1).minimumScaleFactor(0.6)
                                    .frame(width: 46, height: 46).foregroundStyle(accent)
                                    .background(accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 13))
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.title).font(.headline).foregroundStyle(.primary).lineLimit(2)
                                    if !item.group.isEmpty {
                                        Text(item.group).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "play.fill").font(.subheadline).foregroundStyle(accent).accessibilityHidden(true)
                            }
                            .multilineTextAlignment(.leading).padding(14)
                            .frame(maxWidth: .infinity, minHeight: 80, alignment: .leading)
                            .background(surface, in: RoundedRectangle(cornerRadius: 18))
                        }.buttonStyle(.plain)
                    }
                }
            }.padding(16)
        }
        .background(ink.ignoresSafeArea())
        .searchable(text: $search, prompt: "Find a stream")
        .scrollDismissesKeyboard(.interactively)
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
