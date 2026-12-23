// Mise à jour intégrée : vérification au démarrage (silencieuse) et depuis le menu, installation puis relance.
// Les archives sont signées avec app/sign.swift (rien à voir avec la signature Apple).
import Cocoa
import CryptoKit

let updateFeed = URL(string: "https://github.com/Lonejyc/claude-config-board/releases/latest/download/latest.json")!
let updateKey = "fcj87n1/EceM4j5aQYQpWKNadXRKPoQ2aChFIdJUsi8="

struct Release: Decodable {
  let version: String
  let url: URL
  let signature: String
}

struct UpdateError: LocalizedError {
  let errorDescription: String?
}

func bundleVersion(of bundle: Bundle?) -> String { bundle?.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }

func download(_ url: URL) async throws -> Data {
  let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
  let (data, response) = try await URLSession.shared.data(for: request)
  guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw UpdateError(errorDescription: "Téléchargement impossible.") }
  return data
}

final class Updater: NSObject {
  let item = NSMenuItem(title: "Rechercher une mise à jour…", action: #selector(run), keyEquivalent: "")
  private var found: Release?
  private var busy = false

  @MainActor @objc func run() {
    item.target = self
    if busy { return }
    busy = true
    Task {
      if let release = found { await install(release) } else { await check() }
      busy = false
    }
  }

  /// Toute erreur (hors ligne, pas de release…) est ignorée : on réessaiera au prochain démarrage.
  @MainActor private func check() async {
    do {
      let release = try JSONDecoder().decode(Release.self, from: await download(updateFeed))
      let newer = release.version.compare(bundleVersion(of: .main), options: .numeric) == .orderedDescending
      found = newer ? release : nil
      item.title = newer ? "Installer la version \(release.version) et relancer" : "Claude Config Board est à jour"
    } catch {
      NSLog("mise à jour : vérification impossible : %@", error.localizedDescription)
    }
  }

  @MainActor private func install(_ release: Release) async {
    do {
      let data = try await download(release.url)
      let key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(base64Encoded: updateKey)!)
      guard let signature = Data(base64Encoded: release.signature), key.isValidSignature(signature, for: data)
      else { throw UpdateError(errorDescription: "La signature de la mise à jour est invalide.") }

      let app = Bundle.main.bundleURL
      let files = FileManager.default
      let tmp = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: app, create: true)
      defer { try? files.removeItem(at: tmp) }
      let archive = tmp.appendingPathComponent("update.tar.gz")
      try data.write(to: archive)
      let tar = try Process.run(URL(fileURLWithPath: "/usr/bin/tar"), arguments: ["-xzf", archive.path, "-C", tmp.path])
      tar.waitUntilExit()
      let new = tmp.appendingPathComponent("Claude Config Board.app")
      // La signature couvre l'archive, pas le numéro annoncé : refuse qu'on resserve une ancienne version.
      guard tar.terminationStatus == 0, bundleVersion(of: Bundle(url: new)) == release.version
      else { throw UpdateError(errorDescription: "L'archive de mise à jour est incomplète.") }
      _ = try files.replaceItemAt(app, withItemAt: new)

      // Relance une fois ce processus terminé, pour que le serveur ait libéré son port.
      _ = try Process.run(
        URL(fileURLWithPath: "/bin/sh"),
        arguments: ["-c", "while kill -0 $1 2>/dev/null; do sleep 0.2; done; sleep 0.5; open \"$2\"", "sh", "\(getpid())", app.path])
      NSApp.terminate(nil)
    } catch {
      let alert = NSAlert()
      alert.messageText = "La mise à jour n'a pas pu être installée"
      alert.informativeText = "\(error.localizedDescription)\nVérifie que l'app est bien dans Applications."
      alert.runModal()
    }
  }
}
