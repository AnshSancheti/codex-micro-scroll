// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "codex-micro-scroll",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "codex-micro-scroll", targets: ["CodexMicroScroll"])
    ],
    targets: [
        .executableTarget(
            name: "CodexMicroScroll",
            linkerSettings: [
                .linkedFramework("IOKit"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("ApplicationServices")
            ]
        )
    ]
)
