// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "VodcaHelper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "vodca-helper",
            path: "Sources/VodcaHelper"
        )
    ]
)
