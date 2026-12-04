import Foundation
import UIKit
import AVFoundation
import ARKit
import SceneKit
import Capacitor

/**
 * Native AR scanner for the AR tab (iPhone only). ARKit finds the covers; the web page draws every button, sheet and
 * hint on top, and this plugin only draws what sits ON a cover (a video, a gallery picture or a song's artwork / clip).
 *
 * The cover list is the same one the web scanner at ar.stashbox.com reads (each trigger's 8th Wall target JSON has
 * the grayscale "luminance" image, a 3:4 crop of the cover). The page sends the list; this plugin downloads those
 * images (kept in Caches, so a second visit starts at once) and turns them into ARKit reference images. New covers
 * need no app update.
 *
 * ARKit watches at most `groupSize` (100) covers at a time. A bigger list is split into groups that take turns every
 * few seconds while no cover is in view, so the whole library can be scanned.
 *
 * Units on a cover: 1 = the height of the target image, (0, 0) is its centre, x to the right, y up. That is how the
 * web scanner (8th Wall) places things too, so a trigger's placement { x, y, s } means the same here.
 *
 * Events: "progress" { loaded, total }, "found" { name }, "lost" { name }, "focus" { name } (several covers in view:
 * the one nearest the middle of the screen, after it has been nearest twice in a row), "error" { message }.
 */
