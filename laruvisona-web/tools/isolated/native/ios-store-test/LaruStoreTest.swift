import Security
import StoreKit
import StoreKitTest
import UIKit
import WebKit
import XCTest

/*
  アプリ内課金の通し（手元の StoreKit の試験）。2026-12-22
  ・アプリの中で動く試験（TEST_HOST＝App.app）。画面（WebView）のボタンを押して、買う・上のプランへ・下のプランへ・自動更新を止める・戻す・更新・
    追加の件数・承認待ち・買えなかったとき・返金を、本物の StoreKit 2 の部品（plugins/laru-store）を通して確かめる
  ・ストアは Xcode の手元の試験（SKTestSession と Laru.storekit）。本物の App Store・お金は、いっさい動かない
  ・ログインは偽物の larubot（127.0.0.1:9810）、HP のサーバーは控えた答えと替え玉（hp-replay.mjs の --store）
  ・はじめに「この iPhone に保存する」（plugins/laru-keep：Keychain）も通す（testKeep）。シミュレーターでは、Face ID・パスコードの確かめは出ないことがある（本物の確かめは、実機で見る）
  ・この部品は、検証用の作業コピーにだけ足す（add-target.mjs）。ストアに出すアプリには入らない
*/
final class LaruStoreTest: XCTestCase {
    private struct Fail: Error, CustomStringConvertible { let description: String; init(_ s: String) { description = s } }
    private static var lines: [String] = []
    private static var shots = 0
    private var ng = 0
    /// 手元のストアは、アプリがストアに触る前に始める（あとから始めると、アプリの側は Apple の試しの環境のままになる）
    private static var store: SKTestSession?
    override class func setUp() {
        super.setUp()
        store = try? SKTestSession(configurationFileNamed: "Laru")
        store?.resetToDefaultState(); store?.disableDialogs = true; store?.clearTransactions()
    }
    private let out = ProcessInfo.processInfo.environment["LARU_OUT"].map { URL(fileURLWithPath: $0) }

    private func log(_ s: String) {
        print("LARUTEST \(s)")
        Self.lines.append(s)
        if let out { try? (Self.lines.joined(separator: "\n") + "\n").write(to: out.appendingPathComponent("store-test.log"), atomically: true, encoding: .utf8) }
    }
    private func check(_ name: String, _ ok: Bool, _ extra: String = "") {
        log("\(ok ? "OK  " : "NG  ") \(name)\(ok ? "" : "　\(extra)")")
        if !ok { ng += 1 }
        XCTAssertTrue(ok, "\(name) \(extra)")
    }

    /* ── 画面 ── */
    @MainActor private func find(_ v: UIView) -> WKWebView? {
        if let w = v as? WKWebView { return w }
        for s in v.subviews { if let w = find(s) { return w } }
        return nil
    }
    @MainActor private func web() async throws -> WKWebView {
        for _ in 0..<100 {
            for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
                for w in scene.windows { if let v = find(w) { return v } }
            }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        throw Fail("WebView が見つからない")
    }
    @MainActor private func js(_ body: String) async throws -> Any? {
        try await web().callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
    }
    @MainActor private func text(_ id: String) async -> String {
        ((try? await js("return document.querySelector('[data-testid=\"\(id)\"]')?.innerText ?? ''")) as? String) ?? ""
    }
    @MainActor private func shot(_ name: String) async {
        guard let out, let v = try? await web() else { return }
        Self.shots += 1
        if let image = try? await v.takeSnapshot(configuration: nil), let png = image.pngData() {
            try? png.write(to: out.appendingPathComponent(String(format: "store-%02d-%@.png", Self.shots, name)))
        }
    }
    @MainActor private func until(_ what: String, _ condition: String, _ seconds: Double = 20) async throws {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if ((try? await js("return !!(\(condition))")) as? Bool) == true { return }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        let seen = ((try? await js("return document.querySelector('main')?.innerText ?? document.body.innerText")) as? String) ?? ""
        await shot("NG")
        throw Fail("\(what)：時間切れ　\(seen.prefix(400).replacingOccurrences(of: "\n", with: " "))")
    }
    private func has(_ id: String, _ part: String) -> String { "(document.querySelector('[data-testid=\"\(id)\"]')?.innerText ?? '').includes('\(part)')" }
    private func there(_ id: String) -> String { "document.querySelector('[data-testid=\"\(id)\"]')" }
    @MainActor private func tap(_ id: String) async throws {
        try await until("「\(id)」が出る", "\(there(id)) && !\(there(id)).disabled")
        _ = try await js("document.querySelector('[data-testid=\"\(id)\"]').click(); return true")
        try await Task.sleep(nanoseconds: 300_000_000)
    }
    @MainActor private func step(_ name: String, _ body: @MainActor () async throws -> Void) async {
        do { try await body() } catch { check(name, false, String(describing: error)) }
    }

