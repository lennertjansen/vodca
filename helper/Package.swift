// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "VodcaHelper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "vodca-helper",
            path: "Sources/VodcaHelper",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .testTarget(
            name: "VodcaHelperTests",
            dependencies: ["vodca-helper"],
            path: "Tests/VodcaHelperTests",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
