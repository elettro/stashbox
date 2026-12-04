import * as THREE from 'three';
import type { Song } from '../lib/catalog';
import { SITE_ROOT } from '../lib/config';
import { buildWings, layoutRing, matches, type RoomFilter, type Wing } from './families';

/**
 * The 3D Room: the catalog's covers hang on a round wall, one wing per genre family with a neon sign,
 * around a turntable in the middle. Phone controls: drag to walk around the turntable, pinch to step in
 * or out, tap a cover to play it. Picking a wing (or Live) lifts its covers off the wall into a ring that
 * circles the turntable. Modeled on elettro.com/mall/radio/room, rebuilt for a portrait touch screen.
 */

const ROWS = 5;
const PITCH = 1.02;
const COVER = 0.86;
const ROW0 = 0.75; // height of the bottom row's center
const EYE = 2.0;
const HERO_Y = 1.95; // center of the floating cover, in turntable units (clears the platter)
const HERO_Y_SMALL = 1.35; // where the shrunk cover floats
const HERO_SMALL = 1 / 3; // tapping the cover shrinks it to this (Dean, 2026-12-04); tap again to grow it back
const ORBIT_R = 2.3; // the ring around the turntable
const ART_INDEX = `${SITE_ROOT}/app-data/room-art/index.json`;
const ART_BASE = `${SITE_ROOT}/app-data/room-art/`;
const LOCAL_ART_BASE = './room-art/';

interface CoverObj {
  song: Song;
  group: THREE.Group;
  art: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  frame: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  homePos: THREE.Vector3;
  homeYaw: number;
  color: THREE.Color;
  /** 0 = on the wall, 1 = in the ring around the turntable. */
  lift: number;
  liftTarget: number;
  slot: number;
  dim: number;
}

export interface RoomCallbacks {
  onPick: (song: Song, visible: Song[]) => void;
  onInteract?: () => void;
}

const ease = (t: number) => t * t * (3 - 2 * t);
const damp = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

function shortestAngle(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d;
}

