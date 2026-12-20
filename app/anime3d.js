/* からだログ — お手本アニメの 3D 表示
 * 姿勢は anime.js と同じもの(関節の角度)を使い、体と道具を立体にして描く。
 * 効く場所・矢印・吹き出しは anime.js の描き方をそのまま使い、3D の体に重ねる。
 * three.js(vendor/ に同梱。MIT ライセンス)は、初めて要るときに読み込む。
 * WebGL が使えない端末や、読み込みが間に合わないときは、今までの棒人間のまま。
 *
 * 2D の絵から奥行きを決める決まり:
 * - 横向きの絵: 手前の手足は体の左(+z)、奥の手足は右(-z)。奥の手足が描いてなければ手前を左右に写す
 * - 横から見て腕が短く見えるとき(スノーエンジェルなど)は、足りない長さの分だけ横へ張り出している
 * - 正面向きの絵(ショルダープレスなど)とサイドプランクは、絵の面に体を立てる(奥行き 0) */

/* 2D の絵が体の正面から見たものになっている種目(front() を使っていないもの) */
const PLANE_FRONT = { splank: true };
/* 3D にしない種目(見直しで崩れていたら足す) */
const SKIP = {};

const HIP_Z = 10, SH_Z = 19, NEAR_Z = 12, DEPTH = 22;
const R = { thigh: 8, shin: 6.2, foot: 4, upper: 5.4, fore: 4.4, torsoHip: 11, torsoSh: 13, neck: 4.5, head: 13 };
const BODY = '#c9d1d6', WOOD = '#9aa6ad';

let THREE = null;
let loading = null;

function webglOk() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

function load() {
  if (loading) return loading;
  loading = (webglOk() ? import('./vendor/three.module.min.js') : Promise.reject(new Error('no webgl')))
    .then(m => { THREE = m; api.ready = true; })
    .catch(() => { api.ready = false; });
  return loading;
}

/* その種目を 3D で出せるか(体の胴が取れるか) */
function can(key, lv, def) {
  if (!api.ready || !def || SKIP[key] || !window.Anime || !window.Anime.capture) return false;
  if (def._can3d === undefined) {
    try { def._can3d = window.Anime.capture(def, 0).parts.some(o => o.type === 'trunk'); } catch (e) { def._can3d = false; }
  }
  return def._can3d;
}

