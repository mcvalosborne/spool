// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Spool",
    platforms: [.macOS(.v15)],
    dependencies: [
        // On-device speech to text (Whisper models run through Core ML).
        .package(url: "https://github.com/argmaxinc/WhisperKit.git", from: "1.1.1"),
        // In-app updates: "A new version is available" → Install Update.
        .package(url: "https://github.com/sparkle-project/Sparkle", from: "2.6.0"),
    ],
    targets: [
        .target(name: "SpoolCore",
                dependencies: [.product(name: "WhisperKit", package: "WhisperKit")],
                path: "Sources/SpoolCore"),
        .executableTarget(name: "Spool",
                          dependencies: ["SpoolCore", .product(name: "Sparkle", package: "Sparkle")],
                          path: "Sources/Spool"),
        .executableTarget(name: "spoolctl", dependencies: ["SpoolCore"], path: "Sources/spoolctl"),
        .testTarget(name: "SpoolCoreTests", dependencies: ["SpoolCore"], path: "Tests/SpoolCoreTests"),
    ],
    swiftLanguageModes: [.v5]
)