    @MainActor private func signIn() async throws {
        try await until("ログインの画面", "document.querySelector('#email')", 60)
        _ = try await js("""
        const fill = (s, v) => { const e = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); };
        fill('#email', 'owner@example.com'); fill('#password', 'Passw0rd-101'); document.querySelector('form.login-form button[type="submit"]').click(); return true
        """)
        try await passConsent()
    }
    /// 初めてのログインで出る「AI に送る内容」に答えて、ホームへ（2 回目からは出ない）
    @MainActor private func passConsent() async throws {
        try await until("ホームか、AI の同意", "\(there("ai-yes")) || \(there("home-summary"))", 60)
        if ((try? await js("return !!(\(there("ai-yes")))")) as? Bool) == true { try await tap("ai-yes") }
        try await until("ホーム", there("home-summary"), 60)
    }
    @MainActor private func native(_ method: String, _ options: String = "{}") async -> String {
        ((try? await js("try { return JSON.stringify(await window.Capacitor.nativePromise('LaruKeep', '\(method)', \(options)) ?? null) } catch (e) { return 'ERR ' + (e?.code ?? '') + ' ' + (e?.message ?? '') + ' ' + JSON.stringify(e?.data ?? null) }")) as? String) ?? "(答えなし)"
    }

    /* ── 「この iPhone に保存する」（plugins/laru-keep）。2026-12-22 ── */
    @MainActor func testKeep() async throws {
        await step("プラグイン：置く・読む・消す") {
            try await until("ログインの画面", "document.querySelector('#email')", 60)
            let info = await native("info"); log("     端末の答え：\(info)")
            check("使える端末と答える", info.contains("\"available\":true"), info)
            let bad = await native("save", "{ account: '', secret: 'x' }"); check("空のものは置かない", bad.hasPrefix("ERR INVALID"), bad)
            let none = await native("read", "{ reason: '試し' }"); check("何も無いとき", none.hasPrefix("ERR NOT_FOUND"), none)
            let saved = await native("save", "{ account: 'a@example.com', secret: '日本語-Pass✓-1' }"); check("置ける", !saved.hasPrefix("ERR"), saved)
            let again = await native("save", "{ account: 'b@example.com', secret: '2 つ目' }"); check("置き直せる（1 組だけ）", !again.hasPrefix("ERR"), again)
            // 中身は読まずに、置き方だけを見る（この端末だけ・同期しない・本人の確かめつき）
            var found: CFTypeRef?
            let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "jp.laruvisona.laru.saved-login", kSecReturnAttributes as String: true, kSecMatchLimit as String: kSecMatchLimitAll]
            let st = SecItemCopyMatching(q as CFDictionary, &found); let rows = (found as? [[String: Any]]) ?? []
            check("Keychain に 1 つだけ・本人の確かめつき・同期しない", st == errSecSuccess && rows.count == 1 && rows.first?[kSecAttrAccessControl as String] != nil && (rows.first?[kSecAttrSynchronizable as String] as? Bool ?? false) == false, "\(st) \(rows.count) \(rows.first?.keys.sorted().joined(separator: ",") ?? "")")
            let got = await native("read", "{ reason: '試し' }"); check("読める（あとから置いた方）", got.contains("b@example.com") && got.contains("2 つ目"), got)
            let gone = await native("remove"); check("消せる", !gone.hasPrefix("ERR"), gone)
            let after = await native("read", "{ reason: '試し' }"); check("消したあと", after.hasPrefix("ERR NOT_FOUND"), after)
        }
        await step("画面：保存してログイン → ログアウト → 保存した情報だけでログイン") {
            _ = try? await js("setTimeout(() => location.reload(), 50); return true"); try await Task.sleep(nanoseconds: 2_000_000_000)
            try await until("切り替え", there("keep"), 30); await shot("keep-off")
            check("初めは切ってある", ((try? await js("return \(there("keep")).getAttribute('aria-checked')")) as? String) == "false")
            try await tap("keep"); try await signIn()
            try await tap("account-top"); try await until("保存した印", there("saved-row"), 30); let row = await text("saved-row"); log("     アカウントの画面：\(row.replacingOccurrences(of: "\n", with: " / "))")
            try await tap("logout"); try await until("保存したログイン", "\(there("saved-open")) && !\(there("saved-login")).hidden", 30); await shot("keep-saved")
            let label = await text("saved-open"); check("ボタンの名前", label.hasSuffix("でログイン"), label)
            try await tap("saved-open"); try await passConsent(); check("保存した情報だけでログインできる", true); await shot("keep-home")
            try await tap("account-top"); try await tap("saved-drop"); try await until("印が消える", "!\(there("saved-row"))", 20)
            let after = await native("read", "{ reason: '試し' }"); check("アカウントの画面から消すと、Keychain からも消える", after.hasPrefix("ERR NOT_FOUND"), after)
            try await tap("logout"); try await until("いつもの欄", "document.querySelector('#password')?.offsetParent", 30); check("消したあとは、いつもの欄", true)
        }
    }

    /* ── ストア（手元の試験） ── */
    private func owned() async -> [String: Transaction] {
        var map: [String: Transaction] = [:]
        for await r in Transaction.currentEntitlements { let t = r.unsafePayloadValue; map[t.productID] = t }
        return map
    }
    private func unfinished() async -> Int {
        var n = 0
        for await _ in Transaction.unfinished { n += 1 }
        return n
    }
    private func day(_ d: Date?) -> String {
        guard let d else { return "?" }
        let c = Calendar(identifier: .gregorian).dateComponents(in: .current, from: d)
        return "\(c.year ?? 0)年\(c.month ?? 0)月\(c.day ?? 0)日"
    }

    @MainActor func testPurchases() async throws {
        let session = try XCTUnwrap(Self.store)
        let base = "jp.laruvisona.laru."

        await step("ログイン") { try await signIn(); check("ログイン（偽物の larubot）", true) }
        // 契約の無い会社へ替えてから買う。はじめの会社（cmp_test）には、偽物の larubot が App Store の契約を持たせている。この端末の購入ではないので、
        // アプリは「別の Apple ID で買ったもの」として、買う・替えるを止める（正しい動き）。会社は、起こす側が /__test/member で足しておく
        await step("契約の無い会社へ替える") {
            try await tap("account-top"); try await tap("company-cmp_st")
            try await until("替えた会社のホーム", there("home-summary"), 60)
            try await tap("account-top")
            try await until("いまの会社", has("company-current", "購入の試しの会社"), 30)
            try await tap("nav-back"); try await until("ホームへ戻る", there("home-summary"), 30)
            check("契約の無い会社へ替えられる", true)
        }
        await step("買う") {
            try await tap("account-top"); try await tap("open-plans")
            try await until("値段が出る", "document.querySelectorAll('[data-testid=\"plans-list-hp\"] .plan-price strong').length === 5")
            let price = await self.text("plan-hp-hp")
            check("値段は StoreKit から（HP単体 2,180 円）", price.contains("2,180"), price)
            await shot("plans")
            try await tap("buy-hp-hp"); try await until("買ったあとの次の更新日", there("plan-renew-hp"), 40)
            let mine = await owned()[base + "hp.hp.monthly"]
            let line = await text("plan-renew-hp")
            check("StoreKit に購入がある（札つき）", mine?.appAccountToken?.uuidString.lowercased() == "11111111-2222-4333-8444-555555555555", String(describing: mine?.appAccountToken))
            check("次の更新日（StoreKit の更新の情報から）", line == "次の更新日 \(day(mine?.expirationDate))", "\(line) / \(day(mine?.expirationDate))")
            let note = await text("plans-note"); check("買った知らせ", note.contains("ご契約を受け付けました"), note)
            let left = await unfinished(); check("サーバーが受け取った取引は、終えてある", left == 0, "\(left)")
            await shot("bought")
        }
        await step("上のプランへ") {
            try await tap("buy-hp-hp-bot"); try await until("すぐ替わる", has("plan-renew-hp-bot", "次の更新日"), 40)
            let all = await owned().keys.sorted()
            check("持っているのは、上のプラン 1 つだけ", all == [base + "hp.hp_bot.monthly"], all.joined(separator: ","))
            await shot("upgraded")
        }
        await step("下のプランへ") {
            try await tap("buy-hp-lite"); try await until("次の更新から、の知らせ", has("plans-note", "更新から「Lite」に変わります"), 40)
            let end = day(await owned()[base + "hp.hp_bot.monthly"]?.expirationDate)
            let note = await text("plans-note"), card = await text("plan-renew-hp-bot"), button = await text("buy-hp-lite")
            check("いつから替わるか（知らせ・いまのプランのカード）", note.hasPrefix("\(end)の更新から") && card.hasPrefix("\(end)の更新から"), "\(note) / \(card) / \(end)")
            check("次になるプランは、押せない形", button == "次の更新から変わります", button)
            await shot("downgrade")
        }
        await step("自動更新を止める・戻す") {
            guard let tx = await owned()[base + "hp.hp_bot.monthly"] else { throw Fail("持っているプランが無い") }
            try session.disableAutoRenewForTransaction(identifier: UInt(tx.id))
            // 開いたままの画面が、自分で変わる（plugins/laru-store の renewal）。変わらなければ、開き直して見る
            var byItself = true
            do { try await until("開いたまま変わる", has("plan-renew-hp-bot", "で終わります"), 15) } catch { byItself = false }
            check("自動更新を止めると、開いている画面が自分で変わる", byItself)
            if !byItself { try await tap("nav-back"); try await tap("open-plans") }
            try await until("止めた様子", has("plan-renew-hp-bot", "で終わります"), 40)
            let card = await text("plan-renew-hp-bot"); check("使える最後の日と、戻し方", card.hasPrefix("\(day(tx.expirationDate))で終わります（自動更新はオフ）"), card)
            await shot("cancelled")
            try await tap("nav-back"); try await until("アカウントの一覧にも出る", has("contract-hp", "で終わります"), 40)
            let row = await text("contract-hp"); check("アカウントの一覧にも出る（サーバーへ渡した印から）", row.contains("で終わります"), row)
            await shot("account-cancelled")
            try session.enableAutoRenewForTransaction(identifier: UInt(tx.id))
            try await tap("open-plans"); try await until("戻した様子", "!(\(has("plan-renew-hp-bot", "で終わります"))) && \(there("plan-renew-hp-bot"))", 40)
            log("     戻したあと：\(await text("plan-renew-hp-bot"))")
        }
        await step("更新（次の期間）") {
            let before = await owned().values.first?.expirationDate
            try session.forceRenewalOfSubscription(productIdentifier: base + "hp.hp_bot.monthly")
            try await Task.sleep(nanoseconds: 4_000_000_000)
            let now = await owned()
            log("     更新のあと：\(now.map { "\($0.key.replacingOccurrences(of: base, with: "")) \(day($0.value.expirationDate))" }.joined(separator: ", "))（前は \(day(before))）")
            let left = await unfinished(); check("更新の取引も、サーバーへ渡して終える", left == 0, "\(left)")
            try await tap("nav-back"); try await tap("open-plans"); try await Task.sleep(nanoseconds: 1_500_000_000); await shot("renewed")
        }
        await step("追加の件数（消耗型）") {
            try await tap("plans-call"); try await until("追加の件数", there("buy-call-extra_10")); try await tap("buy-call-extra_10")
            try await until("足した知らせ", has("plans-note", "追加しました"), 40)
            let left = await unfinished(); check("追加の件数を買える・終えてある", left == 0, "\(left)")
            await shot("credits")
        }
        await step("承認待ち（ファミリーの承認など）") {
            session.askToBuyEnabled = true
            try await tap("plans-seo"); try await until("SEO のプラン", there("buy-seo-lite")); try await tap("buy-seo-lite")
            try await until("待っている知らせ", has("plans-note", "承認を待っています"), 40); await shot("pending")
            check("承認待ちの知らせ", true)
            if let waiting = session.allTransactions().first(where: { $0.pendingAskToBuyConfirmation }) { try session.approveAskToBuyTransaction(identifier: waiting.identifier) } else { log("     承認待ちの取引が見つからない") }
            session.askToBuyEnabled = false
            try await Task.sleep(nanoseconds: 4_000_000_000)
            let got = await owned()[base + "seo.lite.monthly"] != nil, left = await unfinished()
            check("承認されると、自分で受け取って渡す", got && left == 0, "持っている \(got)・残り \(left)")
        }
        await step("買えなかったとき") {
            session.failTransactionsEnabled = true; session.failureError = .unknown
            try await tap("plans-bot"); try await until("LARUbot のプラン", there("buy-bot-professional")); try await tap("buy-bot-professional")
            try await until("わけが出る", "(document.querySelector('[data-testid=\"plans-note\"]')?.innerText ?? '').length > 0 && !\(has("plans-note", "手続きをしています"))", 40)
            session.failTransactionsEnabled = false
            let note = await text("plans-note"); check("買えなかった知らせ（買えたことにしない）", note.contains("購入できませんでした") || note.contains("できません"), note)
            await shot("failed")
        }
        await step("返金") {
            guard let tx = await owned()[base + "seo.lite.monthly"] else { throw Fail("SEO のプランを持っていない") }
            try session.refundTransaction(identifier: UInt(tx.id))
            try await Task.sleep(nanoseconds: 4_000_000_000)
            let gone = await owned()[base + "seo.lite.monthly"] == nil, left = await unfinished()
            check("返金されると、持っていないことになり、サーバーにも渡す", gone && left == 0, "無くなった \(gone)・残り \(left)")
        }
        log("== \(ng == 0 ? "すべて OK" : "\(ng) 件 NG")")
    }
}
