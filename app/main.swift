// Fenêtre native autour du serveur : lance le Node embarqué puis affiche la page. Aucune logique métier ici.
import Cocoa
import WebKit

let port = "47474" // distinct du 4747 de `node server.mjs`, les deux peuvent tourner ensemble

final class AppDelegate: NSObject, NSApplicationDelegate {
  let server = Process()
  var window: NSWindow!
  let web = WKWebView()
  let updater = Updater()

  func applicationDidFinishLaunching(_ note: Notification) {
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Claude Config Board"
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("main")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    start()
    let appMenu = NSApp.mainMenu!.items[0].submenu!
    appMenu.insertItem(updater.item, at: 0)
    appMenu.insertItem(.separator(), at: 1)
    updater.run()
  }

  func start() {
    let res = Bundle.main.resourceURL!
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    var env = ProcessInfo.processInfo.environment
    env["PORT"] = port
    env["BOARD_APP"] = "1"
    env["CONFIG_DIR"] = documents.appendingPathComponent("Claude Config Board/config").path
    server.executableURL = res.appendingPathComponent("node")
    server.arguments = [res.appendingPathComponent("server.mjs").path]
    server.environment = env
    server.standardInput = Pipe()
    let out = Pipe()
    server.standardOutput = out
    // La première ligne annonce que le serveur écoute ; une fin de flux sans elle, qu'il n'a pas démarré.
    out.fileHandleForReading.readabilityHandler = { handle in
      let ready = !handle.availableData.isEmpty
      handle.readabilityHandler = nil
      DispatchQueue.main.async { ready ? self.show() : self.fail("Le port \(port) est peut-être déjà utilisé.") }
    }
    do { try server.run() } catch { fail(error.localizedDescription) }
  }

  func show() { web.load(URLRequest(url: URL(string: "http://localhost:\(port)")!)) }

  func fail(_ detail: String) {
    let alert = NSAlert()
    alert.messageText = "Le serveur n'a pas démarré"
    alert.informativeText = detail
    alert.runModal()
    NSApp.terminate(nil)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
  func applicationWillTerminate(_ note: Notification) { if server.isRunning { server.terminate() } }
}

// Sans menu, ⌘Q, ⌘C et ⌘V ne répondent pas.
func menu(_ title: String, _ items: [(String, Selector, String)]) -> NSMenuItem {
  let item = NSMenuItem()
  item.submenu = NSMenu(title: title)
  for (name, action, key) in items { item.submenu!.addItem(withTitle: name, action: action, keyEquivalent: key) }
  return item
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
let bar = NSMenu()
bar.addItem(menu("Claude Config Board", [("Quitter", #selector(NSApplication.terminate(_:)), "q")]))
bar.addItem(menu("Édition", [
  ("Annuler", Selector(("undo:")), "z"),
  ("Rétablir", Selector(("redo:")), "Z"),
  ("Couper", #selector(NSText.cut(_:)), "x"),
  ("Copier", #selector(NSText.copy(_:)), "c"),
  ("Coller", #selector(NSText.paste(_:)), "v"),
  ("Tout sélectionner", #selector(NSText.selectAll(_:)), "a"),
]))
bar.addItem(menu("Fenêtre", [("Fermer", #selector(NSWindow.performClose(_:)), "w")]))
app.mainMenu = bar
app.run()