@objc(StashboxARPlugin)
public class StashboxARPlugin: CAPPlugin, CAPBridgedPlugin, ARSCNViewDelegate {
    public let identifier = "StashboxARPlugin"
    public let jsName = "StashboxAR"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showOnCover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMuted", returnType: CAPPluginReturnPromise)
    ]

    /// Printed size we assume for the target image's height. A wrong guess only changes how far away ARKit thinks the
    /// cover is: anything drawn in cover units still lands exactly on the cover on screen.
    private static let assumedHeightMeters: CGFloat = 0.2
    private static let rotateSeconds: TimeInterval = 3
    private static let focusSeconds: TimeInterval = 0.3

    private var sceneView: ARSCNView?
    private var groups: [Set<ARReferenceImage>] = []
    private var groupIndex = 0
    private var maxTracked = 4
    private var rotateTimer: Timer?
    private var focusTimer: Timer?
    private var anchorNodes: [String: SCNNode] = [:]
    /// Covers whose 8th Wall image is stored turned a quarter (target properties.isRotated): ARKit lines the anchor up
    /// with the stored picture, so their content is turned back a quarter clockwise to sit upright on the printed cover.
    private var rotatedNames: Set<String> = []
    private var overlays: [String: CoverOverlay] = [:]
    private var tracked: Set<String> = []
    private var focused = ""
    private var challenger = ""
    private var challengerHits = 0
    private var runId = 0
    private var savedColors: [ObjectIdentifier: UIColor] = [:]
    private var savedViews: [UIView] = []
    private var savedOpaque = true

    // MARK: - JS methods

    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": ARImageTrackingConfiguration.isSupported])
    }

    /// targets: [{ name, image, rotated? }], groupSize?: number (default 100), maxTracked?: number (default 4),
    /// always?: [name] (covers watched in every group, e.g. the demo covers on elettro.com/ar; the rest take turns)
    @objc func start(_ call: CAPPluginCall) {
        guard ARImageTrackingConfiguration.isSupported else {
            call.reject("This iPhone can't run AR.", "unsupported")
            return
        }
        let raw = call.getArray("targets", JSObject.self) ?? []
        let targets: [(name: String, url: URL)] = raw.compactMap { t in
            guard let name = t["name"] as? String, let s = t["image"] as? String, let url = URL(string: s), url.scheme == "https" else { return nil }
            return (name, url)
        }
        let groupSize = max(1, min(100, call.getInt("groupSize") ?? 100))
        let always = Set(call.getArray("always", String.self) ?? [])
        rotatedNames = Set(raw.compactMap { t in (t["rotated"] as? Bool) == true ? t["name"] as? String : nil })
        maxTracked = max(1, min(8, call.getInt("maxTracked") ?? 4))

        cameraAllowed { [weak self] ok in
            guard let self = self else { return }
            guard ok else {
                call.reject("Camera access is off for Stashbox Radio. Turn it on in Settings.", "camera-denied")
                return
            }
            DispatchQueue.main.async {
                self.teardown()
                self.runId += 1
                let run = self.runId
                self.showCameraView()
                Task {
                    let images = await self.loadReferenceImages(targets, run: run)
                    await MainActor.run {
                        guard run == self.runId, let view = self.sceneView else { return }
                        self.groups = Self.makeGroups(images, always: always, size: groupSize)
                        self.groupIndex = 0
                        self.runSession(view, reset: true)
                        self.startTimers()
                        call.resolve(["count": images.count, "skipped": targets.count - images.count, "groups": self.groups.count])
                    }
                }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.runId += 1
            self.teardown()
            call.resolve()
        }
    }

    /// name, kind: "video" | "images" | "model" (builtin: "vinyl" | "solarpanel"), urls: [String], poster?: String, seconds?: number (gallery), fit?: "crop" | "fill" | "float",
    /// placement?: { x, y, s }, scale?: number, muted?: bool (default true), loop?: bool (default true)
    @objc func showOnCover(_ call: CAPPluginCall) {
        guard let name = call.getString("name") else { call.reject("name is required"); return }
        let urls = (call.getArray("urls", String.self) ?? []).compactMap { URL(string: $0) }.filter { $0.scheme == "https" }
        let placement = call.getObject("placement") ?? [:]
        let spec = CoverOverlay.Spec(
            kind: call.getString("kind") == "video" ? .video : call.getString("kind") == "model" ? .model : .images,
            builtin: call.getString("builtin") ?? "",
            urls: urls,
            poster: call.getString("poster").flatMap { URL(string: $0) },
            seconds: max(0.5, call.getDouble("seconds") ?? 3),
            fit: call.getString("fit") ?? "crop",
            x: CGFloat(Self.number(placement["x"]) ?? 0),
            y: CGFloat(Self.number(placement["y"]) ?? 0),
            s: CGFloat(Self.number(placement["s"]) ?? 1) * CGFloat(call.getDouble("scale") ?? 1),
            muted: call.getBool("muted") ?? true,
            loop: call.getBool("loop") ?? true
        )
        DispatchQueue.main.async {
            self.overlays[name]?.remove()
            let overlay = CoverOverlay(spec: spec)
            self.overlays[name] = overlay
            if let node = self.anchorNodes[name] { overlay.attach(to: node) }
            call.resolve()
        }
    }

    private static func number(_ v: Any?) -> Double? {
        if let n = v as? NSNumber { return n.doubleValue }
        if let d = v as? Double { return d }
        if let i = v as? Int { return Double(i) }
        return nil
    }

    @objc func clearCover(_ call: CAPPluginCall) {
        let name = call.getString("name")
        DispatchQueue.main.async {
            if let name = name {
                self.overlays.removeValue(forKey: name)?.remove()
            } else {
                self.overlays.values.forEach { $0.remove() }
                self.overlays.removeAll()
            }
            call.resolve()
        }
    }

    @objc func setMuted(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? ""
        let muted = call.getBool("muted") ?? true
        DispatchQueue.main.async {
            self.overlays[name]?.setMuted(muted)
            call.resolve()
        }
    }

    // MARK: - Camera view behind the web page

    private func cameraAllowed(_ done: @escaping (Bool) -> Void) {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: done(true)
        case .notDetermined: AVCaptureDevice.requestAccess(for: .video, completionHandler: done)
        default: done(false)
        }
    }

    private func showCameraView() {
        guard let webView = self.webView else { return }
        let view = ARSCNView(frame: webView.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.isUserInteractionEnabled = false
        view.automaticallyUpdatesLighting = false
        view.autoenablesDefaultLighting = true // the 3D models (videos and pictures use unlit materials)
        view.rendersContinuously = true
        view.delegate = self
        view.scene = SCNScene()
        webView.addSubview(view)
        webView.sendSubviewToBack(view)
        sceneView = view

        // The page goes see-through (the web side sets its own backgrounds to transparent too).
        savedOpaque = webView.isOpaque
        savedColors.removeAll()
        savedViews.removeAll()
        func clear(_ v: UIView) {
            if v === view { return }
            if let c = v.backgroundColor { savedColors[ObjectIdentifier(v)] = c }
            savedViews.append(v)
            v.backgroundColor = .clear
            v.subviews.forEach(clear)
        }
        webView.isOpaque = false
        clear(webView)
    }

    private func teardown() {
        rotateTimer?.invalidate(); rotateTimer = nil
        focusTimer?.invalidate(); focusTimer = nil
        overlays.values.forEach { $0.remove() }
        overlays.removeAll()
        anchorNodes.removeAll()
        tracked.removeAll()
        focused = ""; challenger = ""; challengerHits = 0
        groups = []
        if let view = sceneView {
            view.session.pause()
            view.delegate = nil
            view.removeFromSuperview()
            sceneView = nil
            if let webView = self.webView {
                webView.isOpaque = savedOpaque
                for v in savedViews { v.backgroundColor = savedColors[ObjectIdentifier(v)] }
            }
            savedViews.removeAll()
            savedColors.removeAll()
        }
    }

    // MARK: - Reference images

    private func loadReferenceImages(_ targets: [(name: String, url: URL)], run: Int) async -> [ARReferenceImage] {
        var out: [ARReferenceImage] = []
        var loaded = 0
        let batch = 8
        for start in stride(from: 0, to: targets.count, by: batch) {
            if run != runId { return [] }
            let slice = Array(targets[start ..< min(start + batch, targets.count)])
            let got = await withTaskGroup(of: (Int, ARReferenceImage?).self, returning: [ARReferenceImage?].self) { group in
                for (i, t) in slice.enumerated() {
                    group.addTask { (i, await StashboxARPlugin.referenceImage(name: t.name, url: t.url)) }
                }
                var results = [ARReferenceImage?](repeating: nil, count: slice.count)
                for await (i, image) in group { results[i] = image }
                return results
            }
            out.append(contentsOf: got.compactMap { $0 })
            loaded += slice.count
            notifyListeners("progress", data: ["loaded": loaded, "total": targets.count])
        }
        return out
    }

    /// Groups of at most `size` covers. Covers named in `always` are in every group (when they leave room for others);
    /// the rest are split over the groups in order.
    private static func makeGroups(_ images: [ARReferenceImage], always: Set<String>, size: Int) -> [Set<ARReferenceImage>] {
        let pinned = images.filter { always.contains($0.name ?? "") }
        let rest = images.filter { !always.contains($0.name ?? "") }
        let room = size - pinned.count
        guard !pinned.isEmpty, room >= 10 else {
            return stride(from: 0, to: images.count, by: size).map { Set(images[$0 ..< min($0 + size, images.count)]) }
        }
        if rest.isEmpty { return [Set(pinned)] }
        return stride(from: 0, to: rest.count, by: room).map { Set(pinned).union(rest[$0 ..< min($0 + room, rest.count)]) }
    }

    private static func cacheFile(for url: URL) -> URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("ar-targets", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // The target's path is unique per cover version (the file name has the trigger name in it).
        let safe = url.path.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "..", with: "_")
        return dir.appendingPathComponent(String(safe.suffix(180)))
    }

    private static func referenceImage(name: String, url: URL) async -> ARReferenceImage? {
        let file = cacheFile(for: url)
        var data = try? Data(contentsOf: file)
        if data == nil {
            var req = URLRequest(url: url)
            req.timeoutInterval = 20
            if let (d, res) = try? await URLSession.shared.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200 {
                data = d
                try? d.write(to: file, options: .atomic)
            }
        }
        guard let data = data, let image = UIImage(data: data), let cg = image.cgImage, cg.height > 0 else { return nil }
        let width = assumedHeightMeters * CGFloat(cg.width) / CGFloat(cg.height)
        let ref = ARReferenceImage(cg, orientation: .up, physicalWidth: width)
        ref.name = name
        // ARKit refuses images without enough detail to track; skip those instead of failing the whole list.
        let ok: Bool = await withCheckedContinuation { cont in
            ref.validate { error in cont.resume(returning: error == nil) }
        }
        return ok ? ref : nil
    }

    // MARK: - Session

    private func runSession(_ view: ARSCNView, reset: Bool) {
        let config = ARImageTrackingConfiguration()
        config.trackingImages = groups.isEmpty ? [] : groups[groupIndex]
        config.maximumNumberOfTrackedImages = maxTracked
        config.isAutoFocusEnabled = true
        view.session.run(config, options: reset ? [.resetTracking, .removeExistingAnchors] : [])
    }

    private func startTimers() {
        if groups.count > 1 {
            rotateTimer = Timer.scheduledTimer(withTimeInterval: Self.rotateSeconds, repeats: true) { [weak self] _ in
                guard let self = self, let view = self.sceneView, self.tracked.isEmpty else { return }
                self.groupIndex = (self.groupIndex + 1) % self.groups.count
                self.runSession(view, reset: false)
            }
        }
        focusTimer = Timer.scheduledTimer(withTimeInterval: Self.focusSeconds, repeats: true) { [weak self] _ in
            self?.checkFocus()
        }
    }

    /// Several covers in view (a printed grid): the one nearest the middle plays. A neighbour takes over only after it
    /// has been the nearest twice in a row, so it doesn't flicker between two covers.
    private func checkFocus() {
        guard let view = sceneView, tracked.count >= 2 else { challenger = ""; challengerHits = 0; return }
        let size = view.bounds.size
        var best = "", bestD = CGFloat.infinity
        for name in tracked {
            guard let node = anchorNodes[name] else { continue }
            let p = view.projectPoint(node.worldPosition)
            if p.z > 1 { continue }
            let dx = (CGFloat(p.x) / size.width) * 2 - 1, dy = (CGFloat(p.y) / size.height) * 2 - 1
            let d = dx * dx + dy * dy
            if d < bestD { bestD = d; best = name }
        }
        if best.isEmpty || best == focused { challenger = ""; challengerHits = 0; return }
        challengerHits = best == challenger ? challengerHits + 1 : 1
        challenger = best
        if challengerHits >= 2 {
            challenger = ""; challengerHits = 0
            focused = best
            notifyListeners("focus", data: ["name": best])
        }
    }

    private func setTracked(_ name: String, _ isTracked: Bool) {
        // A 3D model stays in view when its cover leaves the frame (like the web scanner), floating in front of the
        // camera until the cover is back or the X closes it.
        if let overlay = overlays[name], overlay.isModel {
            if isTracked, let cover = anchorNodes[name] { overlay.attach(to: cover) }
            else if !isTracked, let camera = sceneView?.pointOfView { overlay.pin(to: camera, coverHeight: Self.assumedHeightMeters) }
        }
        if isTracked {
            if tracked.insert(name).inserted {
                if tracked.count == 1 { focused = name }
                notifyListeners("found", data: ["name": name])
            }
        } else if tracked.remove(name) != nil {
            if focused == name { focused = tracked.first ?? "" }
            notifyListeners("lost", data: ["name": name])
        }
    }

    // MARK: - ARSCNViewDelegate (called on SceneKit's render thread)

    public func renderer(_ renderer: SCNSceneRenderer, didAdd node: SCNNode, for anchor: ARAnchor) {
        guard let image = anchor as? ARImageAnchor, let name = image.referenceImage.name else { return }
        let height = image.referenceImage.physicalSize.height
        DispatchQueue.main.async {
            // The cover plane: ARKit's image lies flat in x/z; this child stands it up in x/y and makes 1 unit = the image's height.
            let cover = SCNNode()
            cover.eulerAngles.x = -.pi / 2
            cover.scale = SCNVector3(Float(height), Float(height), Float(height))
            node.addChildNode(cover)
            var content = cover
            if self.rotatedNames.contains(name) {
                // seen from the camera, +z points at the viewer, so a negative turn is clockwise
                let turn = SCNNode()
                turn.eulerAngles.z = -.pi / 2
                cover.addChildNode(turn)
                content = turn
            }
            self.anchorNodes[name] = content
            self.overlays[name]?.attach(to: cover)
            self.setTracked(name, image.isTracked)
        }
    }

    public func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) {
        guard let image = anchor as? ARImageAnchor, let name = image.referenceImage.name else { return }
        let isTracked = image.isTracked
        DispatchQueue.main.async {
            node.isHidden = !isTracked
            self.setTracked(name, isTracked)
        }
    }

    public func renderer(_ renderer: SCNSceneRenderer, didRemove node: SCNNode, for anchor: ARAnchor) {
        guard let image = anchor as? ARImageAnchor, let name = image.referenceImage.name else { return }
        DispatchQueue.main.async {
            self.anchorNodes.removeValue(forKey: name)
            self.setTracked(name, false)
        }
    }

    public func session(_ session: ARSession, didFailWithError error: Error) {
        notifyListeners("error", data: ["message": error.localizedDescription])
    }
}