/** A neon sign: glowing text on a transparent canvas. */
function neonTexture(text: string, sub: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 104;
  const font = (px: number) => `900 ${px}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  g.font = font(size);
  while (size > 40 && g.measureText(text.toUpperCase()).width > 900) g.font = font((size -= 4));
  g.shadowColor = color;
  for (const blur of [48, 24, 10]) {
    g.shadowBlur = blur;
    g.fillStyle = color;
    g.fillText(text.toUpperCase(), 512, 104);
  }
  g.shadowBlur = 4;
  g.fillStyle = '#fff8ef';
  g.fillText(text.toUpperCase(), 512, 104);
  g.font = '700 44px "Helvetica Neue", Arial, sans-serif';
  g.shadowBlur = 12;
  g.fillStyle = '#ffffffcc';
  g.fillText(sub, 512, 204);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Shown until a cover's thumbnail arrives (and if it never does): its title on the wing's color. */
function placeholderTexture(song: Song, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, color);
  grad.addColorStop(1, '#120d1c');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fff';
  g.font = '800 15px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  const words = song.title.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > 13 && line) {
      lines.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  lines.slice(0, 4).forEach((l, i) => g.fillText(l, 64, 50 + i * 18 - (Math.min(lines.length, 4) - 1) * 6));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function vinylTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#060606';
  g.beginPath();
  g.arc(256, 256, 256, 0, Math.PI * 2);
  g.fill();
  for (let r = 100; r < 252; r += 3) {
    g.strokeStyle = `rgba(255,255,255,${0.025 + ((r * 7) % 5) * 0.008})`;
    g.lineWidth = 1;
    g.beginPath();
    g.arc(256, 256, r, 0, Math.PI * 2);
    g.stroke();
  }
  // a sheen so the spin reads
  const sheen = g.createConicGradient(0, 256, 256);
  sheen.addColorStop(0, 'rgba(255,255,255,0.10)');
  sheen.addColorStop(0.12, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.08)');
  sheen.addColorStop(0.62, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(255,255,255,0.10)');
  g.fillStyle = sheen;
  g.beginPath();
  g.arc(256, 256, 252, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function labelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffb02e';
  g.beginPath();
  g.arc(128, 128, 128, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1a1200';
  g.textAlign = 'center';
  g.font = '900 40px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  g.fillText('STASHBOX', 128, 104);
  g.font = '800 24px "Helvetica Neue", Arial, sans-serif';
  g.fillText('RADIO', 128, 186);
  g.beginPath();
  g.arc(128, 128, 9, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.3, 'rgba(255,255,255,0.35)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export class RoomScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private covers: CoverObj[] = [];
  private byKey = new Map<string, CoverObj>();
  private wings: Wing[] = [];
  private radius = 6;
  private sectorMid = new Map<string, number>();
  private disposables: { dispose: () => void }[] = [];
  private textures = new Map<string, THREE.Texture>();
  private raf = 0;
  private running = false;
  private filter: RoomFilter = { kind: 'all' };
  private disposed = false;
  private lastMoveT = 0;

  // camera orbit
  private yaw = 0;
  private yawVel = 0;
  private yawTarget: number | null = null;
  private dist = 3.6;
  private distTarget = 3.6;
  private tilt = 0.21;
  private lastTouch = 0;

  // turntable
  private platter!: THREE.Group;
  private label!: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private idleLabel!: THREE.CanvasTexture;
  private arm!: THREE.Group;
  private hero!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private heroGlow!: THREE.Sprite;
  private beam!: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private stars!: THREE.Points;
  private currentKey = '';
  private playing = false;
  private armAngle = 0;
  private heroShow = 0;
  /** The floating cover is shrunk out of the way (tap it to toggle). */
  private heroSmall = false;
  private heroSize = 1;

  // pointers
  private pointers = new Map<number, { x: number; y: number }>();
  private down: { x: number; y: number; t: number; moved: boolean } | null = null;
  private pinchStart = 0;
  private pinchDist = 0;
  private raycaster = new THREE.Raycaster();

  constructor(private canvas: HTMLCanvasElement, private cb: RoomCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color('#05040a');
    this.scene.fog = new THREE.Fog('#05040a', 10, 26);
    this.camera = new THREE.PerspectiveCamera(66, 1, 0.05, 80);
    this.scene.add(new THREE.AmbientLight('#8a7cff', 0.55));
    const warm = new THREE.PointLight('#ffb347', 40, 14, 1.6);
    warm.position.set(0, 5.5, 0);
    this.scene.add(warm);
    this.bindPointers();
  }

  // ---------- building ----------

  setSongs(songs: Song[]): void {
    for (const c of this.covers) this.scene.remove(c.group);
    this.covers = [];
    this.byKey.clear();
    for (const o of this.scene.children.filter((o) => o.userData.room)) this.scene.remove(o);
    this.wings = buildWings(songs);
    const { radius, step, sectors } = layoutRing(this.wings, ROWS, PITCH, 1.6, 5.2);
    this.radius = radius;
    this.dist = this.distTarget = radius * 0.86;
    this.buildRoom();
    this.buildTurntable();

    const geo = new THREE.PlaneGeometry(COVER, COVER);
    const frameGeo = new THREE.PlaneGeometry(COVER + 0.07, COVER + 0.07);
    this.disposables.push(geo, frameGeo);

    this.wings.forEach((wing, wi) => {
      const sec = sectors[wi];
      const color = new THREE.Color(wing.family.color);
      this.sectorMid.set(wing.family.id, (sec.start + sec.end) / 2);
      this.addSign(wing, sec.start, sec.end);
      this.addFloorArc(wing.family.color, sec.start, sec.end);
      wing.songs.forEach((song, i) => {
        const col = Math.floor(i / ROWS);
        const row = ROWS - 1 - (i % ROWS);
        const angle = sec.start + (col + 0.5) * step;
        const r = radius - 0.05;
        const pos = new THREE.Vector3(Math.sin(angle) * r, ROW0 + row * PITCH, -Math.cos(angle) * r);
        const group = new THREE.Group();
        const frame = new THREE.Mesh(frameGeo, new THREE.MeshBasicMaterial({ color: color.clone(), toneMapped: false, transparent: true }));
        frame.position.z = -0.012;
        const art = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: placeholderTexture(song, wing.family.color), side: THREE.DoubleSide, transparent: true }));
        art.userData.key = song.key;
        group.add(frame, art);
        group.position.copy(pos);
        const homeYaw = Math.atan2(-pos.x, -pos.z); // face the middle
        group.rotation.y = homeYaw;
        this.scene.add(group);
        const obj: CoverObj = { song, group, art, frame, homePos: pos, homeYaw, color, lift: 0, liftTarget: 0, slot: 0, dim: 1 };
        this.covers.push(obj);
        this.byKey.set(song.key, obj);
      });
    });
    // Start looking at the first wing, behind the turntable.
    this.yaw = this.sectorMid.get(this.wings[0]?.family.id ?? '') ?? 0;
    this.applyFilter(this.filter);
    void this.loadArt();
  }

  private add<T extends THREE.Object3D>(o: T): T {
    o.userData.room = true;
    this.scene.add(o);
    return o;
  }

  private buildRoom(): void {
    const R = this.radius;
    // wall
    const wallGeo = new THREE.CylinderGeometry(R + 0.12, R + 0.12, 7.2, 96, 1, true);
    const wall = this.add(new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ color: '#0d0a16', roughness: 0.9, side: THREE.BackSide })));
    wall.position.y = 3.6;
    // floor: dark and a bit glossy, with a warm pool of light in the middle
    const floorGeo = new THREE.CircleGeometry(R + 0.2, 96);
    const floor = this.add(new THREE.Mesh(floorGeo, new THREE.MeshStandardMaterial({ color: '#0b0910', roughness: 0.35, metalness: 0.55 })));
    floor.rotation.x = -Math.PI / 2;
    const glow = glowTexture();
    const poolGeo = new THREE.PlaneGeometry(7, 7);
    const pool = this.add(new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({ map: glow, color: '#ff9a2e', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })));
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.01;
    // neon rings: cyan at the foot of the wall, orange along the top
    const ringGeo = new THREE.TorusGeometry(R - 0.02, 0.025, 8, 160);
    const cyan = this.add(new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#29e3ff', toneMapped: false })));
    cyan.rotation.x = Math.PI / 2;
    cyan.position.y = 0.2;
    const topGeo = new THREE.TorusGeometry(R - 0.02, 0.03, 8, 160);
    const orange = this.add(new THREE.Mesh(topGeo, new THREE.MeshBasicMaterial({ color: '#ffa63d', toneMapped: false })));
    orange.rotation.x = Math.PI / 2;
    orange.position.y = ROW0 + ROWS * PITCH + 1.35;
    // a soft spotlight beam on the turntable
    const beamGeo = new THREE.ConeGeometry(1.5, 6.5, 48, 1, true);
    this.beam = this.add(new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffe2b0', transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    this.beam.position.y = 3.6;
    // stars overhead
    const n = 700;
    const pts = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * (R + 6);
      pts[i * 3] = Math.cos(a) * rr;
      pts[i * 3 + 1] = 7.4 + Math.random() * 6;
      pts[i * 3 + 2] = Math.sin(a) * rr;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    this.stars = this.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 0.06, transparent: true, opacity: 0.8, fog: false })));
    // floating dust in the light
    const dn = 120;
    const dust = new Float32Array(dn * 3);
    for (let i = 0; i < dn; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * (R - 0.5);
      dust[i * 3] = Math.cos(a) * rr;
      dust[i * 3 + 1] = Math.random() * 5;
      dust[i * 3 + 2] = Math.sin(a) * rr;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    this.add(new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: '#ffc36b', size: 0.035, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })));
    this.disposables.push(wallGeo, floorGeo, poolGeo, ringGeo, topGeo, beamGeo, starGeo, dustGeo, glow);
  }

  private addSign(wing: Wing, start: number, end: number): void {
    const mid = (start + end) / 2;
    const r = this.radius - 0.1;
    const tex = neonTexture(wing.family.name, `${wing.songs.length} ${wing.songs.length === 1 ? 'track' : 'tracks'}`, wing.family.color);
    const width = Math.min(3.6, Math.max(1.8, (end - start) * r * 0.95));
    const geo = new THREE.PlaneGeometry(width, width / 4);
    const sign = this.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false })));
    sign.position.set(Math.sin(mid) * r, ROW0 + ROWS * PITCH + 0.45, -Math.cos(mid) * r);
    sign.rotation.y = Math.atan2(-sign.position.x, -sign.position.z);
    this.disposables.push(geo, tex);
  }

  private addFloorArc(color: string, start: number, end: number): void {
    const R = this.radius;
    // RingGeometry runs counter-clockwise from +x in its own plane; after laying it flat, map our angle (0 = -z, clockwise from above).
    const geo = new THREE.RingGeometry(R - 0.55, R - 0.38, 48, 1, 0, end - start);
    const arc = this.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, toneMapped: false })));
    arc.rotation.x = -Math.PI / 2;
    arc.rotation.z = Math.PI / 2 - end;
    arc.position.y = 0.015;
    this.disposables.push(geo);
  }

  private buildTurntable(): void {
    const base = this.add(new THREE.Group());
    base.scale.setScalar(0.78);
    const plinthGeo = new THREE.CylinderGeometry(1.25, 1.35, 0.32, 64);
    const plinth = new THREE.Mesh(plinthGeo, new THREE.MeshStandardMaterial({ color: '#15121c', roughness: 0.4, metalness: 0.6 }));
    plinth.position.y = 0.16;
    const rimGeo = new THREE.TorusGeometry(1.3, 0.03, 8, 96);
    const rim = new THREE.Mesh(rimGeo, new THREE.MeshBasicMaterial({ color: '#ffa63d', toneMapped: false }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.3;
    const floorRingGeo = new THREE.RingGeometry(1.75, 1.82, 96);
    const floorRing = new THREE.Mesh(floorRingGeo, new THREE.MeshBasicMaterial({ color: '#ffa63d', toneMapped: false, side: THREE.DoubleSide }));
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = 0.02;
    base.add(plinth, rim, floorRing);

    this.platter = new THREE.Group();
    this.platter.position.y = 0.34;
    const vinyl = vinylTexture();
    const discGeo = new THREE.CircleGeometry(1.05, 96);
    const disc = new THREE.Mesh(discGeo, new THREE.MeshStandardMaterial({ map: vinyl, roughness: 0.25, metalness: 0.4 }));
    disc.rotation.x = -Math.PI / 2;
    const labelGeo = new THREE.CircleGeometry(0.38, 64);
    this.idleLabel = labelTexture();
    this.label = new THREE.Mesh(labelGeo, new THREE.MeshBasicMaterial({ map: this.idleLabel }));
    this.label.rotation.x = -Math.PI / 2;
    this.label.position.y = 0.003;
    this.platter.add(disc, this.label);
    base.add(this.platter);

    // tonearm, pivoting at the back right of the plinth
    this.arm = new THREE.Group();
    this.arm.position.set(1.0, 0.42, -0.85);
    const metal = new THREE.MeshStandardMaterial({ color: '#d9d4cc', roughness: 0.25, metalness: 0.9 });
    const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.2, 16);
    const post = new THREE.Mesh(postGeo, metal);
    const rodGeo = new THREE.CylinderGeometry(0.018, 0.018, 1.25, 8);
    const rod = new THREE.Mesh(rodGeo, metal);
    rod.rotation.x = Math.PI / 2;
    rod.position.set(0, 0.07, 0.62);
    const headGeo = new THREE.BoxGeometry(0.09, 0.05, 0.16);
    const head = new THREE.Mesh(headGeo, metal);
    head.position.set(0, 0.05, 1.25);
    this.arm.add(post, rod, head);
    base.add(this.arm);

    // the cover of what's playing floats above the turntable
    // Dean (2026-12-04): the playing song's cover big over the turntable (3x the first version).
    const heroGeo = new THREE.PlaneGeometry(2.55, 2.55);
    this.hero = new THREE.Mesh(heroGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, transparent: true, opacity: 0 }));
    this.hero.position.y = HERO_Y;
    const glowTex = glowTexture();
    this.heroGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffb02e', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.heroGlow.scale.set(6, 6, 1);
    this.heroGlow.position.y = HERO_Y;
    base.add(this.heroGlow, this.hero);
    this.disposables.push(this.idleLabel, plinthGeo, rimGeo, floorRingGeo, vinyl, discGeo, labelGeo, postGeo, rodGeo, headGeo, heroGeo, glowTex, metal);
  }

  private async loadArt(): Promise<void> {
    // Covers packed into the app come first (instant, offline); stashbox.com has the ones for songs added since.
    type ArtIndex = Record<string, { u: string; f: string }>;
    const getIndex = async (url: string): Promise<ArtIndex> => {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        return res.ok ? await res.json() : {};
      } catch {
        return {};
      }
    };
    const [local, remote] = await Promise.all([getIndex(LOCAL_ART_BASE + 'index.json'), getIndex(ART_INDEX)]);
    const index: Record<string, { u: string; src: string }> = {};
    for (const [k, v] of Object.entries(remote)) index[k] = { u: v.u, src: ART_BASE + v.f };
    for (const [k, v] of Object.entries(local)) if (!index[k] || index[k].u === v.u) index[k] = { u: v.u, src: LOCAL_ART_BASE + v.f };
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    // Nearest wings first (the ones in view), a few at a time.
    const order = [...this.covers].sort((a, b) => this.angleFromView(a) - this.angleFromView(b));
    let i = 0;
    const worker = async () => {
      while (i < order.length && !this.disposed) {
        const c = order[i++];
        const entry = index[c.song.key];
        if (!entry || entry.u !== c.song.artwork) continue; // cover changed since the thumbnails were built
        try {
          const tex = await loader.loadAsync(entry.src);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAniso;
          const old = c.art.material.map;
          c.art.material.map = tex;
          c.art.material.needsUpdate = true;
          old?.dispose();
          this.textures.set(c.song.key, tex);
          if (c.song.key === this.currentKey) this.showCurrent();
        } catch {
          /* keep the placeholder */
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  private angleFromView(c: CoverObj): number {
    const a = Math.atan2(c.homePos.x, -c.homePos.z);
    return Math.abs(shortestAngle(this.yaw, a) - this.yaw);
  }

  // ---------- state from the app ----------

  applyFilter(filter: RoomFilter): void {
    this.filter = filter;
    const chosen = this.covers.filter((c) => filter.kind !== 'all' && matches(filter, c.song));
    let slot = 0;
    for (const c of this.covers) {
      const on = chosen.includes(c);
      c.liftTarget = on ? 1 : 0;
      c.slot = on ? slot++ : 0;
      c.dim = filter.kind === 'all' || on ? 1 : 0.16;
    }
    this.orbitCount = chosen.length;
    if (filter.kind === 'family') {
      const mid = this.sectorMid.get(filter.id);
      if (mid !== undefined) this.yawTarget = shortestAngle(this.yaw, mid);
    }
  }

  private orbitCount = 0;

  /** Songs in view, in wall order (what a tap queues up). */
  visibleSongs(): Song[] {
    return this.covers.filter((c) => matches(this.filter, c.song)).map((c) => c.song);
  }

  setNowPlaying(key: string, playing: boolean): void {
    this.playing = playing;
    if (key === this.currentKey) return;
    this.currentKey = key;
    this.showCurrent();
  }

  /** Turn to face a song's cover. */
  faceSong(key: string): void {
    const c = this.byKey.get(key);
    if (!c || c.liftTarget) return;
    this.yawTarget = shortestAngle(this.yaw, Math.atan2(c.homePos.x, -c.homePos.z));
  }

  private showCurrent(): void {
    const c = this.byKey.get(this.currentKey);
    const tex = c ? c.art.material.map : null;
    this.hero.material.map = tex;
    this.hero.material.needsUpdate = true;
    this.label.material.map = tex ?? this.idleLabel;
    this.label.material.needsUpdate = true;
    if (c) this.heroGlow.material.color.copy(c.color);
  }

  // ---------- input ----------

  private bindPointers(): void {
    const el = this.canvas;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private onDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.lastTouch = performance.now();
    this.yawTarget = null;
    this.cb.onInteract?.();
    if (this.pointers.size === 1) {
      this.down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
      this.lastMoveT = performance.now();
      this.yawVel = 0;
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchDist = this.distTarget;
      if (this.down) this.down.moved = true;
    }
  };

  private onMove = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    this.lastTouch = performance.now();
    if (this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchStart > 0) this.distTarget = THREE.MathUtils.clamp(this.pinchDist * (this.pinchStart / d), 0.4, this.radius * 0.9);
      return;
    }
    if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 8) this.down.moved = true;
    if (!this.down?.moved) return;
    const w = this.canvas.clientWidth || 390;
    const turn = -(dx / w) * 2.2; // a full-width swipe turns about 125 degrees
    this.yaw += turn;
    const now = performance.now();
    this.yawVel = turn / Math.max((now - this.lastMoveT) / 1000, 1 / 120);
    this.lastMoveT = now;
    this.tilt = THREE.MathUtils.clamp(this.tilt + (dy / (this.canvas.clientHeight || 700)) * 0.9, -0.25, 0.45);
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size > 0) return;
    const d = this.down;
    this.down = null;
    this.pinchStart = 0;
    if (d && !d.moved && performance.now() - d.t < 500) {
      this.yawVel = 0;
      this.pick(e.clientX, e.clientY);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.distTarget = THREE.MathUtils.clamp(this.distTarget + e.deltaY * 0.004, 0.4, this.radius * 0.9);
  };

  private pick(x: number, y: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // A tap on the floating cover of what's playing shrinks it out of the way, or grows it back.
    if (this.currentKey && this.heroShow > 0.5 && this.raycaster.intersectObject(this.hero, false).length) {
      this.heroSmall = !this.heroSmall;
      return;
    }
    const hits = this.raycaster.intersectObjects(this.covers.filter((c) => c.group.visible && c.art.material.opacity > 0.5).map((c) => c.art), false);
    const key = hits[0]?.object.userData.key as string | undefined;
    const c = key ? this.byKey.get(key) : undefined;
    if (!c) return;
    // a tap on a dimmed cover goes back to the whole room
    const visible = c.dim < 1 ? this.covers.map((o) => o.song) : this.visibleSongs();
    c.group.scale.setScalar(1.25); // a little pop, eased back in the loop
    this.cb.onPick(c.song, visible);
  }

  // ---------- loop ----------

  start(): void {
    if (this.running) return;
    this.running = true;
    this.clock.getDelta();
    const tick = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(tick);
      this.frame(Math.min(this.clock.getDelta(), 0.05));
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // portrait phones get a wider vertical view so a wing's four rows fit
    this.camera.fov = w < h ? 66 : 54;
    // Lift the picture a little so the turntable sits above the mini player.
    const lift = w < h ? Math.round(h * 0.05) : 0;
    if (lift) this.camera.setViewOffset(w, h, 0, lift, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  private tmp = new THREE.Vector3();

  private frame(dt: number): void {
    const t = this.clock.elapsedTime;
    // camera: momentum, gentle drift when nobody's touching, tweens to a chosen wing
    if (!this.down || this.down.moved === false) {
      if (this.yawTarget !== null) {
        this.yaw = damp(this.yaw, this.yawTarget, 3.2, dt);
        if (Math.abs(this.yaw - this.yawTarget) < 0.002) this.yawTarget = null;
      } else if (this.pointers.size === 0) {
        this.yaw += this.yawVel * dt;
        this.yawVel = damp(this.yawVel, 0, 3.5, dt);
        if (performance.now() - this.lastTouch > 7000) this.yaw += dt * 0.035;
      }
    }
    this.dist = damp(this.dist, this.distTarget, 6, dt);
    const camPos = this.tmp.set(-Math.sin(this.yaw) * this.dist, EYE + this.dist * 0.08, Math.cos(this.yaw) * this.dist);
    this.camera.position.copy(camPos);
    const look = new THREE.Vector3(Math.sin(this.yaw) * this.radius, EYE + 0.15 + this.tilt * 4, -Math.cos(this.yaw) * this.radius);
    this.camera.lookAt(look);

    // covers: lift into the ring around the turntable, or hang on the wall
    const n = Math.max(this.orbitCount, 1);
    const rows = n > 8 ? 2 : 1;
    const perRow = Math.ceil(n / rows);
    const spin = t * 0.12;
    for (const c of this.covers) {
      c.lift = damp(c.lift, c.liftTarget, 4, dt);
      const k = ease(c.lift);
      const g = c.group;
      if (k < 0.001) {
        g.position.copy(c.homePos);
        g.rotation.set(0, c.homeYaw, 0);
      } else {
        const row = rows === 2 ? c.slot % 2 : 0;
        const idx = rows === 2 ? Math.floor(c.slot / 2) : c.slot;
        const a = (idx / perRow) * Math.PI * 2 + spin + (row ? Math.PI / perRow : 0);
        const r = ORBIT_R + row * 0.2;
        const ox = Math.sin(a) * r;
        const oz = -Math.cos(a) * r;
        const oy = 1.45 + row * 1.0 + Math.sin(t * 1.3 + c.slot) * 0.05;
        g.position.set(
          c.homePos.x + (ox - c.homePos.x) * k,
          c.homePos.y + (oy - c.homePos.y) * k + Math.sin(k * Math.PI) * 0.8,
          c.homePos.z + (oz - c.homePos.z) * k
        );
        const faceCam = Math.atan2(this.camera.position.x - g.position.x, this.camera.position.z - g.position.z);
        g.rotation.set(0, shortestAngle(faceCam, c.homeYaw) * (1 - k) + faceCam * k, 0);
      }
      const isCurrent = c.song.key === this.currentKey;
      const targetScale = (isCurrent ? 1.08 : 1) * (c.lift > 0.5 ? 0.95 : 1);
      g.scale.setScalar(damp(g.scale.x, targetScale, 8, dt));
      // In the ring, covers that swing round near the camera fade out (and can't be tapped) so they never block the view.
      const near = g.position.distanceTo(this.camera.position);
      const fade = THREE.MathUtils.lerp(1, THREE.MathUtils.smoothstep(near, 3.3, 4.5), ease(c.lift));
      c.art.material.opacity = fade;
      c.frame.material.opacity = fade;
      g.visible = fade > 0.02;
      const shade = damp(c.art.material.color.r, c.dim, 6, dt);
      c.art.material.color.setScalar(shade);
      if (isCurrent) c.frame.material.color.setRGB(1, 1, 1).multiplyScalar(0.8 + 0.2 * Math.sin(t * 4));
      else c.frame.material.color.copy(c.color).multiplyScalar(shade * 0.9);
    }

    // turntable
    if (this.playing) this.platter.rotation.y -= dt * 3.5; // 33 1/3-ish
    this.armAngle = damp(this.armAngle, this.playing ? 0.42 : 0, 3, dt);
    this.arm.rotation.y = -0.25 - this.armAngle;
    this.arm.rotation.x = this.playing ? 0.02 : -0.04;
    this.heroShow = damp(this.heroShow, this.currentKey ? 1 : 0, 3, dt);
    this.hero.material.opacity = this.heroShow;
    this.heroSize = damp(this.heroSize, this.heroSmall ? HERO_SMALL : 1, 7, dt);
    const grown = (this.heroSize - HERO_SMALL) / (1 - HERO_SMALL); // 0 small .. 1 full
    this.hero.scale.setScalar(this.heroSize);
    this.heroGlow.scale.setScalar(6 * this.heroSize);
    this.heroGlow.scale.z = 1;
    const heroY = HERO_Y_SMALL + (HERO_Y - HERO_Y_SMALL) * grown;
    this.heroGlow.position.y = heroY;
    this.hero.position.y = heroY + Math.sin(t * 1.1) * 0.08 * this.heroSize;
    this.hero.rotation.y = Math.atan2(this.camera.position.x, this.camera.position.z) + Math.sin(t * 0.6) * 0.25;
    this.heroGlow.material.opacity = this.heroShow * (this.playing ? 0.45 + 0.1 * Math.sin(t * 3) : 0.25);
    this.beam.material.opacity = 0.05 + (this.playing ? 0.025 * (1 + Math.sin(t * 2)) : 0);
    this.stars.rotation.y += dt * 0.004;

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    const el = this.canvas;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointercancel', this.onUp);
    el.removeEventListener('wheel', this.onWheel);
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) for (const mat of Array.isArray(m) ? m : [m]) {
        (mat as THREE.MeshBasicMaterial).map?.dispose();
        mat.dispose();
      }
    });
    for (const d of this.disposables) d.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.renderer.dispose();
  }
}

