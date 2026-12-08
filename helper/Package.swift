// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "VodcaHelper",
    platforms: [.macOS(.v14)],
    targets: [
        .target(
            name: "CStretch",
            path: "Sources/CStretch",
            exclude: ["vendor/LICENSE-signalsmith-stretch.txt", "vendor/LICENSE-signalsmith-linear.txt", "vendor/README.md"],
            cxxSettings: [.define("SIGNALSMITH_USE_ACCELERATE")],
            linkerSettings: [.linkedFramework("Accelerate")]
        ),
        .executableTarget(
            name: "vodca-helper",
            dependencies: ["CStretch"],
            path: "Sources/VodcaHelper",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .testTarget(
            name: "VodcaHelperTests",
            dependencies: ["vodca-helper"],
            path: "Tests/VodcaHelperTests",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ],
    cxxLanguageStandard: .cxx17
)
