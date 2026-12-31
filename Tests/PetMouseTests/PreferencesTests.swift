import AppKit
import XCTest

@testable import PetMouse

final class PreferencesTests: XCTestCase {
  func testNativeCursorsRecognizeWindowServerCopies() throws {
    var expected: [(NSCursor, NativeCursor?)] = [
      (.iBeam, .text), (.iBeamCursorForVerticalLayout, .text), (.pointingHand, .hand),
      (.arrow, nil), (.crosshair, nil), (.openHand, nil), (.closedHand, nil),
      (.operationNotAllowed, nil), (.contextualMenu, nil), (.dragCopy, nil),
    ]
    let resize = NativeCursor.resizeCursors
    XCTAssertEqual(resize.count, 10)
    expected += resize.map { ($0, .resize) }
    if #available(macOS 15, *) {
      let positions: [NSCursor.FrameResizePosition] = [
        .top, .left, .bottom, .right, .topLeft, .topRight, .bottomLeft, .bottomRight,
      ]
      for position in positions {
        for directions in [NSCursor.FrameResizeDirection.Set.all, .inward, .outward] {
          expected.append((.frameResize(position: position, directions: directions), .resize))
        }
      }
      expected += [(.columnResize, .resize), (.rowResize, .resize), (.zoomIn, nil), (.zoomOut, nil)]
    }
    for (original, kind) in expected {
      let data = try XCTUnwrap(original.image.tiffRepresentation)
      let image = try XCTUnwrap(NSImage(data: data))
      // A TIFF copy can report the size of its largest representation.
      image.size = original.image.size
      let copy = NSCursor(image: image, hotSpot: original.hotSpot)
      XCTAssertEqual(NativeCursor.kind(of: copy), kind, "\(original)")
    }
    XCTAssertNil(NativeCursor.kind(of: nil))
  }

  func testMarkerFromEarlierVersionKeepsChoicesAndDefaultsNewCursors() throws {
    let old = #"{"kind":"Dấu chân","color":7,"diameter":12,"inFront":false,"overText":true,"capture":true}"#
    var marker = try JSONDecoder().decode(Marker.self, from: Data(old.utf8))
    XCTAssertEqual(marker, Marker(
      kind: .paw, color: 7, diameter: 12, inFront: false, overText: true, capture: true))
    XCTAssertFalse(marker.keeps(.text))
    XCTAssertTrue(marker.keeps(.hand))
    XCTAssertTrue(marker.keeps(.capture))
    XCTAssertTrue(marker.keeps(.resize))
    marker.useHandCursor = false
    marker.useCaptureCursor = false
    let next = try JSONDecoder().decode(Marker.self, from: JSONEncoder().encode(marker))
    XCTAssertEqual(next, marker)
    XCTAssertFalse(next.keeps(.hand))
    XCTAssertFalse(next.keeps(.capture))
  }

  func testTextCursorDefaultAndPreferenceCompatibility() throws {
    var marker = Marker()
    XCTAssertTrue(marker.useTextCursor)
    marker.useTextCursor = false
    XCTAssertTrue(marker.overText)
    let data = try JSONEncoder().encode(marker)
    XCTAssertFalse(try JSONDecoder().decode(Marker.self, from: data).useTextCursor)
  }

  func testPresetsRejectInvalidFiles() throws {
    let encoder = JSONEncoder()
    let good = PetPreset(
      name: "Mèo xanh", species: Pet.cat.rawValue, style: PetStyle(fur: 0x227788), size: 86)
    XCTAssertEqual(try PetPreset.read(encoder.encode(good)), good)
    for bad in [
      PetPreset(name: "", species: 0, style: PetStyle(), size: 80),
      PetPreset(name: "Unknown", species: 999, style: PetStyle(), size: 80),
      PetPreset(name: "Color", species: 0, style: PetStyle(eye: 0x1000000), size: 80),
      PetPreset(name: "Size", species: 0, style: PetStyle(), size: 145),
    ] { XCTAssertThrowsError(try PetPreset.read(encoder.encode(bad))) }
    XCTAssertThrowsError(try PetPreset.read(Data(repeating: 1, count: 17000)))
  }

  func testSettingsMigrationAndRoundTrip() throws {
    let suite = "PetMouseTests." + UUID().uuidString
    let d = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { d.removePersistentDomain(forName: suite) }
    d.set(false, forKey: "replaceCursor")
    var prefs = Preferences.load(d)
    XCTAssertEqual(prefs.marker.kind, .native)
    prefs.marker.kind = .paw
    prefs.styles[2] = PetStyle(fur: 0x888888)
    prefs.disabled.insert(Move.sleep.rawValue)
    d.set(try JSONEncoder().encode(prefs), forKey: "preferencesV2")
    let next = Preferences.load(d)
    XCTAssertEqual(next.marker, prefs.marker)
    XCTAssertEqual(next.styles, prefs.styles)
    XCTAssertFalse(next.allows(.lie))
    XCTAssertTrue(next.allows(.roll))
  }

  func testDisabledMovesLeaveTrackingActive() {
    var motion = Motion()
    let start = CGPoint(x: 100, y: 200)
    motion.reset(at: start)
    let off = Set(Move.gestures.map(\.rawValue))
    for index in 1...320 {
      motion.update(
        dt: 1 / 60, pointer: CGPoint(x: 400, y: 200), buttons: 0,
        bounds: CGRect(x: 0, y: 0, width: 1000, height: 600), size: 100,
        press: index < 4 ? (1 << (index - 1)) : 0, disabled: off)
      XCTAssertEqual(motion.displayMove, .idle)
    }
    XCTAssertGreaterThan(motion.position.x, 300)
  }

  func testPetCustomizationChangesEverySpecies() throws {
    for pet in Pet.allCases {
      func pixels(_ style: PetStyle) throws -> Data {
        let image = render(width: 144, height: 144) { c in
          Art(c: c, pet: pet, style: style).draw(
            at: CGPoint(x: 72, y: 72), size: 118, move: .idle, phase: 0.1)
        }
        return Data(
          bytes: try XCTUnwrap(image.bitmapData), count: image.bytesPerRow * image.pixelsHigh)
      }
      let base = try pixels(PetStyle())
      for change in [
        PetStyle(fur: 0x11aaaa), PetStyle(eye: 0x00ffff), PetStyle(border: 0xaabbdd),
        PetStyle(outlined: false), PetStyle(shaded: false),
      ] {
        XCTAssertNotEqual(base, try pixels(change), "\(pet) \(change)")
      }
    }
  }

  func testPointerKeepsHotspotAndClearEdges() throws {
    for kind in MarkerKind.allCases {
      let marker = Marker(kind: kind, color: 0xe61166, diameter: 30)
      let image = render(width: 48, height: 48) { c in
        drawPointerDot(in: c, at: CGPoint(x: 24, y: 24), marker: marker)
      }
      let center = try XCTUnwrap(image.colorAt(x: 24, y: 24))
      XCTAssertEqual(center.alphaComponent, kind == .native ? 0 : 1)
      XCTAssertEqual(image.colorAt(x: 0, y: 0)?.alphaComponent, 0)
      if kind != .native { XCTAssertGreaterThan(center.redComponent, 0.8) }
    }
  }
}
