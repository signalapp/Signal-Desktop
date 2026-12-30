// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import Foundation
import UniformTypeIdentifiers

struct SharedItem: Codable {
  let fileName: String
  let contentType: String
  let size: Int
  let path: String
}

struct ShareManifest: Codable {
  let version: Int
  let items: [SharedItem]
}

enum LoadedItem {
  case file(stagedURL: URL, suggestedFileName: String)
  case image(Data, String, String)
  case text(String)
  case link(URL)
}

enum ShareError: LocalizedError {
  case noContainer
  case noItems

  var errorDescription: String? {
    switch self {
    case .noContainer:
      return "Unable to access the Signal App Group container."
    case .noItems:
      return "No shareable items were found."
    }
  }
}

@MainActor
final class ShareViewController: NSViewController {
  private let appGroupId =
    ProcessInfo.processInfo.environment["SIGNAL_SHARE_APP_GROUP"]
      ?? "U68MSDN6DR.org.whispersystems.signal-desktop"

  override func viewDidLoad() {
    super.viewDidLoad()
    preferredContentSize = NSSize(width: 320, height: 120)
  }

  override func beginRequest(with context: NSExtensionContext) {
    let providers =
      (context.inputItems as? [NSExtensionItem])?
        .flatMap { $0.attachments ?? [] } ?? []

    guard !providers.isEmpty else {
      context.completeRequest(returningItems: nil)
      return
    }

    let requestId = UUID().uuidString.lowercased()

    Task {
      do {
        _ = try await process(providers: providers, requestId: requestId)
        openSignal(requestId: requestId)
        context.completeRequest(returningItems: nil)
      } catch {
        context.cancelRequest(withError: error)
      }
    }
  }

  // MARK: - Processing

  private func process(
    providers: [NSItemProvider],
    requestId: String
  ) async throws -> ShareManifest {
    guard
      let containerURL = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: appGroupId
      )
    else {
      throw ShareError.noContainer
    }

    let requestDir = containerURL
      .appendingPathComponent("share", isDirectory: true)
      .appendingPathComponent(requestId, isDirectory: true)
    try FileManager.default.createDirectory(
      at: requestDir,
      withIntermediateDirectories: true
    )

    var items: [SharedItem] = []
    var usedNames = Set<String>()

    for provider in providers {
      guard
        let loaded = try await loadProvider(provider, requestDir: requestDir)
      else {
        continue
      }

      if let item = try writeLoadedItem(
        loaded,
        requestDir: requestDir,
        usedNames: &usedNames
      ) {
        items.append(item)
      }
    }

    guard !items.isEmpty else {
      throw ShareError.noItems
    }

    let manifest = ShareManifest(version: 1, items: items)
    let data = try JSONEncoder().encode(manifest)
    try data.write(to: requestDir.appendingPathComponent("manifest.json"))

