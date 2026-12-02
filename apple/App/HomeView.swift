import SwiftUI
import WebKit

struct HomeView: UIViewRepresentable {
    let start: URL
    let onReady: (URL) -> Void
    let onError: (String) -> Void

    func makeCoordinator() -> Delegate { Delegate(self) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.allowsAirPlayForMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        view.load(URLRequest(url: start))
        return view
    }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
    final class Delegate: NSObject, WKNavigationDelegate {
        let parent: HomeView
        init(_ parent: HomeView) { self.parent = parent }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard action.targetFrame?.isMainFrame == false || (action.request.url.flatMap(origin) == origin(parent.start) && action.targetFrame != nil) else {
                decisionHandler(.cancel); return
            }
            decisionHandler(.allow)
        }
        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
                parent.onError(http.statusCode == 404 ? "This Home needs a current sign-in link. Paste the complete link from its owner." : "Home could not open this page.")
                decisionHandler(.cancel)
            } else { decisionHandler(.allow) }
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard let url = webView.url, let base = origin(url), base == origin(parent.start) else { return }
            webView.callAsyncJavaScript("const r = await fetch('/_home/viewers'); return r.ok && Array.isArray((await r.json()).viewers)", arguments: [:], in: nil, in: .page) { result in
                if case let .success(value) = result, value as? Bool == true { self.parent.onReady(base) }
            }
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { parent.onError("Home could not be reached. Check its address and your network.") }
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    }
}
