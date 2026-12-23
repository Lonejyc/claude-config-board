// Clé et signature des mises à jour (Ed25519). La clé privée reste hors du dépôt : à sauvegarder.
//   swift app/sign.swift keygen                         crée la clé et affiche la clé publique
//   swift app/sign.swift dist/Claude-Config-Board.app.tar.gz   écrit dist/latest.json
import CryptoKit
import Foundation

let keyFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/claude-config-board/update.key")
let arg = CommandLine.arguments[1]

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(1)
}

if arg == "keygen" {
  if FileManager.default.fileExists(atPath: keyFile.path) { fail("La clé existe déjà : \(keyFile.path)") }
  let key = Curve25519.Signing.PrivateKey()
  try FileManager.default.createDirectory(at: keyFile.deletingLastPathComponent(), withIntermediateDirectories: true)
  guard FileManager.default.createFile(
    atPath: keyFile.path, contents: Data(key.rawRepresentation.base64EncodedString().utf8),
    attributes: [.posixPermissions: 0o600])
  else { fail("Écriture impossible : \(keyFile.path)") }
  print(key.publicKey.rawRepresentation.base64EncodedString())
  exit(0)
}

let key = try Curve25519.Signing.PrivateKey(rawRepresentation: Data(base64Encoded: String(contentsOf: keyFile, encoding: .utf8))!)
// Une autre clé que celle de l'app produirait des mises à jour que personne ne pourrait installer.
guard try String(contentsOfFile: "app/updater.swift", encoding: .utf8).contains(key.publicKey.rawRepresentation.base64EncodedString())
else { fail("La clé ne correspond pas à updateKey dans app/updater.swift.") }

let archive = URL(fileURLWithPath: arg)
let version = NSDictionary(contentsOfFile: "app/Info.plist")!["CFBundleShortVersionString"] as! String
let latest = [
  "version": version,
  "url": "https://github.com/Lonejyc/claude-config-board/releases/download/v\(version)/\(archive.lastPathComponent)",
  "signature": try key.signature(for: Data(contentsOf: archive)).base64EncodedString(),
]
try JSONSerialization.data(withJSONObject: latest, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
  .write(to: archive.deletingLastPathComponent().appendingPathComponent("latest.json"))
