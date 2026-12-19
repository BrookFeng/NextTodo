import Capacitor
import UIKit
import WebKit

/// The page, with the app's own plugin.
class MainViewController: CAPBridgeViewController {
    /// The one shown, to load again for local mode's new address. On the main thread.
    static weak var shown: MainViewController?

    /// The launch screen as the system shows it, over the page until the page has its own up, which goes on from it
    /// (docs/ui.md#启动画面): the system takes its own away as the app first draws, before the page has.
    private var launchCover: UIView?

    /// Before the page loads.
    override func capacitorDidLoad() {
        Self.shown = self
        bridge?.registerPluginInstance(NextTodoPlugin())
        Opening.loaded()
        let cover = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()!.view!
        cover.frame = view.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(cover)
        launchCover = cover
    }

    /// The page's launch screen is up: the system's fades into it.
    fileprivate func launched() {
        guard let cover = launchCover else { return }
        launchCover = nil
        UIView.animate(withDuration: 0.15, animations: { cover.alpha = 0 }, completion: { _ in cover.removeFromSuperview() })
    }

    /// Capacitor takes the messages to the app from any frame: only the page's own reach it, not a plugin's
    /// (docs/design/plugins/runtime.md).
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let webView = super.webView(with: frame, configuration: configuration)
        let messages = configuration.userContentController
        messages.removeScriptMessageHandler(forName: MainFrameOnly.name)
        messages.add(MainFrameOnly(webView), name: MainFrameOnly.name)
        messages.add(LaunchHeard(self), name: LaunchHeard.name)
        return webView
    }
}

/// Hands Capacitor's handler, the web view's navigation delegate, the messages of the main frame.
private final class MainFrameOnly: NSObject, WKScriptMessageHandler {
    static let name = "bridge"
    private weak var webView: WKWebView?

    init(_ webView: WKWebView) {
        self.webView = webView
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let capacitor = webView?.navigationDelegate as? WKScriptMessageHandler else { return }
        capacitor.userContentController(controller, didReceive: message)
    }
}

/// What the page's launch screen says it is up with, from the main frame alone.
private final class LaunchHeard: NSObject, WKScriptMessageHandler {
    static let name = "nextTodoLaunch"
    private weak var page: MainViewController?

    init(_ page: MainViewController) {
        self.page = page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.frameInfo.isMainFrame { page?.launched() }
    }
}

/// What a notification opens in the page, `nexttodo://task/<id>`, `nexttodo://home` or a plugin's page, as Capacitor's
/// `appUrlOpen`, which the page listens for; held until the bridge has loaded, should the tap have
/// started the app. On the main thread.
enum Opening {
    private static var loadedYet = false
    private static var pending: URL?

    static func open(_ url: URL) {
        DispatchQueue.main.async {
            if loadedYet { post(url) } else { pending = url }
        }
    }

    static func loaded() {
        loadedYet = true
        if let url = pending { post(url) }
        pending = nil
    }

    /// The App plugin keeps it until the page listens.
    private static func post(_ url: URL) {
        NotificationCenter.default.post(name: .capacitorOpenURL, object: ["url": url, "options": [:]])
    }
}
