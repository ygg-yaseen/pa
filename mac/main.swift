import Cocoa

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate // held weakly, so it is kept here while the app runs
  withExtendedLifetime(delegate) { app.run() }
}