/// What plays on one cover: a muted video (or a list of clips, one after another) or a set of pictures that take turns.
/// The poster (a song's artwork) shows until the first clip plays, and stays if none can.
final class CoverOverlay {
    enum Kind { case video, images, model }
    struct Spec {
        let kind: Kind
        let builtin: String
        let urls: [URL]
        let poster: URL?
        let seconds: Double
        let fit: String
        let x: CGFloat, y: CGFloat, s: CGFloat
        let muted: Bool
        let loop: Bool
    }

    private let spec: Spec
    private let plane = SCNPlane(width: 1, height: 1)
    private let node: SCNNode
    private var player: AVPlayer?
    private var clipIndex = 0
    private var failures = 0
    private var images: [UIImage?] = []
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []
    private var statusObservation: NSKeyValueObservation?
    private var removed = false
    /// A phone video is often stored sideways with a rotation flag (preferredTransform). AVPlayer on a SceneKit material
    /// draws the stored frames and ignores the flag, so the flag is applied to the texture here, and the display shape
    /// (after rotation) drives the layout.
    private var orient = SCNMatrix4Identity
    private var displayAspect: CGFloat = 0

    init(spec: Spec) {
        self.spec = spec
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.isDoubleSided = true
        material.diffuse.contents = UIColor(white: 0, alpha: 0.0)
        material.diffuse.wrapS = .clamp
        material.diffuse.wrapT = .clamp
        plane.materials = [material]
        if spec.kind == .model {
            node = CoverModels.make(spec.builtin)
            node.position = SCNVector3(Float(spec.x), Float(spec.y), 0.3)
            let k = Float(spec.s > 0 ? spec.s : 1)
            node.scale = SCNVector3(k, k, k)
            return
        }
        node = SCNNode(geometry: plane)
        node.position = SCNVector3(Float(spec.x), Float(spec.y), 0.01)
        layout(aspect: 1)
        if let poster = spec.poster { load(poster) { [weak self] img in self?.showStill(img) } }
        if spec.kind == .video { startVideo() } else { startImages() }
    }