function Player(box, def, onFrame, key) {
  const A = window.Anime;
  const { W, H, GROUND } = A.size;
  const BL = A.bones;
  const r = window.devicePixelRatio || 1;

  /* 重ね順: 効く場所(体の後ろ) → 3D の体と道具 → 矢印と吹き出し */
  box.innerHTML = '';
  const layer = () => {
    const cv = document.createElement('canvas');
    cv.width = W * r; cv.height = H * r;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.setTransform(r, 0, 0, r, 0, 0);
    return { cv: cv, g: g };
  };
  const back = layer(), front = layer(), ink = layer();   // ink は画面に出さない(吹き出しの置き場所探し用)

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, r));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  box.appendChild(back.cv);
  box.appendChild(renderer.domElement);
  box.appendChild(front.cv);

  /* 1周ぶんの姿勢から、体(と道具)が動く範囲を測ってカメラを合わせる。壁・ドアの線は入れない */
  const c0 = A.capture(def, 0);
  const flat = !!(c0.front || PLANE_FRONT[key]);
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  const grow = p => {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  };
  for (let i = 0; i < 12; i++) {
    const c = A.capture(def, def.cycle * i / 12);
    c.parts.forEach(o => o.pts.forEach(grow));
    c.props.forEach(o => {
      if (o.kind === 'box') { grow({ x: o.x, y: o.y }); grow({ x: o.x + o.w, y: o.y + o.h }); }
      else if (o.kind === 'chair') { grow({ x: o.x, y: 0 }); grow({ x: o.x + 46, y: o.seat + 46 }); }
      else if (o.kind !== 'line' || o.color !== 'floor') o.pts.forEach(grow);
    });
  }
  const CX = (minX + maxX) / 2, CY = (minY + maxY) / 2 + 8;   // 吹き出しの分、少しだけ上を見る
  const half = Math.max((maxY - minY) / 2 + 28, ((maxX - minX) / 2 + 28) / (W / H));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, W / H, 1, 4000);
  const dist = Math.max(220, half / Math.tan(THREE.MathUtils.degToRad(15)) * 1.08);
  const target = new THREE.Vector3(0, CY, 0);
  // 最初の向き(少し斜め・少し上から)。寝て行う種目は、床に広げた手足が見えるよう高めから見下ろす
  const lying = maxY - minY < 80;
  const VIEW = { theta: flat ? 0.35 : 0.45, phi: lying ? 0.55 : 0.2 };
  const view = { theta: VIEW.theta, phi: VIEW.phi };
  const placeCamera = () => {
    camera.position.set(
      target.x + dist * Math.sin(view.theta) * Math.cos(view.phi),
      target.y + dist * Math.sin(view.phi),
      target.z + dist * Math.cos(view.theta) * Math.cos(view.phi));
    camera.lookAt(target);
    camera.updateMatrixWorld();
  };
  placeCamera();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa6ab, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.1);
  sun.position.set(60, 320, 200);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 260, bottom: -260, near: 10, far: 900 });
  scene.add(sun);

  const col0 = A.colors();
  const disc = new THREE.Mesh(new THREE.CircleGeometry(Math.max(80, (maxX - minX) / 2 + 36), 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(col0.floor || '#d9e4e2'), transparent: true, opacity: 0.55 }));
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = -0.5;
  scene.add(disc);
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.ShadowMaterial({ opacity: 0.22 }));
  shade.rotation.x = -Math.PI / 2;
  shade.receiveShadow = true;
  scene.add(shade);

  /* 部品は種類ごとに使い回す */
  const M = {
    body: new THREE.MeshStandardMaterial({ color: BODY, roughness: 0.55, metalness: 0.05 }),
    wood: new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.8 }),
    wall: new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.9, transparent: true, opacity: 0.28, depthWrite: false }),
    band: new THREE.MeshStandardMaterial({ color: new THREE.Color(col0.accent || '#2f7d79'), roughness: 0.5 }),
    dark: new THREE.MeshStandardMaterial({ color: '#56616a', roughness: 0.6 }),
  };
  const G = {
    cyl: new THREE.CylinderGeometry(1, 1, 1, 20),
    sph: new THREE.SphereGeometry(1, 24, 16),
    box: new THREE.BoxGeometry(1, 1, 1),
  };
  const pool = {}, used = {};
  const take = (geo, mat) => {
    const k = geo + ':' + mat;
    pool[k] = pool[k] || [];
    used[k] = used[k] || 0;
    const i = used[k]++;
    if (!pool[k][i]) {
      const m = new THREE.Mesh(G[geo], M[mat]);
      m.castShadow = mat !== 'wall';
      m.receiveShadow = mat === 'wood';
      scene.add(m);
      pool[k][i] = m;
    }
    pool[k][i].visible = true;
    return pool[k][i];
  };
  const UP = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();
  const v3 = (p, z) => new THREE.Vector3(p.x - CX, p.y, z);
  const rod = (a, b, rad, mat) => {
    tmp.subVectors(b, a);
    const len = tmp.length();
    if (len < 0.01) return;
    const m = take('cyl', mat || 'body');
    m.position.copy(a).addScaledVector(tmp, 0.5);
    m.quaternion.setFromUnitVectors(UP, tmp.normalize());
    m.scale.set(rad, len, rad);
  };
  const ball = (p, rad, mat) => { const m = take('sph', mat || 'body'); m.position.copy(p); m.scale.setScalar(rad); };
  /* 2D の左下 (x, y) から幅 w・高さ h、奥行き z0〜z1 の箱 */
  const block = (x, y, w, h, z0, z1, mat) => {
    const m = take('box', mat || 'wood');
    m.position.set(x + w / 2 - CX, y + h / 2, (z0 + z1) / 2);
    m.scale.set(Math.max(0.5, w), Math.max(0.5, h), Math.max(0.5, z1 - z0));
    m.quaternion.identity();
  };
  const near2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /* 横から見て短く見える腕は、足りない長さの分だけ体の外へ張り出す */
  function armZ(pts, z0) {
    const zs = [z0];
    const sgn = z0 >= 0 ? 1 : -1;
    const lens = [BL.upper, BL.fore];
    for (let i = 0; i < pts.length - 1; i++) {
      const d = near2(pts[i], pts[i + 1]), Lb = lens[i] || BL.fore;
      const dz = d < Lb * 0.85 ? Math.sqrt(Lb * Lb - d * d) : 0;
      zs.push(zs[i] + sgn * dz);
    }
    return zs;
  }

  function build(c) {
    Object.keys(used).forEach(k => { used[k] = 0; });
    const placed = [];   // 置いた手足の点(チューブの端をつなぐため)
    const near = c.parts.filter(o => !o.far);
    const trunks = near.filter(o => o.type === 'trunk');
    const hip = trunks.length ? trunks[0].pts[0] : null;
    const sh = trunks.length ? trunks[trunks.length - 1].pts[1] : null;

    trunks.forEach((o, i) => {
      const t0 = i / trunks.length, t1 = (i + 1) / trunks.length;
      const r0 = R.torsoHip + (R.torsoSh - R.torsoHip) * t0, r1 = R.torsoHip + (R.torsoSh - R.torsoHip) * t1;
      const a = v3(o.pts[0], 0), b = v3(o.pts[1], 0);
      rod(a, b, (r0 + r1) / 2);
      ball(a, r0); ball(b, r1 * 0.92);
    });
    if (!flat && hip) rod(v3(hip, -HIP_Z), v3(hip, HIP_Z), R.thigh);
    if (!flat && sh) rod(v3(sh, -SH_Z), v3(sh, SH_Z), R.upper);
    const heads = near.filter(o => o.type === 'head');
    if (heads.length) {
      const hc = v3(heads[heads.length - 1].pts[0], 0);
      if (sh) rod(v3(sh, 0), hc, R.neck);
      ball(hc, R.head);
    }

    const limb = (o, z0, type) => {
      const zs = (type === 'arm' && !flat) ? armZ(o.pts, z0) : o.pts.map(() => z0);
      const pts = o.pts.map((p, i) => v3(p, zs[i]));
      const root = type === 'leg' ? hip : sh;
      for (let i = 0; i < pts.length - 1; i++) {
        const len = pts[i].distanceTo(pts[i + 1]);
        const atRoot = root && (near2(o.pts[i], root) < 4 || near2(o.pts[i + 1], root) < 4);
        let rad;
        if (type === 'leg') rad = len < 20 ? R.foot : (atRoot ? R.thigh : R.shin);
        else rad = atRoot ? R.upper : R.fore;
        rod(pts[i], pts[i + 1], rad);
        ball(pts[i + 1], rad * 1.02);
      }
      ball(pts[0], type === 'leg' ? R.foot : R.upper);
      o.pts.forEach((p, i) => placed.push({ x: p.x, y: p.y, z: zs[i] }));
    };
    ['leg', 'arm'].forEach(type => {
      const z = type === 'leg' ? HIP_Z : SH_Z;
      const nl = near.filter(o => o.type === type);
      const fl = c.parts.filter(o => o.far && o.type === type);
      if (flat) { nl.concat(fl).forEach(o => limb(o, 0, type)); return; }
      nl.forEach(o => limb(o, z, type));
      (fl.length ? fl : nl).forEach(o => limb(o, -z, type));
    });

    /* 道具 */
    const anchors = [];
    c.props.forEach(o => {
      if (o.kind === 'anchor') {
        const p = o.pts[0];
        const z = o.front ? 90 : 0;            // フェイスプルのアンカーは体の前
        anchors.push({ x: p.x, y: p.y, z: z });
        ball(v3(p, z), 4, 'band');
        if (!o.front && !flat) block(p.x + 2, 0, 4, 200, -70, 70, 'wall');   // ドア
      }
    });
    const endZ = (p, side) => {
      let best = null, bd = 9;
      placed.forEach(q => {
        if (!flat && q.z * side < 0) return;
        const d = near2(p, q);
        if (d < bd) { bd = d; best = q; }
      });
      if (best) return best.z;
      const an = anchors.find(q => near2(p, q) < 6);
      return an ? an.z : 0;
    };
    c.props.forEach(o => {
      if (o.kind === 'box') {
        block(o.x, o.y, o.w, o.h, -DEPTH, DEPTH);
      } else if (o.kind === 'chair') {
        const x = o.x, s = o.seat;
        block(x, s - 6, 46, 6, -DEPTH, DEPTH);
        [x + 3, x + 38].forEach(lx => [-DEPTH + 2, DEPTH - 7].forEach(z => block(lx, 0, 5, s - 6, z, z + 5)));
        block(x, s, 5, 46, -DEPTH, DEPTH);
      } else if (o.kind === 'band') {
        const [a, b] = o.pts;
        (flat ? [1] : [1, -1]).forEach(side => rod(v3(a, endZ(a, side)), v3(b, endZ(b, side)), 1.3, 'band'));
      } else if (o.kind === 'wheel') {
        const p = o.pts[0];
        const m = take('cyl', 'dark');
        m.position.copy(v3(p, 0));
        m.quaternion.setFromUnitVectors(UP, new THREE.Vector3(0, 0, 1));
        m.scale.set(o.r, 10, o.r);
        rod(v3(p, -SH_Z), v3(p, SH_Z), 1.8, 'dark');
      } else if (o.kind === 'line') {
        if (o.color === 'accent') {                       // タオル
          if (flat) rod(v3(o.pts[0], 0), v3(o.pts[o.pts.length - 1], 0), 3, 'band');
          else {
            const m2 = { x: (o.pts[0].x + o.pts[o.pts.length - 1].x) / 2, y: (o.pts[0].y + o.pts[o.pts.length - 1].y) / 2 };
            rod(v3(m2, -SH_Z - 4), v3(m2, SH_Z + 4), 3, 'band');
          }
        } else if (o.color === 'ink') {                   // 正面向きの両肩
          rod(v3(o.pts[0], 0), v3(o.pts[1], 0), R.upper);
        } else if (o.color === 'floor') {                 // 壁・ドア・棒
          const a = o.pts[0], b = o.pts[o.pts.length - 1];
          const upright = Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) > 60;
          if (upright && !flat) block(a.x - o.w / 2, Math.min(a.y, b.y), o.w, Math.min(200, Math.abs(a.y - b.y)), -70, 70, 'wall');
          else rod(v3(a, 0), v3(b, 0), Math.max(1.5, o.w / 2), 'wood');
        }
      }
    });
    Object.keys(pool).forEach(k => { for (let i = used[k] || 0; i < pool[k].length; i++) pool[k][i].visible = false; });
  }

  /* 2D の位置(手前の面)を、いまのカメラで見た画面上の位置へ直す */
  const nz = flat ? 0 : NEAR_Z;
  const pv = new THREE.Vector3();
  const proj = p => {
    pv.set(p.x - CX, p.y, nz).project(camera);
    return { x: (pv.x + 1) / 2 * W, y: GROUND - (1 - pv.y) / 2 * H };
  };

  function resize() {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = window.ResizeObserver ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(box);
  resize();

  /* 横になぞると回る。ダブルタップで最初の向きへ */
  let drag = null;
  front.cv.addEventListener('pointerdown', ev => { drag = { x: ev.clientX, t: view.theta }; });
  front.cv.addEventListener('pointermove', ev => {
    if (!drag) return;
    view.theta = drag.t - (ev.clientX - drag.x) * 0.012;
  });
  const end = () => { drag = null; };
  front.cv.addEventListener('pointerup', end);
  front.cv.addEventListener('pointercancel', end);
  front.cv.addEventListener('pointerleave', end);
  front.cv.addEventListener('dblclick', () => { view.theta = VIEW.theta; view.phi = VIEW.phi; });

  const draw = sec => {
    const col = A.colors();
    const c = A.capture(def, sec);
    build(c);
    placeCamera();
    renderer.render(scene, camera);
    [back, front, ink].forEach(l => l.g.clearRect(0, 0, W, H));
    A.silhouette(ink.g, c.parts, proj);
    return A.decorate(back.g, front.g, def, c.J, c.f, col, proj, ink.g);
  };

  this.playing = !A.reduce;
  this.speed = 1;
  let held = 0, last = performance.now(), raf = 0;
  const loop = now => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (this.playing) held += dt * this.speed;
    const f = draw(held);
    if (onFrame) onFrame(f);
    raf = requestAnimationFrame(loop);
  };
  const f0 = draw(0);
  if (onFrame) onFrame(f0);
  raf = requestAnimationFrame(loop);

  this.seek = sec => { held = sec; return draw(sec); };   // 確かめる用: その秒の姿勢を描く
  this.stop = () => {
    cancelAnimationFrame(raf);
    if (ro) ro.disconnect();
    renderer.dispose();
    if (renderer.forceContextLoss) renderer.forceContextLoss();   // スマホは同時に持てる数が少ない
    box.innerHTML = '';
  };
}

const api = { ready: false, load: load, can: can, Player: Player };
window.Anime3D = api;

/* 起動の邪魔をしないよう、少し待ってから読み込んでおく */
if (document.readyState === 'complete') setTimeout(load, 1200);
else window.addEventListener('load', () => setTimeout(load, 1200));
