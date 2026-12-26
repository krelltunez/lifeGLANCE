import UIKit
import SwiftUI
import Capacitor

// Registration here is the ONLY thing that makes an app-target plugin exist to
// the web layer. A plugin missing from this list still compiles, still passes
// CI, and Capacitor.isPluginAvailable() simply answers false — which JS bridges
// treat as "feature not present" and silently no-op. That is how Spotlight
// indexing shipped dead the first time: the class was written, compiled, and
// never registered.
class MainViewController: CAPBridgeViewController {
    /// How tall the page may be: the window less the keyboard. Nil until measured.
    private var roomAboveKeyboard: CGFloat?
    private var keyboardProbe: UIHostingController<KeyboardProbe>?
    private var webViewFrame: NSKeyValueObservation?

    override func capacitorDidLoad() {
        paintLaunchBackground()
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

    /// Holds the web view above the keyboard, by the room SwiftUI finds there.
    /// The same as lastGLANCE's BridgeViewController.
    ///
    /// Not by the keyboard's own reports, which is how the keyboard plugin does
    /// it (hence its resize: none in capacitor.config.js). While an iPhone Duo
    /// unfolds with the keyboard up, some arrive with their axes swapped, some
    /// for the old window's width, and the last can be for the "Done" bar alone.
    ///
    /// The web view is this controller's view, so the probe cannot be inside it:
    /// it would shrink along with it. It lies behind it, in the window.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard keyboardProbe == nil, let window = view.window else { return }
        let probe = UIHostingController(rootView: KeyboardProbe { [weak self] height in
            self?.roomAboveKeyboard = height
            self?.fitWebView()
        })
        probe.view.backgroundColor = .clear
        probe.view.isUserInteractionEnabled = false
        probe.view.accessibilityElementsHidden = true
        probe.view.frame = window.bounds
        probe.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.insertSubview(probe.view, at: 0)
        keyboardProbe = probe
        // Whatever else sizes the web view (a turn, a fold), it is fitted again.
        webViewFrame = webView?.observe(\.frame) { [weak self] _, _ in self?.fitWebView() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        fitWebView()
    }

    private func fitWebView() {
        guard let webView = webView, let window = webView.window, let room = roomAboveKeyboard else { return }
        let height = min(room, window.bounds.height) - webView.frame.minY
        guard height > 0, abs(height - webView.frame.height) > 1 else { return }
        NSLog("KeyboardFit: room %.0f of %.0f, web view %.0f -> %.0f",
              room, window.bounds.height, webView.frame.height, height)
        webView.frame.size.height = height
    }
}

/// An empty view that reports its height: the whole window's, less the keyboard.
/// Only the container's safe area is ignored; the page clears that itself.
private struct KeyboardProbe: View {
    let onHeight: (CGFloat) -> Void

    var body: some View {
        GeometryReader { room in
            Color.clear
                .onAppear { onHeight(room.size.height) }
                .onChange(of: room.size.height) { onHeight($0) }
        }
        .ignoresSafeArea(.container)
    }
}