    var isModel: Bool { spec.kind == .model }

    /// A 3D model off its cover: in front of the camera, a little smaller. `coverHeight` turns cover units into metres
    /// (the cover node is scaled by the target's height; the camera node is not).
    func pin(to camera: SCNNode, coverHeight: CGFloat) {
        guard !removed, isModel else { return }
        node.removeFromParentNode()
        let k = Float(spec.s > 0 ? spec.s : 1) * Float(coverHeight) * 0.85
        node.scale = SCNVector3(k, k, k)
        node.position = SCNVector3(0, -0.03, -0.55)
        camera.addChildNode(node)
    }

    func attach(to parent: SCNNode) {
        guard !removed else { return }
        node.removeFromParentNode()
        if isModel {
            let k = Float(spec.s > 0 ? spec.s : 1)
            node.scale = SCNVector3(k, k, k)
            node.position = SCNVector3(Float(spec.x), Float(spec.y), 0.3)
        }
        parent.addChildNode(node)
        player?.play()
    }

    func remove() {
        removed = true
        timer?.invalidate()
        statusObservation?.invalidate()
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers.removeAll()
        player?.pause()
        player = nil
        node.removeFromParentNode()
    }

    func setMuted(_ muted: Bool) { player?.isMuted = muted }

    /// Same sizes as the web scanner's planeFor(): crop fills the square cover without stretching, fill stretches,
    /// float stands the whole video a bit bigger in front of the cover.
    private func layout(aspect raw: CGFloat) {
        let a = raw > 0 ? raw : 1
        let s = spec.s > 0 ? spec.s : 1
        let material = plane.firstMaterial!
        if spec.fit == "float" {
            plane.width = 1.6 * a * s; plane.height = 1.6 * s
            node.position.z = 0.02
            material.diffuse.contentsTransform = textureOrient
            return
        }
        plane.width = s; plane.height = s
        if spec.fit == "fill" {
            material.diffuse.contentsTransform = textureOrient
            return
        }
        // crop: show the middle square of the picture
        let (rx, ry, ox, oy): (Float, Float, Float, Float) = a < 1
            ? (1, Float(a), 0, Float((1 - a) / 2))
            : (Float(1 / a), 1, Float((1 - 1 / a) / 2), 0)
        material.diffuse.contentsTransform = SCNMatrix4Mult(SCNMatrix4Mult(SCNMatrix4MakeScale(rx, ry, 1), SCNMatrix4MakeTranslation(ox, oy, 0)), textureOrient)
    }

