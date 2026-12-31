import AppKit

// Both overlays are click-through. The pointer must not inherit the pet's easing.
final class OverlayPanel: NSPanel {
  init(view: NSView, abovePet: Bool = false) {
    super.init(
      contentRect: view.bounds, styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered, defer: false)
    contentView = view
    isOpaque = false
    backgroundColor = .clear
    ignoresMouseEvents = true
    hasShadow = false
    hidesOnDeactivate = false
    animationBehavior = .none
    isReleasedWhenClosed = false
    level = NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue + (abovePet ? 2 : 1))
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .stationary]
  }
}

func drawPointerDot(
  in context: CGContext, at center: CGPoint, pressed: Bool = false, marker: Marker = Marker()
) {
  guard marker.kind != .native else { return }
  let rgb = marker.color
  let color = CGColor(
    red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
    blue: CGFloat(rgb & 255) / 255, alpha: 1)
  context.saveGState()
  defer { context.restoreGState() }
  context.translateBy(x: center.x, y: center.y)
  let r = marker.diameter / 2
  let path = CGMutablePath()
  func pad(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) {
    path.addEllipse(in: CGRect(x: (x - w / 2) * r, y: (y - h / 2) * r, width: w * r, height: h * r))
  }
  if marker.kind == .paw {
    pad(0, 0.18, 1.32, 1.18)
    for s: CGFloat in [-1, 1] {
      pad(0.45 * s, 0.52, 0.72, 0.72)
      pad(0.89 * s, -0.23, 0.51, 0.66)
      pad(0.34 * s, -0.77, 0.54, 0.74)
    }
  } else {
    pad(0, 0, 2, 2)
  }
  context.setStrokeColor(gray: 1, alpha: 1)
  context.setFillColor(gray: 1, alpha: 1)
  context.setLineWidth(4)
  context.addPath(path)
  context.drawPath(using: .fillStroke)
  context.setFillColor(color)
  if pressed { context.scaleBy(x: 0.75, y: 0.75) }
  context.addPath(path)
  context.fillPath()
}

private final class DotView: NSView {
  override var isFlipped: Bool { true }
  var marker = Marker() { didSet { if marker != oldValue { needsDisplay = true } } }
  var pressed = false {
    didSet { if oldValue != pressed { needsDisplay = true } }
  }
  override func draw(_ dirtyRect: NSRect) {
    guard let context = NSGraphicsContext.current?.cgContext else { return }
    context.clear(bounds)
    drawPointerDot(
      in: context, at: CGPoint(x: bounds.midX, y: bounds.midY), pressed: pressed, marker: marker)
  }
}

// WindowServer returns fresh NSCursor objects, including for standard cursors.
// Compare a small alpha mask, not object identity or a full multi-scale TIFF.
enum NativeCursor {
  case text, hand, capture, resize

  private typealias Reference = (kind: NativeCursor, mask: [UInt8])
  private static let beams = [NSCursor.iBeam, NSCursor.iBeamCursorForVerticalLayout]
  private static let hands = references(.hand, [NSCursor.pointingHand.image])
  private static let centred =
    references(.text, beams.map(\.image)) + references(.capture, captureImages)
    + references(.resize, resizeCursors.map(\.image))