    return manifest
  }

  private func loadProvider(
    _ provider: NSItemProvider,
    requestDir: URL
  ) async throws -> LoadedItem? {
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
      return try await loadFile(provider, requestDir: requestDir)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      return try await loadLink(provider)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
      return try await loadImage(provider)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier)
      || provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
    {
      return try await loadText(provider)
    }
    return nil
  }

  private func loadFile(
    _ provider: NSItemProvider,
    requestDir: URL
  ) async throws -> LoadedItem? {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(
        forTypeIdentifier: UTType.fileURL.identifier
      ) { url, error in
        if let error {
          continuation.resume(throwing: error)
          return
        }
        guard let url else {
          continuation.resume(returning: nil)
          return
        }

        do {
          // `loadFileRepresentation` URLs are only valid while this handler is
          // running, so copy into our container before resuming.
          let stagedURL = requestDir.appendingPathComponent(
            "stage-\(UUID().uuidString)"
          )
          try FileManager.default.copyItem(at: url, to: stagedURL)
          continuation.resume(
            returning: LoadedItem.file(
              stagedURL: stagedURL,
              suggestedFileName: url.lastPathComponent
            )
          )
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }

  private func loadLink(_ provider: NSItemProvider) async throws -> LoadedItem? {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) {
        item,
        error in
        if let error {
          continuation.resume(throwing: error)
          return
        }
        if let url = item as? URL {
          continuation.resume(returning: LoadedItem.link(url))
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private func loadImage(_ provider: NSItemProvider) async throws -> LoadedItem? {
    let data: Data? = try await withCheckedThrowingContinuation { continuation in
      provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) {
        data,
        error in
        if let error {
          continuation.resume(throwing: error)
          return
        }
        continuation.resume(returning: data)
      }
    }

    guard let data else {
      return nil
    }

    let ext = imageExtension(for: data)
    return LoadedItem.image(data, ext, "image/\(ext)")
  }

  private func loadText(_ provider: NSItemProvider) async throws -> LoadedItem? {
    let value: Any? = try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.text.identifier, options: nil) {
        item,
        error in
        if let error {
          continuation.resume(throwing: error)
          return
        }
        continuation.resume(returning: item)
      }
    }

    guard let value else {
      return nil
    }

    if let string = value as? String {
      return LoadedItem.text(string)
    }
    if let attributed = value as? NSAttributedString {
      return LoadedItem.text(attributed.string)
    }
    if let data = value as? Data, let decoded = String(data: data, encoding: .utf8) {
      return LoadedItem.text(decoded)
    }
    return nil
  }

  private func writeLoadedItem(
    _ loaded: LoadedItem,
    requestDir: URL,
    usedNames: inout Set<String>
  ) throws -> SharedItem? {
    switch loaded {
    case .file(let stagedURL, let suggestedFileName):
      let uniqueName = uniqueName(suggestedFileName, usedNames: &usedNames)
      let destinationURL = requestDir.appendingPathComponent(uniqueName)
      try FileManager.default.moveItem(at: stagedURL, to: destinationURL)
      return SharedItem(
        fileName: uniqueName,
        contentType: contentType(
          forExtension: (suggestedFileName as NSString).pathExtension
        ),
        size: fileSize(at: destinationURL),
        path: uniqueName
      )

    case .image(let data, let ext, let mimeType):
      let uniqueName = uniqueName("Image.\(ext)", usedNames: &usedNames)
      let destinationURL = requestDir.appendingPathComponent(uniqueName)
      try data.write(to: destinationURL)
      return SharedItem(
        fileName: uniqueName,
        contentType: mimeType,
        size: data.count,
        path: uniqueName
      )

    case .text(let text):
      return try writeText(
        text,
        baseName: "Shared Text.txt",
        requestDir: requestDir,
        usedNames: &usedNames
      )

    case .link(let url):
      return try writeText(
        url.absoluteString,
        baseName: "Shared Link.txt",
        requestDir: requestDir,
        usedNames: &usedNames
      )
    }
  }

  private func writeText(
    _ text: String,
    baseName: String,
    requestDir: URL,
    usedNames: inout Set<String>
  ) throws -> SharedItem {
    let uniqueName = uniqueName(baseName, usedNames: &usedNames)
    let destinationURL = requestDir.appendingPathComponent(uniqueName)
    let data = Data(text.utf8)
    try data.write(to: destinationURL)
    return SharedItem(
      fileName: uniqueName,
      contentType: "text/plain",
      size: data.count,
      path: uniqueName
    )
  }

  // MARK: - Helpers

  private func openSignal(requestId: String) {
    var components = URLComponents()
    components.scheme = "sgnl"
    components.host = "share"
    components.queryItems = [URLQueryItem(name: "requestId", value: requestId)]
    if let url = components.url {
      NSWorkspace.shared.open(url)
    }
  }

  private func uniqueName(
    _ base: String,
    usedNames: inout Set<String>
  ) -> String {
    let baseName = sanitize(base)
    if !usedNames.contains(baseName) {
      usedNames.insert(baseName)
      return baseName
    }

    let ext = (baseName as NSString).pathExtension
    let stem = (baseName as NSString).deletingPathExtension
    var index = 2
    while true {
      let candidate =
        ext.isEmpty ? "\(stem) \(index)" : "\(stem) \(index).\(ext)"
      if !usedNames.contains(candidate) {
        usedNames.insert(candidate)
        return candidate
      }
      index += 1
    }
  }

  private func sanitize(_ name: String) -> String {
    let invalid = CharacterSet(charactersIn: "/\\:")
    let cleaned = name.components(separatedBy: invalid).joined(separator: " ")
    return cleaned.isEmpty ? "Shared File" : cleaned
  }

  private func contentType(forExtension ext: String) -> String {
    guard !ext.isEmpty, let type = UTType(filenameExtension: ext) else {
      return "application/octet-stream"
    }
    return type.preferredMIMEType ?? "application/octet-stream"
  }

  private func fileSize(at url: URL) -> Int {
    let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
    return (attributes?[.size] as? Int) ?? 0
  }

  private func imageExtension(for data: Data) -> String {
    if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) {
      return "png"
    }
    if data.starts(with: [0xFF, 0xD8, 0xFF]) {
      return "jpeg"
    }
    return "png"
  }
}
