import UIKit
import WebKit
import Capacitor

extension Notification.Name {
    /// アプリのはじめの画面が出た（画面の側の合図。src/boot.ts）
    static let laruShown = Notification.Name("LaruShown")
}

/// 画面いっぱいの WebView。iOS 26 から、スクロールの端に OS が影（ぼかし）を重ねるようになった。
/// 見出しの帯と下のタブは、アプリの画面の側で作っているので、OS の影は出さない（時計の所に灰色の帯が出ていた。2026-12-22）
class LaruViewController: CAPBridgeViewController, WKScriptMessageHandler {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.configuration.userContentController.add(self, name: "laruStart")
        if #available(iOS 26.0, *), let scroll = webView?.scrollView {
            for effect in [scroll.topEdgeEffect, scroll.bottomEdgeEffect, scroll.leftEdgeEffect, scroll.rightEdgeEffect] { effect.isHidden = true }
        }
    }

    /// 画面の側からの合図は、これだけ（中身は使わない）
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "laruStart" { NotificationCenter.default.post(name: .laruShown, object: nil) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        keepClearOfWindowControls()
    }

    /// iPad で開いたとき（iPhone 用のアプリなので、窓の中に出る）：左上の窓の操作（3 つの点）が見出しの「戻る」に、
    /// 右下の「大きくする」「回す」の丸いボタンが下のタブに重なる。その分だけ安全領域を広げて、画面の側（env(safe-area-inset-…)）へ伝える。
    /// iPhone・iOS 25 までの iPad（ボタンはアプリの外に出る）・Mac では何もしない（2026-12-22）
    private func keepClearOfWindowControls() {
        guard #available(iOS 26.0, *), let window = view.window,
              UIDevice.current.model.hasPrefix("iPad"), UIDevice.current.userInterfaceIdiom == .phone, !ProcessInfo.processInfo.isiOSAppOnMac else { return }
        let base = window.safeAreaInsets                                                   // 窓の値で比べる（自分で広げた分を、もう一度足さない）
        let clear = window.edgeInsets(for: .safeArea(cornerAdaptation: .vertical))         // 窓の角（窓の操作）を避けた値
        let extra = UIEdgeInsets(top: max(0, clear.top - base.top), left: 0,
                                 bottom: max(0, LaruViewController.compatButtonsHeight - base.bottom), right: 0)
        if additionalSafeAreaInsets != extra { additionalSafeAreaInsets = extra }
    }

    /// 右下の丸いボタンの上の端まで（窓の下から）。OS から値を取る方法が無いので、iPadOS 27.3 の写真で測った値
    private static let compatButtonsHeight: CGFloat = 68
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var themeObserver: NSObjectProtocol?
    private var startCover: UIView?
    private var shownObserver: NSObjectProtocol?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = LaruViewController()
        applyTheme()
        themeObserver = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.applyTheme() }
        window?.makeKeyAndVisible()
        coverUntilShown()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    /// 端末の起動の画面（LaunchScreen）と同じ絵を、アプリのはじめの画面が出るまで、上に重ねておく（2026-12-31）。
    /// WebView がはじめの 1 枚を描くまでは、何も無い白い画面になるため。合図（laruShown）が届いたら、すっと外す。
    /// 届かないときも 6 秒で外す（下には、同じマークの画面（index.html の #boot）がある）
    private func coverUntilShown() {
        guard let window, let cover = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view else { return }
        cover.frame = window.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.isUserInteractionEnabled = false
        cover.accessibilityElementsHidden = true
        if window.traitCollection.userInterfaceStyle == .dark { cover.backgroundColor = UIColor(red: 5 / 255, green: 11 / 255, blue: 20 / 255, alpha: 1) }   // src/style.css の暗い画面の地の色
        window.addSubview(cover)
        startCover = cover
        shownObserver = NotificationCenter.default.addObserver(forName: .laruShown, object: nil, queue: .main) { [weak self] _ in self?.uncover() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.uncover() }
    }

    private func uncover() {
        guard let cover = startCover else { return }
        startCover = nil
        if let shownObserver { NotificationCenter.default.removeObserver(shownObserver) }
        shownObserver = nil
        UIView.animate(withDuration: 0.25, animations: { cover.alpha = 0 }, completion: { _ in cover.removeFromSuperview() })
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
        if let shownObserver { NotificationCenter.default.removeObserver(shownObserver) }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
