// Draws PA's logo on the macOS icon shape. After changing the logo, from the project's folder:
//   swift mac/icon/draw.swift base/web/public/icon.svg mac/AppIcon.icns
import AppKit

let logo = NSImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let set = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).iconset")
try! FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)

// Only 128 pixels and up: macOS puts a grey frame around smaller drawings, and shrinks these well by itself.
for (name, size) in [("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
  let picture = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                                 hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  let drawing = NSGraphicsContext(bitmapImageRep: picture)!, u = CGFloat(size) / 1024
  NSGraphicsContext.current = drawing
  drawing.imageInterpolation = .high
  let body = NSRect(x: 100 * u, y: 100 * u, width: 824 * u, height: 824 * u)
  drawing.cgContext.setShadow(offset: CGSize(width: 0, height: -10 * u), blur: 20 * u, color: NSColor.black.withAlphaComponent(0.28).cgColor)
  drawing.cgContext.beginTransparencyLayer(auxiliaryInfo: nil)
  NSBezierPath(roundedRect: body, xRadius: 185 * u, yRadius: 185 * u).addClip()
  logo.draw(in: body.insetBy(dx: -4 * u, dy: -4 * u))
  drawing.cgContext.endTransparencyLayer()
  try! picture.representation(using: .png, properties: [:])!.write(to: set.appendingPathComponent("icon_\(name).png"))
}

let pack = Process()
pack.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
pack.arguments = ["-c", "icns", set.path, "-o", CommandLine.arguments[2]]
try! pack.run()
pack.waitUntilExit()
try! FileManager.default.removeItem(at: set)
exit(pack.terminationStatus)