    /// The rotation flag, only while the material shows the video (a still poster is already upright).
    private var textureOrient: SCNMatrix4 {
        (plane.firstMaterial?.diffuse.contents as? AVPlayer) != nil ? orient : SCNMatrix4Identity
    }

    /// Maps display texture coordinates (0-1, y down) to stored-frame coordinates for a track's preferredTransform.
    static func orientation(natural: CGSize, transform: CGAffineTransform) -> (matrix: SCNMatrix4, aspect: CGFloat)? {
        let w = abs(natural.width), h = abs(natural.height)
        guard w > 0, h > 0 else { return nil }
        let shown = CGRect(origin: .zero, size: natural).applying(transform)
        let dw = abs(shown.width), dh = abs(shown.height)
        guard dw > 0, dh > 0 else { return nil }
        if transform.a == 1 && transform.b == 0 && transform.c == 0 && transform.d == 1 { return (SCNMatrix4Identity, w / h) }
        // display unit -> display pixels (from the transformed rect's origin) -> stored pixels -> stored unit
        let m = CGAffineTransform(scaleX: dw, y: dh)
            .concatenating(CGAffineTransform(translationX: shown.minX, y: shown.minY))
            .concatenating(transform.inverted())
            .concatenating(CGAffineTransform(scaleX: 1 / w, y: 1 / h))
        let matrix = SCNMatrix4(
            m11: Float(m.a), m12: Float(m.b), m13: 0, m14: 0,
            m21: Float(m.c), m22: Float(m.d), m23: 0, m24: 0,
            m31: 0, m32: 0, m33: 1, m34: 0,
            m41: Float(m.tx), m42: Float(m.ty), m43: 0, m44: 1)
        return (matrix, dw / dh)
    }

