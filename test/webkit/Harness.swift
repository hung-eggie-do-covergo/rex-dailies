// A WKWebView on a simulated iPad with WebKit's own made-up microphone. Loads URL, then runs the script in JS.
import UIKit
import WebKit

let args = ProcessInfo.processInfo.environment
@main final class App: UIResponder, UIApplicationDelegate {
    func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: s.role); c.delegateClass = Scene.self; return c
    }
}
final class Scene: UIResponder, UIWindowSceneDelegate, WKUIDelegate, WKNavigationDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo s: UISceneSession, options: UIScene.ConnectionOptions) {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.preferences.setValue(true, forKey: "mockCaptureDevicesEnabled")
        let w = WKWebView(frame: .zero, configuration: c), page = UIViewController()
        w.uiDelegate = self; w.navigationDelegate = self
        w.perform(NSSelectorFromString("_setPageMuted:"), with: 1)
        page.view = w
        window = UIWindow(windowScene: scene as! UIWindowScene); window!.rootViewController = page; window!.makeKeyAndVisible()
        w.load(URLRequest(url: URL(string: args["URL"]!)!))
    }
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) { decisionHandler(.grant) }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        w.callAsyncJavaScript(args["JS"]!, arguments: [:], in: nil, in: .page) { r in print("RESULT", r); fflush(stdout) }
    }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { print("FAIL", e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { print("FAIL", e) }
}
