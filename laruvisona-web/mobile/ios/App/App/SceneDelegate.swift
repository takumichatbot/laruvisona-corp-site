import UIKit
import Capacitor

/// 画面いっぱいの WebView。iOS 26 から、スクロールの端に OS が影（ぼかし）を重ねるようになった。
/// 見出しの帯と下のタブは、アプリの画面の側で作っているので、OS の影は出さない（時計の所に灰色の帯が出ていた。2026-12-22）
class LaruViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if #available(iOS 26.0, *), let scroll = webView?.scrollView {
            for effect in [scroll.topEdgeEffect, scroll.bottomEdgeEffect, scroll.leftEdgeEffect, scroll.rightEdgeEffect] { effect.isHidden = true }
        }
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var themeObserver: NSObjectProtocol?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = LaruViewController()
        applyTheme()
        themeObserver = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.applyTheme() }
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    /// 画面の色（アカウントと契約の「画面の色」）を、キーボード・確かめ・写真の選択など、OS が出す部品にもそろえる。
    /// アプリの画面（src/theme.ts）が Preferences に残した値を読む：light（標準）・dark・system（端末に合わせる）
    private func applyTheme() {
        let style: UIUserInterfaceStyle
        switch UserDefaults.standard.string(forKey: "CapacitorStorage.laru.app.theme") {
        case "dark": style = .dark
        case "system": style = .unspecified
        default: style = .light
        }
        if window?.overrideUserInterfaceStyle != style { window?.overrideUserInterfaceStyle = style }
    }

    deinit {
        if let themeObserver { NotificationCenter.default.removeObserver(themeObserver) }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