  // Arrows for window edges and corners, then for columns, rows and split views.
  // One-way arrows at a window's size limit are close enough to match the two-way ones.
  static let resizeCursors: [NSCursor] = {
    var cursors: [NSCursor] = [
      .resizeLeftRight, .resizeUpDown, .resizeLeft, .resizeRight, .resizeUp, .resizeDown,
    ]
    if #available(macOS 15, *) {
      cursors += [.top, .left, .topLeft, .topRight].map {
        .frameResize(position: $0, directions: .all)
      }
    } else {
      // No public names before macOS 15; skip any that are missing.
      cursors += [
        "_windowResizeNorthSouthCursor", "_windowResizeEastWestCursor",
        "_windowResizeNorthWestSouthEastCursor", "_windowResizeNorthEastSouthWestCursor",
      ].compactMap {
        let name = NSSelectorFromString($0)
        guard NSCursor.responds(to: name) else { return nil }
        return NSCursor.perform(name)?.takeUnretainedValue() as? NSCursor
      }
    }
    return cursors
  }()

  // CleanShot X draws its own crosshair, so read the artwork from the installed app.
  static let captureImages: [NSImage] = {
    guard
      let url = NSWorkspace.shared.urlForApplication(
        withBundleIdentifier: "pl.maketheweb.cleanshotx"),
      let bundle = Bundle(url: url)
    else { return [] }
    return ["crosshairCursor", "crosshairCursorRetina"].compactMap {
      bundle.image(forResource: $0)
    }
  }()

  private static func references(_ kind: NativeCursor, _ images: [NSImage]) -> [Reference] {
    images.compactMap { image in mask(image).map { (kind, $0) } }
  }

  private static func mask(_ image: NSImage) -> [UInt8]? {
    let side = 24
    guard let bitmap = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
      let context = CGContext(
        data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
      let data = context.data
    else { return nil }
    context.draw(bitmap, in: CGRect(x: 0, y: 0, width: side, height: side))
    let bytes = data.assumingMemoryBound(to: UInt8.self)
    return (0..<(side * side)).map { bytes[$0 * 4 + 3] }
  }

  static func kind(of cursor: NSCursor?) -> NativeCursor? {
    guard let cursor else { return nil }
    if beams.contains(cursor) { return .text }
    if cursor == .pointingHand { return .hand }
    let size = cursor.image.size
    guard size.width > 0, size.height > 0 else { return nil }
    let spot = cursor.hotSpot
    let hand = NSCursor.pointingHand
    // Check the hot spot first, so the arrow and most other cursors are never rendered.
    let candidates: [Reference]
    if abs(spot.x - size.width / 2) <= 2 && abs(spot.y - size.height / 2) <= 2 {
      candidates = centred
    } else if abs(spot.x / size.width - hand.hotSpot.x / hand.image.size.width) <= 0.08,
      abs(spot.y / size.height - hand.hotSpot.y / hand.image.size.height) <= 0.08
    {
      candidates = hands
    } else {
      return nil
    }
    guard let candidate = mask(cursor.image) else { return nil }
    return candidates.first { reference in
      var difference = 0
      var coverage = 0
      for i in reference.mask.indices {
        difference += abs(Int(reference.mask[i]) - Int(candidate[i]))
        coverage += Int(reference.mask[i])
      }
      // Allow small differences in antialiasing between display scales.
      return difference * 3 < coverage
    }?.kind
  }
}

extension Marker {
  func keeps(_ cursor: NativeCursor?) -> Bool {
    switch cursor {
    case .text: return useTextCursor
    case .hand: return useHandCursor
    case .capture: return useCaptureCursor
    case .resize: return true
    case nil: return false
    }
  }
}

final class DesktopPointer {
  private let dot = DotView(frame: NSRect(x: 0, y: 0, width: 48, height: 48))
  // Moving, showing or ordering out a window under the pointer can make macOS drop the
  // cursor another app has set, such as a resize arrow. Keep one still panel that covers
  // the screen, and only move or hide the dot inside it.
  private lazy var panel: OverlayPanel = {
    let canvas = NSView(frame: dot.bounds)
    canvas.wantsLayer = true
    dot.isHidden = true
    canvas.addSubview(dot)
    return OverlayPanel(view: canvas, abovePet: true)
  }()
  private var ownsHide = false
  private var backgroundEnabled = false
  private var initialized = false
  private var lastPoint = CGPoint.zero

