import Foundation
import Capacitor
import LocalAuthentication
import Security

/*
  「この iPhone に保存する」：ログインのメールアドレスとパスワードを、この端末の Keychain に 1 組だけ置く。2026-12-22
  - 取り出すときは、かならず Face ID・Touch ID・パスコードで本人を確かめる。確かめるのは Keychain の側（SecAccessControl の userPresence）で、
    アプリの側の確かめだけに頼らない
  - この端末だけ（iCloud キーチェーン・ほかの端末へのバックアップには入らない）。端末のパスコードを外すと、iOS が消す
  - パスワードは、記録（ログ）にも、エラーの文にも出さない
*/
@objc(LaruKeepPlugin)
public class LaruKeepPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LaruKeepPlugin"
    public let jsName = "LaruKeep"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private let service = "jp.laruvisona.laru.saved-login"
    private let queue = DispatchQueue(label: "jp.laruvisona.laru.keep", qos: .userInitiated)

    private var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
    }

    /// この端末で使えるか（パスコードを設定しているか）と、何で確かめるか
    @objc func info(_ call: CAPPluginCall) {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else {
            call.resolve(["available": false, "kind": "none"])
            return
        }
        var kind = "passcode"
        if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) {
            switch context.biometryType {
            case .faceID: kind = "face"
            case .touchID: kind = "touch"
            default: kind = "other"
            }
        }
        call.resolve(["available": true, "kind": kind])
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let account = call.getString("account"), !account.isEmpty,
              let secret = call.getString("secret"), !secret.isEmpty else {
            call.reject("invalid", "INVALID")
            return
        }
        queue.async { [self] in
            // シミュレーターには端末のパスコードが無いので、試すときだけ、条件をゆるめる
            #if targetEnvironment(simulator)
            let when = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            #else
            let when = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
            #endif
            guard let access = SecAccessControlCreateWithFlags(nil, when, .userPresence, nil) else {
                call.reject("unavailable", "UNAVAILABLE")
                return
            }
            SecItemDelete(item as CFDictionary)
            var add = item
            add[kSecAttrAccount as String] = account
            add[kSecValueData as String] = Data(secret.utf8)
            add[kSecAttrAccessControl as String] = access
            let status = SecItemAdd(add as CFDictionary, nil)
            if status == errSecSuccess { call.resolve() } else { call.reject("not saved", "NOT_SAVED", nil, ["status": Int(status)]) }
        }
    }

    /// 本人を確かめてから取り出す。reason：Touch ID・パスコードの画面に出る文（Face ID のときは Info.plist の文）
    @objc func read(_ call: CAPPluginCall) {
        let context = LAContext()
        context.localizedReason = call.getString("reason") ?? "ログインの情報を使うため"
        var query = item
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = true
        query[kSecReturnAttributes as String] = true
        query[kSecUseAuthenticationContext as String] = context
        queue.async {
            var found: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &found)
            switch status {
            case errSecSuccess:
                guard let row = found as? [String: Any], let account = row[kSecAttrAccount as String] as? String,
                      let data = row[kSecValueData as String] as? Data, let secret = String(data: data, encoding: .utf8) else {
                    call.reject("not found", "NOT_FOUND")
                    return
                }
                call.resolve(["account": account, "secret": secret])
            case errSecItemNotFound:
                call.reject("not found", "NOT_FOUND")
            case errSecUserCanceled:
                call.reject("canceled", "CANCELED")
            default:
                call.reject("failed", "FAILED", nil, ["status": Int(status)])
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        queue.async { [self] in
            let status = SecItemDelete(item as CFDictionary)
            if status == errSecSuccess || status == errSecItemNotFound { call.resolve() } else { call.reject("not removed", "NOT_REMOVED") }
        }
    }
}
