import UIKit
import WebKit
import StoreKit

class ViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
  let defaults = UserDefaults(suiteName: "group.ochenjoshua.company.chapchap")

  var window: UIWindow
  var webView: WKWebView?

  var prevUrl: URL?
  var starterPackUrl: URL?

  private var appBaseURL: URL? {
    guard
      let value = Bundle.main.object(forInfoDictionaryKey: "ChapChapAppBaseURL") as? String,
      let url = URL(string: value),
      ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
      url.host() != nil
    else {
      return nil
    }
    return url
  }

  private var splashURL: URL? {
    guard let appBaseURL = appBaseURL,
          var components = URLComponents(url: appBaseURL, resolvingAgainstBaseURL: false) else {
      return nil
    }
    components.path = "/"
    components.queryItems = [
      URLQueryItem(name: "splash", value: "true"),
      URLQueryItem(name: "clip", value: "true"),
    ]
    return components.url
  }

  init(window: UIWindow) {
    self.window = window
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()

    let contentController = WKUserContentController()
    contentController.add(self, name: "onMessage")
    let configuration = WKWebViewConfiguration()
    configuration.userContentController = contentController

    let webView = WKWebView(frame: self.view.bounds, configuration: configuration)
    webView.translatesAutoresizingMaskIntoConstraints = false
    webView.contentMode = .scaleToFill
    webView.navigationDelegate = self
    self.view.addSubview(webView)
    // Follow the root view so the page resizes with iPad rotation and Stage Manager.
    NSLayoutConstraint.activate([
      webView.topAnchor.constraint(equalTo: self.view.topAnchor),
      webView.bottomAnchor.constraint(equalTo: self.view.bottomAnchor),
      webView.leadingAnchor.constraint(equalTo: self.view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: self.view.trailingAnchor),
    ])
    self.webView = webView
    if let splashURL = splashURL {
      self.webView?.load(URLRequest(url: splashURL))
    }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let response = message.body as? String,
          let data = response.data(using: .utf8),
          let payload = try? JSONDecoder().decode(WebViewActionPayload.self, from: data) else {
      return
    }

    switch payload.action {
    case .present:
      self.presentAppStoreOverlay()

      if let url = self.starterPackUrl {
        defaults?.setValue(url.absoluteString, forKey: "starterPackUri")
      }
    case .store:
      guard let keyToStoreAs = payload.keyToStoreAs, let jsonToStore = payload.jsonToStore else {
        return
      }

      self.defaults?.setValue(jsonToStore, forKey: keyToStoreAs)
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
    // Detect when we land on the right URL. This is incase of a short link opening the app clip
    guard let url = navigationAction.request.url else {
      return .allow
    }

    // Store the previous one to compare later, but only set starterPackUrl when we find the right one
    prevUrl = url
    // pathComponents starts with "/" as the first component, then each path name. so...
    // ["/", "start", "name", "rkey"]
    if isStarterPackUrl(url) {
      self.starterPackUrl = url
    }

    return .allow
  }

  func isStarterPackUrl(_ url: URL) -> Bool {
    guard let appBaseURL = appBaseURL,
          url.scheme?.lowercased() == appBaseURL.scheme?.lowercased(),
          url.host()?.lowercased() == appBaseURL.host()?.lowercased(),
          url.port == appBaseURL.port else {
      return false
    }

    return url.pathComponents.count == 4 &&
      (url.pathComponents[1] == "start" || url.pathComponents[1] == "starter-pack")
  }

  func handleURL(url: URL) {
    if isStarterPackUrl(url) {
      guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return
      }
      var queryItems = components.queryItems ?? []
      queryItems.removeAll { $0.name == "clip" }
      queryItems.append(URLQueryItem(name: "clip", value: "true"))
      components.queryItems = queryItems
      if let clipURL = components.url {
        self.webView?.load(URLRequest(url: clipURL))
      }
    } else if let splashURL = splashURL {
      self.webView?.load(URLRequest(url: splashURL))
    }
  }

  func presentAppStoreOverlay() {
    guard let windowScene = self.window.windowScene else {
      return
    }

    let configuration = SKOverlay.AppClipConfiguration(position: .bottomRaised)
    let overlay = SKOverlay(configuration: configuration)

    overlay.present(in: windowScene)
  }

  func getHost(_ url: URL?) -> String? {
    return url?.host()
  }

  func getQuery(_ url: URL?) -> String? {
    return url?.query()
  }

  func urlMatchesPrevious(_ url: URL?) -> Bool {
    return url?.query() == prevUrl?.query()
      && url?.host() == prevUrl?.host()
      && url?.query() == prevUrl?.query()
  }
}

struct WebViewActionPayload: Decodable {
  enum Action: String, Decodable {
    case present, store
  }

  let action: Action
  let keyToStoreAs: String?
  let jsonToStore: String?
}
