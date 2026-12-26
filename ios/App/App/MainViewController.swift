import UIKit
import Capacitor

// Registration here is the ONLY thing that makes an app-target plugin exist to
// the web layer. A plugin missing from this list still compiles, still passes
// CI, and Capacitor.isPluginAvailable() simply answers false — which JS bridges
// treat as "feature not present" and silently no-op. That is how Spotlight
// indexing shipped dead the first time: the class was written, compiled, and
// never registered.
class MainViewController: CAPBridgeViewController {
    /// The "Done" bar is 68pt with the home indicator; no keyboard is this low.
    private static let barOnlyBelow: CGFloat = 120
    /// How long after a whole keyboard or a new window size a bar-only report
    /// is taken for a slip.
    private static let settling: TimeInterval = 2
    private var wholeKeyboard: CGFloat = 0
    private var wholeKeyboardUntil = Date.distantPast
    private var keyboardFit: DispatchWorkItem?

    override func capacitorDidLoad() {
        paintLaunchBackground()
        watchKeyboard()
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
    /// up, iOS sometimes ends with a report of the "Done" bar alone (68pt) while
    /// the whole keyboard is on screen, and the page then ran on under the keys.
    /// So a bar-only report that comes right after a whole keyboard, or right
    /// after the window changed size with one up, is not believed: the web view
    /// is held to the whole keyboard's height until iOS says it is hidden.
    private func watchKeyboard() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(keyboardWillShow),
                           name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardWillHide),
                           name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        guard wholeKeyboard > 0 else { return }
        wholeKeyboardUntil = Date() + Self.settling
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.scheduleKeyboardFit(after: 0.6) }
    }

    @objc private func keyboardWillShow(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let isBarOnly = frame.height < Self.barOnlyBelow
        if !isBarOnly {
            wholeKeyboard = frame.height
            wholeKeyboardUntil = Date() + Self.settling
        } else if Date() > wholeKeyboardUntil {
            wholeKeyboard = 0   // a hardware keyboard: the bar really is all there is
        }
        NSLog("KeyboardFit: reported %@, whole keyboard %.0f", NSCoder.string(for: frame), wholeKeyboard)
        // The plugin resizes 0.2 seconds after the report's own duration.
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
        scheduleKeyboardFit(after: duration + 0.35)
    }

    @objc private func keyboardWillHide() {
        wholeKeyboard = 0
        keyboardFit?.cancel()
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
        guard UIDevice.current.userInterfaceIdiom == .phone, wholeKeyboard > 0,
              let webView = webView, let window = webView.window
        else { return }
        let height = window.bounds.height - webView.frame.minY - wholeKeyboard
        guard height > 0, abs(height - webView.frame.height) > 1 else { return }
        NSLog("KeyboardFit: web view %.0f -> %.0f high", webView.frame.height, height)
        webView.frame.size.height = height
    }
}
