// Fond de la fenêtre du .dmg, aux couleurs de index.html. Usage : swift app/dmg-background.swift sortie.png échelle
import Cocoa

// Plus haut que la fenêtre (340) : la barre de titre varie selon macOS, le surplus évite une bande blanche.
let width = 540, height = 400
let args = CommandLine.arguments
let scale = Int(args[2])!

func color(_ hex: Int, _ alpha: CGFloat = 1) -> NSColor {
  NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: alpha)
}
let ink = 0x1f2548, paper = 0xefe6d2, cream = 0xfbf5e6, accent = 0xc63a1f, frame = 0xe0452a

let rep = NSBitmapImageRep(
  bitmapDataPlanes: nil, pixelsWide: width * scale, pixelsHigh: height * scale, bitsPerSample: 8, samplesPerPixel: 4,
  hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
let cg = NSGraphicsContext(bitmapImageRep: rep)!.cgContext
// origine en haut à gauche, comme les positions d'icônes du Finder
cg.translateBy(x: 0, y: CGFloat(height * scale))
cg.scaleBy(x: CGFloat(scale), y: -CGFloat(scale))
NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: true)

func font(_ name: String, _ size: CGFloat) -> NSFont { NSFont(name: name, size: size)! }
func text(_ string: String, _ font: NSFont, _ fill: NSColor, centerX: CGFloat, centerY: CGFloat) {
  let s = NSAttributedString(string: string, attributes: [.font: font, .foregroundColor: fill])
  s.draw(at: NSPoint(x: centerX - s.size().width / 2, y: centerY - s.size().height / 2))
}

color(frame).setFill()
NSRect(x: 0, y: 0, width: width, height: height).fill()

let panel = NSRect(x: 14, y: 14, width: 512, height: 312)
color(cream, 0.7).setStroke()
NSBezierPath(roundedRect: panel.insetBy(dx: -6, dy: -6), xRadius: 24, yRadius: 24).stroke()
let shape = NSBezierPath(roundedRect: panel, xRadius: 18, yRadius: 18)
color(paper).setFill()
shape.fill()

NSGraphicsContext.saveGraphicsState()
shape.addClip()
text("設置", font("HiraMinProN-W6", 96), color(ink, 0.055), centerX: 420, centerY: 70)
// vagues seigaiha : rangées de cercles concentriques qui se recouvrent, en fondu vers le haut
for row in 0..<7 {
  let y = 282 + CGFloat(row) * 10
  for col in 0...14 {
    let x = panel.minX + CGFloat(col) * 40 + (row % 2 == 0 ? 0 : 20)
    for r in [20, 15, 10, 5] as [CGFloat] {
      let circle = NSBezierPath(ovalIn: NSRect(x: x - r, y: y - r, width: r * 2, height: r * 2))
      color(ink).setFill()
      circle.fill()
      color(paper, 0.3).setStroke()
      circle.stroke()
    }
  }
}
NSGradient(starting: color(paper), ending: color(paper, 0))!.draw(in: NSRect(x: 14, y: 260, width: 512, height: 45), angle: 90)
NSGraphicsContext.restoreGraphicsState()

// sceau
NSGraphicsContext.saveGraphicsState()
cg.translateBy(x: 54, y: 52)
cg.rotate(by: -4 * .pi / 180)
color(accent).setFill()
NSBezierPath(roundedRect: NSRect(x: -18, y: -18, width: 36, height: 36), xRadius: 4, yRadius: 4).fill()
text("設", font("HiraMinProN-W6", 22), color(cream), centerX: 0, centerY: 0)
NSGraphicsContext.restoreGraphicsState()

text("CLAUDE CONFIG BOARD", font("AvenirNext-Heavy", 20), color(ink), centerX: 270, centerY: 48)

// la vague vermillon des titres de l'app
func wave(_ x: CGFloat, _ y: CGFloat, _ count: Int, _ step: CGFloat, _ lineWidth: CGFloat) {
  let path = NSBezierPath()
  path.move(to: NSPoint(x: x, y: y))
  for i in 0..<count {
    let x0 = x + CGFloat(i) * step, dy: CGFloat = i % 2 == 0 ? -step * 0.55 : step * 0.55
    path.curve(to: NSPoint(x: x0 + step, y: y), controlPoint1: NSPoint(x: x0 + step / 3, y: y + dy), controlPoint2: NSPoint(x: x0 + step * 2 / 3, y: y + dy))
  }
  path.lineWidth = lineWidth
  path.lineCapStyle = .round
  color(accent).setStroke()
  path.stroke()
}
wave(234, 70, 8, 9, 2)

// flèche entre les deux icônes (centres en x = 135 et 405, y = 150)
wave(226, 146, 6, 13, 3.5)
let head = NSBezierPath()
head.move(to: NSPoint(x: 303, y: 136))
head.line(to: NSPoint(x: 316, y: 146))
head.line(to: NSPoint(x: 303, y: 156))
head.lineWidth = 3.5
head.lineCapStyle = .round
head.lineJoinStyle = .round
head.stroke()

text("Glisse l’app sur Applications", font("AvenirNext-DemiBold", 13), color(ink), centerX: 270, centerY: 254)

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[1]))
