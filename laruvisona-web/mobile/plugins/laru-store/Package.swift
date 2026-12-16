// swift-tools-version: 5.9
import PackageDescription

// LARU アプリのアプリ内課金（StoreKit 2）。2026-12-16
let package = Package(
    name: "LaruStore",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "LaruStore",
            targets: ["LaruStorePlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "LaruStorePlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/LaruStorePlugin")
    ]
)