    private func showStill(_ image: UIImage?) {
        guard let image = image, !removed else { return }
        if spec.kind == .video, player?.timeControlStatus == .playing { return }
        plane.firstMaterial?.diffuse.contents = image
        layout(aspect: image.size.height > 0 ? image.size.width / image.size.height : 1)
    }

    private func startVideo() {
        guard !spec.urls.isEmpty else { return }
        let player = AVPlayer()
        player.isMuted = spec.muted
        player.actionAtItemEnd = .none
        self.player = player
        observers.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            guard let self = self, let item = note.object as? AVPlayerItem, item === self.player?.currentItem else { return }
            if self.spec.urls.count == 1 && self.spec.loop {
                self.player?.seek(to: .zero); self.player?.play()
            } else {
                self.playClip((self.clipIndex + 1) % self.spec.urls.count)
            }
        })
        observers.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            guard let self = self, let item = note.object as? AVPlayerItem, item === self.player?.currentItem else { return }
            self.clipFailed()
        })
        statusObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
            DispatchQueue.main.async {
                guard let self = self, !self.removed, p.timeControlStatus == .playing else { return }
                self.failures = 0
                let size = p.currentItem?.presentationSize ?? .zero
                self.plane.firstMaterial?.diffuse.contents = p
                self.layout(aspect: self.displayAspect > 0 ? self.displayAspect : (size.height > 0 ? size.width / size.height : 1))
            }
        }
        playClip(0)
    }

    private func playClip(_ i: Int) {
        guard let player = player, !removed else { return }
        clipIndex = i
        let item = AVPlayerItem(url: spec.urls[i])
        orient = SCNMatrix4Identity
        displayAspect = 0
        player.replaceCurrentItem(with: item)
        player.play()
        Task { [weak self] in
            guard let track = try? await item.asset.loadTracks(withMediaType: .video).first,
                  let loaded = try? await track.load(.naturalSize, .preferredTransform),
                  let o = CoverOverlay.orientation(natural: loaded.0, transform: loaded.1) else { return }
            await MainActor.run {
                guard let self = self, !self.removed, item === self.player?.currentItem else { return }
                self.orient = o.matrix
                self.displayAspect = o.aspect
                self.relayoutVideo()
            }
        }
        // A clip that can't load: try the next one (the poster stays when none can play).
        var itemObservation: NSKeyValueObservation?
        itemObservation = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            guard it.status == .failed else { if it.status == .readyToPlay { itemObservation?.invalidate() }; return }
            itemObservation?.invalidate()
            DispatchQueue.main.async { if it === self?.player?.currentItem { self?.clipFailed() } }
        }
    }

    private func relayoutVideo() {
        guard (plane.firstMaterial?.diffuse.contents as? AVPlayer) != nil else { return }
        layout(aspect: displayAspect > 0 ? displayAspect : 1)
    }

    private func clipFailed() {
        failures += 1
        if failures >= spec.urls.count { player?.pause(); return }
        playClip((clipIndex + 1) % spec.urls.count)
    }

    private func startImages() {
        images = Array(repeating: nil, count: spec.urls.count)
        for (i, url) in spec.urls.enumerated() {
            load(url) { [weak self] img in
                guard let self = self else { return }
                self.images[i] = img
                if i == 0 { self.showStill(img) }
            }
        }
        guard spec.urls.count > 1 else { return }
        var shown = 0
        timer = Timer.scheduledTimer(withTimeInterval: spec.seconds, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            shown = (shown + 1) % self.images.count
            if let img = self.images[shown] { self.showStill(img) }
        }
    }

    private func load(_ url: URL, _ done: @escaping (UIImage?) -> Void) {
        URLSession.shared.dataTask(with: url) { data, _, _ in
            let img = data.flatMap { UIImage(data: $0) }
            DispatchQueue.main.async { done(img) }
        }.resume()
    }
}