  // WindowServer normally ignores background hide requests even when CoreGraphics
  // reports success. Opt in only for our own connection, never change system defaults.
  // These symbols are not public SDK contracts; degrade to the native cursor if absent.
  private static func allowBackground() -> Bool {
    typealias Connection = @convention(c) () -> UInt32
    typealias SetProperty = @convention(c) (UInt32, UInt32, CFString, CFTypeRef) -> Int32
    let scope = UnsafeMutableRawPointer(bitPattern: -2)
    guard let id = dlsym(scope, "CGSMainConnectionID"),
      let set = dlsym(scope, "CGSSetConnectionProperty")
    else { return false }
    let connection = unsafeBitCast(id, to: Connection.self)()
    return unsafeBitCast(set, to: SetProperty.self)(
      connection, connection, "SetsCursorInBackground" as CFString, kCFBooleanTrue) == 0
  }

  private static let visible = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGCursorIsVisible")
    .map { unsafeBitCast($0, to: (@convention(c) () -> UInt32).self) }

  func prepare() {
    if !initialized {
      initialized = true
      backgroundEnabled = Self.allowBackground()
    }
  }

  func configure(_ marker: Marker) {
    dot.marker = marker
    checkCursorAt = 0
    panel.level = NSWindow.Level(
      rawValue: NSWindow.Level.screenSaver.rawValue + (marker.inFront ? 2 : 0))
    panel.sharingType = marker.capture ? .readOnly : .none
    if marker.kind == .native { restore() }
  }

  private var nextRetry = 0.0
  private var checkCursorAt = 0.0
  private var keepsNative = false
  func follow(_ point: CGPoint, pressed: Bool) {
    let now = ProcessInfo.processInfo.systemUptime
    let marker = dot.marker
    if now >= checkCursorAt {
      checkCursorAt = now + 1.0 / 60
      keepsNative = marker.keeps(NativeCursor.kind(of: NSCursor.currentSystem))
    }
    if keepsNative {
      stepAside()
      return
    }
    guard backgroundEnabled || NSApp.isActive else {
      restore()
      return
    }
    dot.pressed = pressed
    lastPoint = point
    if let screen = NSScreen.screens.first(where: { NSMouseInRect(point, $0.frame, false) }),
      panel.frame != screen.frame
    {
      panel.setFrame(screen.frame, display: false)
    }
    let origin = CGPoint(
      x: point.x - panel.frame.minX - dot.bounds.midX,
      y: point.y - panel.frame.minY - dot.bounds.midY)
    if dot.frame.origin != origin { dot.setFrameOrigin(origin) }
    // A background process may get a success result while WindowServer is
    // still showing the native arrow. Never draw a second pointer over it.
    if Self.visible?() == 1 {
      dot.isHidden = true
      if now < nextRetry { return }
      releaseHide()
    }
    if !ownsHide {
      ownsHide = CGDisplayHideCursor(CGMainDisplayID()) == .success
      nextRetry = now + 0.10
    }
    guard ownsHide, Self.visible?() != 1 else { return }
    dot.isHidden = false
    if !panel.isVisible {
      panel.orderFrontRegardless()
      panel.displayIfNeeded()
    }
  }

  private func releaseHide() {
    guard ownsHide else { return }
    if CGDisplayShowCursor(CGMainDisplayID()) == .success { ownsHide = false }
  }

  // Give way to a system cursor without touching the panel.
  private func stepAside() {
    nextRetry = 0
    releaseHide()
    dot.isHidden = true
  }

  func restore() {
    stepAside()
    if panel.isVisible { panel.orderOut(nil) }
  }

  func verify(visible: Bool, above: NSWindow.Level) {
    precondition((panel.isVisible && !dot.isHidden) == visible && ownsHide == visible)
    precondition(
      (panel.level.rawValue > above.rawValue) == dot.marker.inFront && panel.ignoresMouseEvents)
    if visible {
      precondition(
        abs(panel.frame.minX + dot.frame.midX - lastPoint.x) < 2
          && abs(panel.frame.minY + dot.frame.midY - lastPoint.y) < 2)
    }
    if let systemVisible = Self.visible?() {
      // Another application can legitimately hide the cursor (e.g. while typing).
      if visible { precondition(systemVisible == 0, "Native cursor still visible over dot") }
      print("Dot: \(visible), system cursor: \(systemVisible != 0), owns hide: \(ownsHide)")
    }
  }
}
