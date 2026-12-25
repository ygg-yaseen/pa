import Cocoa
import UserNotifications
import WebKit

/// PA's reminders as notifications. PA's pages hand over the next ones (base/web/native.js) and macOS keeps them,
/// so they also arrive while PA is closed.
@MainActor
final class Notices: NSObject, UNUserNotificationCenterDelegate, WKScriptMessageHandlerWithReply {
  private struct Notice: Decodable { let key, title, text, path: String; let at: Double; let call: String? }
  /// Those that are not on the list: put off for a while, or to try it out.
  private static let extra = "extra "

  private let center = UNUserNotificationCenter.current()
  private let show: (String) -> Void
  private var last: Task<Void, Never>?

  /// `show` opens a page of PA, such as "/planner/today".
  init(show: @escaping (String) -> Void) {
    self.show = show
    super.init()
    let join = UNNotificationAction(identifier: "join", title: "Join")
    let later = UNNotificationAction(identifier: "later", title: "Remind Me in 10 Minutes")
    center.setNotificationCategories([
      UNNotificationCategory(identifier: "plain", actions: [later], intentIdentifiers: []),
      UNNotificationCategory(identifier: "call", actions: [join, later], intentIdentifiers: []),
    ])
    center.delegate = self
  }

  // MARK: From PA's pages

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "localhost", let asked = message.body as? [String: String] else {
      return (nil, "Only PA's own pages can ask this.")
    }
    do {
      let list = try asked["list"].map { try JSONDecoder().decode([Notice].self, from: Data($0.utf8)) } ?? []
      switch asked["do"] {
      case "allow": _ = try await center.requestAuthorization(options: [.alert, .sound])
      case "settings": NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(Bundle.main.bundleIdentifier!)")!)
      case "add": for notice in list { try await center.add(Self.request(notice, key: Self.extra + notice.key)) }
      case "remind": await inTurn { await self.remind(list) }
      case "forget": await inTurn { self.center.removeAllPendingNotificationRequests(); self.center.removeAllDeliveredNotifications() }
      default: break
      }
    } catch { return (nil, error.localizedDescription) }
    return switch await center.notificationSettings().authorizationStatus {
    case .notDetermined: ("ask", nil)
    case .denied: ("off", nil)
    default: ("on", nil)
    }
  }

  /// One list after the other, so that the newest is the one that stays.
  private func inTurn(_ work: @escaping @MainActor () async -> Void) async {
    let before = last
    let mine = Task { await before?.value; await work() }
    last = mine
    await mine.value
  }

  private func remind(_ list: [Notice]) async {
    let keys = Set(list.map(\.key))
    let gone = await center.pendingNotificationRequests().map(\.identifier).filter { !keys.contains($0) && !$0.hasPrefix(Self.extra) }
    center.removePendingNotificationRequests(withIdentifiers: gone)
    for notice in list { try? await center.add(Self.request(notice, key: notice.key)) } // the same key takes the place of the old one
  }

  private static func request(_ notice: Notice, key: String) -> UNNotificationRequest {
    let content = UNMutableNotificationContent()
    content.title = notice.title
    content.body = notice.text
    content.sound = .default
    content.categoryIdentifier = notice.call == nil ? "plain" : "call"
    content.userInfo = ["path": notice.path, "call": notice.call ?? ""]
    return after(notice.at / 1000 - Date().timeIntervalSince1970, content, key: key)
  }
  private static func after(_ seconds: Double, _ content: UNNotificationContent, key: String) -> UNNotificationRequest {
    UNNotificationRequest(identifier: key, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false))
  }

  // MARK: From macOS

  /// Also while PA is in front.
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                          withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list, .sound])
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                          withCompletionHandler done: @escaping () -> Void) {
    Task { @MainActor in
      if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
        show(response.notification.request.content.userInfo["path"] as? String ?? "/")
      } else { await Self.press(response) }
      done()
    }
  }
  /// The buttons of a notification.
  static func press(_ response: UNNotificationResponse) async {
    let request = response.notification.request
    switch response.actionIdentifier {
    case "join":
      if let link = request.content.userInfo["call"] as? String, let url = URL(string: link), ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    case "later":
      let key = request.identifier.hasPrefix(extra) ? request.identifier : extra + request.identifier
      try? await UNUserNotificationCenter.current().add(after(600, request.content, key: key))
    default: break
    }
  }
}
