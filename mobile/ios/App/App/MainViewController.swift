import UIKit
import Capacitor

/// The app's web view, plus the plugins that live in the app itself rather than in an npm package.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(StashboxARPlugin())
    }
}
