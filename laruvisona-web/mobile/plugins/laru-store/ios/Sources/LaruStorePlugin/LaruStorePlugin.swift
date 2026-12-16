import Foundation
import Capacitor
import StoreKit
import UIKit

/*
  LARU アプリのアプリ内課金（StoreKit 2）。2026-12-16
  - 買うときは、HP のサーバーが返した会社×人の札（account_token）を appAccountToken に付ける
  - 取引は、HP のサーバーが受け取ったあとに finish する（JS が finish を呼ぶまで終えない）。
    受け取れなかった取引は、次に開いたときに unfinished から送り直す
  - Transaction.updates（更新・ほかの端末での購入・保留が通った等）と、App Store の画面からの購入の意思（PurchaseIntent）は、
    出来事として JS へ渡す（JS が受け取るまで残す）
*/
@objc(LaruStorePlugin)
public class LaruStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LaruStorePlugin"
    public let jsName = "LaruStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unfinished", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "entitlements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manage", returnType: CAPPluginReturnPromise)
    ]

    private var updates: Task<Void, Never>?
    private var intents: Task<Void, Never>?
    private let cache = ProductCache()

    override public func load() {
        updates = Task.detached(priority: .background) { [weak self] in
            for await result in Transaction.updates {
                self?.emit("transaction", LaruStorePlugin.describe(result))
            }
        }
        if #available(iOS 16.4, *) {
            intents = Task.detached(priority: .background) { [weak self] in
                for await intent in PurchaseIntent.intents {
                    self?.emit("purchaseIntent", ["productId": intent.product.id])
                }
            }
        }
    }

    deinit {
        updates?.cancel()
        intents?.cancel()
    }

    private func emit(_ event: String, _ data: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            self?.notifyListeners(event, data: data, retainUntilConsumed: true)
        }
    }

    /* ── 商品 ── */

    @objc func products(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids") ?? []).compactMap { $0 as? String }
        if ids.isEmpty {
            call.resolve(["products": [Any]()])
            return
        }
        Task {
            do {
                let list = try await Product.products(for: ids)
                await self.cache.put(list)
                call.resolve(["products": list.map { LaruStorePlugin.describe(product: $0) }])
            } catch {
                call.reject("ストアの商品を読めませんでした", "products_failed", error)
            }
        }
    }

    /* ── 購入 ── */

    @objc func purchase(_ call: CAPPluginCall) {
        guard let id = call.getString("productId"),
              let raw = call.getString("accountToken"),
              let token = UUID(uuidString: raw) else {
            call.reject("購入の準備ができていません", "invalid_request")
            return
        }
        Task { @MainActor in
            do {
                var found = await self.cache.get(id)
                if found == nil {
                    let list = try await Product.products(for: [id])
                    await self.cache.put(list)
                    found = list.first
                }
                guard let product = found else {
                    call.reject("この商品はいま買えません", "product_not_found")
                    return
                }
                let options: Set<Product.PurchaseOption> = [.appAccountToken(token)]
                let result: Product.PurchaseResult
                if #available(iOS 17.0, *), let scene = self.bridge?.viewController?.view.window?.windowScene {
                    result = try await product.purchase(confirmIn: scene, options: options)
                } else {
                    result = try await product.purchase(options: options)
                }
                switch result {
                case .success(let verification):
                    var o = LaruStorePlugin.describe(verification)
                    o["status"] = "purchased"
                    call.resolve(o)
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                case .pending:
                    call.resolve(["status": "pending"])
                @unknown default:
                    call.resolve(["status": "unknown"])
                }
            } catch {
                call.reject(error.localizedDescription, "purchase_failed", error)
            }
        }
    }

    /** HP のサーバーが受け取った取引を終える */
    @objc func finish(_ call: CAPPluginCall) {
        guard let raw = call.getString("transactionId"), let id = UInt64(raw) else {
            call.reject("取引の番号がありません", "invalid_request")
            return
        }
        Task {
            for await result in Transaction.unfinished {
                let tx = result.unsafePayloadValue
                if tx.id == id {
                    await tx.finish()
                    call.resolve(["finished": true])
                    return
                }
            }
            call.resolve(["finished": false])
        }
    }

    /** まだ終えていない取引（HP のサーバーへ送り直す分） */
    @objc func unfinished(_ call: CAPPluginCall) {
        Task {
            var out: [[String: Any]] = []
            for await result in Transaction.unfinished {
                out.append(LaruStorePlugin.describe(result))
            }
            call.resolve(["transactions": out])
        }
    }

    /** この Apple ID で今使える定期購入 */
    @objc func entitlements(_ call: CAPPluginCall) {
        Task {
            var out: [[String: Any]] = []
            for await result in Transaction.currentEntitlements {
                out.append(LaruStorePlugin.describe(result))
            }
            call.resolve(["transactions": out])
        }
    }

    /** 購入の復元：App Store と同期してから、今使える定期購入を返す */
    @objc func sync(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
            } catch {
                if let e = error as? StoreKitError, case .userCancelled = e {
                    call.resolve(["synced": false, "transactions": [Any]()])
                    return
                }
                call.reject(error.localizedDescription, "sync_failed", error)
                return
            }
            var out: [[String: Any]] = []
            for await result in Transaction.currentEntitlements {
                out.append(LaruStorePlugin.describe(result))
            }
            call.resolve(["synced": true, "transactions": out])
        }
    }

    /** サブスクリプションの管理（App Store の画面） */
    @objc func manage(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = self.bridge?.viewController?.view.window?.windowScene else {
                call.reject("画面を開けませんでした", "no_scene")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription, "manage_failed", error)
            }
        }
    }

    /* ── JS へ渡す形 ── */

    static func describe(_ result: VerificationResult<Transaction>) -> [String: Any] {
        let tx = result.unsafePayloadValue
        var verified = false
        if case .verified = result { verified = true }
        var o: [String: Any] = [
            "jws": result.jwsRepresentation,
            "transactionId": String(tx.id),
            "originalTransactionId": String(tx.originalID),
            "productId": tx.productID,
            "productType": tx.productType.rawValue,
            "purchaseDate": tx.purchaseDate.timeIntervalSince1970 * 1000,
            "verified": verified
        ]
        if let token = tx.appAccountToken { o["accountToken"] = token.uuidString.lowercased() }
        if let e = tx.expirationDate { o["expiresDate"] = e.timeIntervalSince1970 * 1000 }
        if tx.revocationDate != nil { o["revoked"] = true }
        if tx.isUpgraded { o["upgraded"] = true }
        return o
    }

    static func describe(product p: Product) -> [String: Any] {
        var o: [String: Any] = [
            "id": p.id,
            "title": p.displayName,
            "description": p.description,
            "displayPrice": p.displayPrice,
            "price": NSDecimalNumber(decimal: p.price).doubleValue,
            "type": p.type.rawValue
        ]
        if let s = p.subscription {
            o["groupId"] = s.subscriptionGroupID
            o["period"] = ["unit": unit(s.subscriptionPeriod.unit), "value": s.subscriptionPeriod.value]
        }
        return o
    }

    static func unit(_ u: Product.SubscriptionPeriod.Unit) -> String {
        switch u {
        case .day: return "day"
        case .week: return "week"
        case .month: return "month"
        case .year: return "year"
        @unknown default: return "unknown"
        }
    }
}

/** 読んだ商品（購入のたびに読み直さない） */
actor ProductCache {
    private var map: [String: Product] = [:]
    func put(_ list: [Product]) { for p in list { map[p.id] = p } }
    func get(_ id: String) -> Product? { map[id] }
}
