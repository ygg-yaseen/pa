import Cocoa
import UserNotifications
import WebKit

/// PA in a window of its own. Opening the app starts PA's server, and PostgreSQL if it is not running.
/// The server stops when the app ends, however it ends, because its input closes (PA_EXIT_WITH_PARENT).
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  struct Problem: LocalizedError { let errorDescription: String? }

  let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
                        styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
  let web = WKWebView()
  private let message = NSTextField(wrappingLabelWithString: "")
  private let spinner = NSProgressIndicator()
  private let retry = NSButton(title: "Try Again", target: nil, action: #selector(start))
  private lazy var cover = NSStackView(views: [NSImageView(image: NSApp.applicationIconImage), message, spinner, retry])
  private var starting = false
  private var server: (process: Process, port: Int, since: Date)?
  /// Where PA's pages come from: http://localhost:<port>
  private var port = 0
  private var fetched: URL?
  private var notices: Notices?
  /// The page of a reminder that was clicked, until PA can show it.
  private var asked: String?

  // MARK: Window

  func applicationDidFinishLaunching(_ notification: Notification) {
    // macOS also starts PA for a button on a reminder. That needs no window.
    if let pressed = notification.userInfo?[NSApplication.launchUserNotificationUserInfoKey] as? UNNotificationResponse,
       pressed.actionIdentifier != UNNotificationDefaultActionIdentifier {
      Task { await Notices.press(pressed); NSApp.terminate(nil) }
      return
    }
    let notices = Notices(show: { [weak self] in self?.show($0) })
    self.notices = notices
    web.configuration.userContentController.addScriptMessageHandler(notices, contentWorld: .page, name: "pa")

    NSApp.mainMenu = menu()
    message.alignment = .center
    message.preferredMaxLayoutWidth = 420
    spinner.style = .spinning
    spinner.controlSize = .small
    cover.orientation = .vertical
    cover.spacing = 14

    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true

    let content = window.contentView!
    for view in [web, cover] {
      view.translatesAutoresizingMaskIntoConstraints = false
      content.addSubview(view)
    }
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: content.topAnchor), web.bottomAnchor.constraint(equalTo: content.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: content.leadingAnchor), web.trailingAnchor.constraint(equalTo: content.trailingAnchor),
      cover.centerXAnchor.constraint(equalTo: content.centerXAnchor), cover.centerYAnchor.constraint(equalTo: content.centerYAnchor),
    ])

    window.title = "PA"
    window.contentMinSize = NSSize(width: 400, height: 560)
    window.tabbingMode = .disallowed
    window.isReleasedWhenClosed = false
    window.center()
    window.setFrameAutosaveName("PA") // reopens where it was left
    window.makeKeyAndOrderFront(nil)
    start()
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
  func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

  /// Covers the page with a message, and a button to try again unless PA is still busy.
  private func say(_ text: String, busy: Bool = false) {
    message.stringValue = text
    spinner.isHidden = !busy
    if busy { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    retry.isHidden = busy
    cover.isHidden = false
    web.isHidden = true
  }

  // MARK: Server

  @objc func start() {
    guard !starting else { return }
    starting = true
    say("Starting PA…", busy: true)
    Task {
      do {
        // After a restart, go back to the page that was open.
        var page = URLComponents(url: web.url ?? URL(string: "http://localhost/")!, resolvingAgainstBaseURL: false)!
        port = try await launch()
        page.port = port
        web.load(URLRequest(url: page.url!))
      } catch { say(error.localizedDescription) }
      starting = false
    }
  }

  /// Starts the server, unless it is running already, and returns its port once it answers.
  private func launch() async throws -> Int {
    if let server, server.process.isRunning { return server.port }
    let places = [Bundle.main.object(forInfoDictionaryKey: "PAPython") as? String, "/opt/homebrew/bin/python3.15", "/usr/local/bin/python3.15"]
    guard let python = places.compactMap({ $0 }).first(where: FileManager.default.isExecutableFile) else {
      throw Problem(errorDescription: "PA needs Python 3.15, which is not on this Mac any more. Install it from python.org, then try again.")
    }
    if !answers(5432), let postgres = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.postgresapp.Postgres2") {
      say("Starting PostgreSQL…", busy: true)
      let quietly = NSWorkspace.OpenConfiguration()
      quietly.activates = false
      quietly.hides = true
      _ = try? await NSWorkspace.shared.openApplication(at: postgres, configuration: quietly)
      for _ in 0..<40 where !answers(5432) { try await Task.sleep(for: .milliseconds(500)) }
      say("Starting PA…", busy: true)
    }
    // The first port is nearly always free, and keeping to it keeps PA's own settings, such as dark mode.
    guard let port = (4410...4419).first(where: { !answers($0) }) else {
      throw Problem(errorDescription: "PA could not find a free port (4410 to 4419).")
    }

    let files = Bundle.main.resourceURL!.appendingPathComponent("pa")
    let log = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/PA.log")
    FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600])
    let output = try FileHandle(forWritingTo: log)
    let process = Process()
    process.executableURL = URL(fileURLWithPath: python)
    // -I and -S: only what is in the app gets loaded, whatever else this Mac has for Python. -B: nothing is written into the app.
    process.arguments = ["-I", "-S", "-B", files.appendingPathComponent("start.py").path]
    process.currentDirectoryURL = files
    process.environment = ProcessInfo.processInfo.environment
      .merging(["PA_HOST": "localhost", "PA_PORT": "\(port)", "PA_EXIT_WITH_PARENT": "1"]) { $1 }
    process.standardInput = Pipe()
    process.standardOutput = output
    process.standardError = output
    process.terminationHandler = { ended in Task { @MainActor in self.stopped(ended) } }
    try process.run()

    let began = Date()
    let status = URLRequest(url: URL(string: "http://localhost:\(port)/api/status")!, cachePolicy: .reloadIgnoringLocalCacheData)
    while process.isRunning {
      if let (_, reply) = try? await URLSession.shared.data(for: status), (reply as? HTTPURLResponse)?.statusCode == 200 {
        server = (process, port, Date())
        return port
      }
      if Date().timeIntervalSince(began) > 2 { say("Starting PA…\n\nIf Postgres asks whether PA may connect, click OK.", busy: true) }
      try await Task.sleep(for: .milliseconds(100))
    }
    throw Problem(errorDescription: reason(try? String(contentsOf: log, encoding: .utf8)))
  }

  /// The server says why it stopped in its log: in the first line, or in the last one of an error report by Python.
  /// The two usual causes get plain advice.
  private func reason(_ log: String?) -> String {
    if log?.contains("\"trust\" authentication") == true {
      return "Postgres did not let PA connect.\n\nOpen the Postgres app, go to its Settings, set PA to “Allow”, then try again."
    }
    if !answers(5432) { return "PostgreSQL is not running.\n\nOpen the Postgres app, then try again." }
    let lines = log?.split(separator: "\n") ?? []
    let why = lines.first?.hasPrefix("Traceback") == true ? lines.last : lines.first
    return "PA could not start.\n\n\(why ?? "It gave no reason.")"
  }

  /// A server that stops while PA is open is started again, unless it only just started.
  private func stopped(_ process: Process) {
    guard let last = server, last.process === process else { return }
    server = nil
    if Date().timeIntervalSince(last.since) > 5 { start() } else { say("PA stopped unexpectedly.") }
  }

  /// Whether somebody answers on this port. "localhost" has two addresses, 127.0.0.1 and ::1, and one is enough.
  private func answers(_ port: Int) -> Bool {
    var kind = addrinfo(), first: UnsafeMutablePointer<addrinfo>?
    kind.ai_socktype = SOCK_STREAM
    guard getaddrinfo("localhost", "\(port)", &kind, &first) == 0, let first else { return false }
    defer { freeaddrinfo(first) }
    return sequence(first: first, next: { $0.pointee.ai_next }).contains {
      let s = socket($0.pointee.ai_family, SOCK_STREAM, 0)
      defer { close(s) }
      return connect(s, $0.pointee.ai_addr, $0.pointee.ai_addrlen) == 0
    }
  }

  // MARK: Page

  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    cover.isHidden = true
    web.isHidden = false
    window.makeFirstResponder(web)
    showAsked()
  }
  private func show(_ page: String) {
    asked = page
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
    showAsked()
  }
  private func showAsked() {
    guard let page = asked, !web.isHidden else { return }
    asked = nil
    web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('pa-open', { detail: page }))", arguments: ["page": page], in: nil, in: .page)
  }
  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    // Not failures: a newer page took over, or the "page" turned out to be a download.
    if ![NSURLErrorCancelled, 102].contains((error as NSError).code) { say("PA could not be opened.\n\n\(error.localizedDescription)") }
  }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

  /// Only PA's own pages open here. Any other link goes to the browser, also one to another server on this Mac.
  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    if action.shouldPerformDownload { return .download }
    guard let url = action.request.url else { return .cancel }
    if url.scheme == "http", url.host == "localhost", url.port == port { return .allow }
    if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    return .cancel
  }
  func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    response.canShowMIMEType ? .allow : .download
  }
  func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
               windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url, ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    return nil
  }

  /// Choosing a file, for the Excel import.
  func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
  }

  /// Saving a file, for the transactions export. It is fetched first, because the page keeps it for a moment only.
  func webView(_ view: WKWebView, navigationAction action: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ view: WKWebView, navigationResponse response: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String) async -> URL? {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    fetched = folder.appendingPathComponent(name)
    return fetched
  }
  func downloadDidFinish(_ download: WKDownload) {
    guard let file = fetched else { return }
    let panel = NSSavePanel()
    panel.nameFieldStringValue = file.lastPathComponent
    Task {
      if await panel.beginSheetModal(for: window) == .OK, let url = panel.url {
        do { try Data(contentsOf: file).write(to: url) } catch { await NSAlert(error: error).beginSheetModal(for: window) }
      }
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
  }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    NSAlert(error: error).beginSheetModal(for: window)
  }

  // MARK: Menu

  @objc func reload() { if web.isHidden { start() } else { web.reload() } }
  @objc func back() { web.goBack() }
  @objc func forward() { web.goForward() }
  @objc func actualSize() { web.pageZoom = 1 }
  @objc func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
  @objc func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.5) }

  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
      let holder = NSMenuItem()
      holder.submenu = NSMenu(title: title)
      items.forEach { holder.submenu!.addItem($0) }
      bar.addItem(holder)
    }
    func item(_ title: String, _ action: Selector, _ key: String = "", _ keys: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = keys
      return item
    }
    add("PA", [
      item("About PA", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
      item("Hide PA", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
      item("Quit PA", #selector(NSApplication.terminate(_:)), "q"),
    ])
    add("Edit", [
      item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    let zoomWithoutShift = item("Zoom In", #selector(zoomIn), "=")
    zoomWithoutShift.isHidden = true
    zoomWithoutShift.allowsKeyEquivalentWhenHidden = true
    add("View", [
      item("Back", #selector(back), "["), item("Forward", #selector(forward), "]"),
      item("Reload", #selector(reload), "r"), .separator(),
      item("Actual Size", #selector(actualSize), "0"), item("Zoom In", #selector(zoomIn), "+"), zoomWithoutShift,
      item("Zoom Out", #selector(zoomOut), "-"), .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    add("Window", [
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    return bar
  }
}