/// The built-in 3D shapes the web scanner draws (apps/ar-viewer viewer.js modelPart), in cover units: a record that
/// turns slowly, and a solar panel that sways. Same sizes and colours as the web, so a cover looks the same in both.
enum CoverModels {
    static func make(_ builtin: String) -> SCNNode {
        builtin == "solarpanel" ? solarPanel() : vinyl()
    }

    private static func material(_ hex: UInt32, metal: Bool = false) -> SCNMaterial {
        let m = SCNMaterial()
        m.lightingModel = .blinn
        m.diffuse.contents = UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        m.specular.contents = UIColor(white: metal ? 0.8 : 0.3, alpha: 1)
        m.shininess = metal ? 0.8 : 0.3
        m.isDoubleSided = true
        return m
    }

    private static func part(_ geometry: SCNGeometry, _ hex: UInt32, y: Float = 0, metal: Bool = false) -> SCNNode {
        geometry.materials = [material(hex, metal: metal)]
        let n = SCNNode(geometry: geometry)
        n.position.y = y
        return n
    }

    /// A black record with grooves, a red label and a yellow ring, tilted towards the viewer and turning.
    static func vinyl() -> SCNNode {
        let spin = SCNNode()
        let disc = SCNCylinder(radius: 0.44, height: 0.03); disc.radialSegmentCount = 64
        spin.addChildNode(part(disc, 0x0b0b0d, metal: true))
        for r in [0.2, 0.26, 0.32, 0.38] as [CGFloat] {
            let groove = SCNTube(innerRadius: r, outerRadius: r + 0.006, height: 0.002); groove.radialSegmentCount = 64
            spin.addChildNode(part(groove, 0x26262c, y: 0.0165))
        }
        let label = SCNCylinder(radius: 0.15, height: 0.036); label.radialSegmentCount = 48
        spin.addChildNode(part(label, 0xc8322a))
        let ring = SCNTube(innerRadius: 0.06, outerRadius: 0.1, height: 0.002); ring.radialSegmentCount = 48
        spin.addChildNode(part(ring, 0xffd21f, y: 0.0195))
        spin.addChildNode(part(SCNCylinder(radius: 0.014, height: 0.045), 0x050507))
        spin.runAction(.repeatForever(.rotateBy(x: 0, y: .pi * 2, z: 0, duration: Double.pi * 2 / 1.1)))
        let face = SCNNode() // the record's flat side towards the viewer
        face.eulerAngles.x = .pi / 2
        face.addChildNode(spin)
        let group = SCNNode()
        group.eulerAngles.x = -14 * .pi / 180
        group.addChildNode(face)
        return group
    }

