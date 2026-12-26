import UIKit
import Capacitor

// Registration here is the ONLY thing that makes an app-target plugin exist to
// the web layer. A plugin missing from this list still compiles, still passes
// CI, and Capacitor.isPluginAvailable() simply answers false — which JS bridges
// treat as "feature not present" and silently no-op. That is how Spotlight
// indexing shipped dead the first time: the class was written, compiled, and
// never registered.
class MainViewController: CAPBridgeViewController {
    private var keyboardFit: DispatchWorkItem?

    override func capacitorDidLoad() {
        paintLaunchBackground()
        fitAboveKeyboard()
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        bridge?.registerPluginInstance(VaultSsePlugin())
        bridge?.registerPluginInstance(SpotlightPlugin())
        bridge?.registerPluginInstance(SecureStorePlugin())
        bridge?.registerPluginInstance(DirectAccessPlugin())
        bridge?.registerPluginInstance(ICloudPlugin())
        bridge?.registerPluginInstance(BillingBridgePlugin())
    }

    /// The web view IS this controller's view (Capacitor's loadView), and until
    /// the page paints its first frame the web view's own background is what
    /// shows. Capacitor makes that `systemBackground` when capacitor.config sets
    /// no colour: white in light mode, a white flash between the dark launch
    /// screen and the app. Paint it the launch screen's colour instead, so the
    /// launch screen simply continues until the page appears.
    ///
    /// LaunchBackground has a light and a dark appearance, matching the two
    /// Splash images, which a single capacitor.config colour cannot. Called from
    /// capacitorDidLoad: after the web view exists, before the page loads.
    /// The same function as lastGLANCE's BridgeViewController.
    private func paintLaunchBackground() {
        guard let launch = UIColor(named: "LaunchBackground") else { return }
        view.backgroundColor = launch
        webView?.isOpaque = false
        webView?.backgroundColor = launch
        webView?.scrollView.backgroundColor = launch
    }

    // MARK: Keyboard

    /// The keyboard plugin (resize: native) shortens the web view by whatever
    /// the last keyboardWillShow said. Unfolding an iPhone Duo with the keyboard
    /// up sends one report for the whole keyboard and one for the "Done" bar
    /// alone, in either order, and when the bar's came last the page ran on under
    /// the keys. So once the reports and the plugin's own delayed resize are
    /// over, hold the web view to where UIKit itself says the keyboard starts.
    private func fitAboveKeyboard() {
        for name in [UIResponder.keyboardWillShowNotification,
                     UIResponder.keyboardDidShowNotification,
                     UIResponder.keyboardDidChangeFrameNotification] {
            NotificationCenter.default.addObserver(
                self, selector: #selector(keyboardMoved), name: name, object: nil)
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The guide follows the keyboard from when it is first asked for.
        _ = view.window?.keyboardLayoutGuide
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.scheduleKeyboardFit(after: 0.6) }
    }

    @objc private func keyboardMoved(_ note: Notification) {
        // The plugin resizes this long after a report, plus 0.2 seconds.
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
        scheduleKeyboardFit(after: duration + 0.35)
    }

    private func scheduleKeyboardFit(after delay: TimeInterval) {
        keyboardFit?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.fitWebViewToKeyboard() }
        keyboardFit = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func fitWebViewToKeyboard() {
        // On an iPad the plugin has rules of its own (Stage Manager, a floating
        // keyboard).
        guard UIDevice.current.userInterfaceIdiom == .phone,
              let webView = webView, let window = webView.window, let parent = webView.superview
        else { return }
        window.layoutIfNeeded()
        let keyboard = window.keyboardLayoutGuide.layoutFrame
        // With no keyboard the guide is the bottom safe area: nothing to correct.
        guard keyboard.height > window.safeAreaInsets.bottom + 1 else { return }
        let top = parent.convert(keyboard, from: window).minY
        let height = top - webView.frame.minY
        guard height > 0, abs(height - webView.frame.height) > 1 else { return }
        NSLog("KeyboardFit: web view %.0f -> %.0f high", webView.frame.height, height)
        webView.frame.size.height = height
    }
}
