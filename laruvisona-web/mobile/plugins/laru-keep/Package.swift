// swift-tools-version: 5.9
import PackageDescription

// LARU アプリの「この iPhone に保存する」（Keychain と Face ID）。2026-12-22
let package = Package(
    name: "LaruKeep",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "LaruKeep",
            targets: ["LaruKeepPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "LaruKeepPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/LaruKeepPlugin")
    ]
)