    /// A silver-framed panel with blue cells that sways gently from side to side.
    static func solarPanel() -> SCNNode {
        let sway = SCNNode()
        let frame = SCNBox(width: 0.74, height: 1.14, length: 0.045, chamferRadius: 0.004)
        sway.addChildNode(part(frame, 0xaeb4bd, metal: true))
        let glass = SCNPlane(width: 0.68, height: 1.08)
        let m = SCNMaterial()
        m.lightingModel = .blinn
        m.diffuse.contents = cells()
        m.specular.contents = UIColor(white: 0.6, alpha: 1)
        m.shininess = 0.7
        glass.materials = [m]
        let g = SCNNode(geometry: glass)
        g.position.z = 0.024
        sway.addChildNode(g)
        sway.eulerAngles.y = 18 * .pi / 180
        let d = 22 * CGFloat.pi / 180
        let half = SCNAction.rotateBy(x: 0, y: d, z: 0, duration: 2.2); half.timingMode = .easeInEaseOut
        let back = SCNAction.rotateBy(x: 0, y: -d, z: 0, duration: 2.2); back.timingMode = .easeInEaseOut
        sway.runAction(.repeatForever(.sequence([half, back, back, half])))
        let group = SCNNode()
        group.eulerAngles.x = -8 * .pi / 180
        group.addChildNode(sway)
        return group
    }

    /// 6 x 10 blue cells with silver gaps and three bus lines each, like the web's canvas.
    private static func cells() -> UIImage {
        let size = CGSize(width: 384, height: 640)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let c = ctx.cgContext
            UIColor(red: 0xc9 / 255, green: 0xce / 255, blue: 0xd6 / 255, alpha: 1).setFill()
            c.fill(CGRect(origin: .zero, size: size))
            let cols = 6, rows = 10
            let w = size.width / CGFloat(cols), h = size.height / CGFloat(rows)
            let colors = [UIColor(red: 0x12 / 255, green: 0x30 / 255, blue: 0x6a / 255, alpha: 1).cgColor,
                          UIColor(red: 0x07 / 255, green: 0x16 / 255, blue: 0x34 / 255, alpha: 1).cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            for r in 0 ..< rows {
                for q in 0 ..< cols {
                    let cell = CGRect(x: CGFloat(q) * w + 2, y: CGFloat(r) * h + 2, width: w - 4, height: h - 4)
                    c.saveGState()
                    c.clip(to: cell)
                    c.drawLinearGradient(gradient, start: cell.origin, end: CGPoint(x: cell.maxX, y: cell.maxY), options: [])
                    c.restoreGState()
                    c.setStrokeColor(UIColor(red: 190 / 255, green: 200 / 255, blue: 222 / 255, alpha: 0.55).cgColor)
                    c.setLineWidth(1)
                    for b in 1 ... 3 {
                        let bx = cell.minX + cell.width * CGFloat(b) / 4
                        c.move(to: CGPoint(x: bx, y: cell.minY)); c.addLine(to: CGPoint(x: bx, y: cell.maxY))
                    }
                    c.strokePath()
                }
            }
        }
    }
}
