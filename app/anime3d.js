/* からだログ — お手本アニメの 3D 表示
 * 姿勢は anime.js と同じもの(関節の角度)を使い、体だけを立体の人形にして描く。
 * 効く場所・矢印・吹き出しは anime.js の描き方をそのまま使い、3D の体に重ねる。
 * three.js(vendor/ に同梱。MIT ライセンス)は、初めて要るときに読み込む。
 * 使えない端末や、椅子・チューブなど体以外のものが要る種目は、今までの棒人間のまま。 */

/* 3D で出す種目と段階(0 から)。体だけで描けて、左右が同じ動きのものから始める */
const SHOW = {
  squat: [1],
  push: [1, 2],
  pike: [0, 1],
  plank: [0, 1],
  hip: [0],
  legraise: [0, 1, 2],
  crunch: [0, 1, 2],
  superman: [0, 1, 2],
};

const HIP_Z = 10, SH_Z = 19, NEAR_Z = 12;   // 体の左右の幅(半分)と、吹き出しを合わせる手前の面
const R = { thigh: 8, shin: 6.2, foot: 4, upper: 5.4, fore: 4.4, torsoHip: 11, torsoSh: 13, neck: 4.5, head: 13 };
const VIEW = { theta: 0.45, phi: 0.2 };        // 最初の向き(横から少し斜め・少し上から)
const BODY = '#c9d1d6';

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

/* その種目・段階を 3D で出せるか。1周ぶんの姿勢を見て、体以外のものが無いことを確かめる */
function can(key, lv, def) {
  if (!api.ready || !def || !window.Anime || !window.Anime.capture) return false;
  if ((SHOW[key] || []).indexOf(Number(lv) || 0) < 0) return false;
  if (def._can3d === undefined) {
    let ok = true;
    for (let i = 0; i < 8 && ok; i++) {
      const c = window.Anime.capture(def, def.cycle * i / 8);
      ok = !c.other && c.parts.some(o => o.type === 'trunk');
    }
    def._can3d = ok;
  }
  return def._can3d;
}

function Player(box, def, onFrame) {
  const A = window.Anime;
  const { W, H, GROUND } = A.size;
  const r = window.devicePixelRatio || 1;

  /* 重ね順: 効く場所(体の後ろ) → 3D の体 → 矢印と吹き出し */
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

  /* 1周ぶんの姿勢から、体が動く範囲を測ってカメラを合わせる */
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < 12; i++) {
    A.capture(def, def.cycle * i / 12).parts.forEach(o => o.pts.forEach(p => {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }));
  }
  const CX = (minX + maxX) / 2, CY = (minY + maxY) / 2 + 8;   // 吹き出しの分、少しだけ上を見る
  const half = Math.max((maxY - minY) / 2 + 28, ((maxX - minX) / 2 + 28) / (W / H));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, W / H, 1, 4000);
  const dist = Math.max(220, half / Math.tan(THREE.MathUtils.degToRad(15)) * 1.08);
  const target = new THREE.Vector3(0, CY, 0);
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

  /* 人形は、筒(骨)と玉(関節)を使い回して組む */
  const mat = new THREE.MeshStandardMaterial({ color: BODY, roughness: 0.55, metalness: 0.05 });
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 20);
  const sph = new THREE.SphereGeometry(1, 24, 16);
  const pool = { c: [], s: [] };
  const used = { c: 0, s: 0 };
  const UP = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();
  const take = (kind, geo) => {
    const i = used[kind]++;
    if (!pool[kind][i]) {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      scene.add(m);
      pool[kind][i] = m;
    }
    pool[kind][i].visible = true;
    return pool[kind][i];
  };
  const v3 = (p, z) => new THREE.Vector3(p.x - CX, p.y, z);
  const bone = (a, b, rad) => {
    tmp.subVectors(b, a);
    const len = tmp.length();
    if (len < 0.01) return;
    const m = take('c', cyl);
    m.position.copy(a).addScaledVector(tmp, 0.5);
    m.quaternion.setFromUnitVectors(UP, tmp.normalize());
    m.scale.set(rad, len, rad);
  };
  const joint = (p, rad) => { const m = take('s', sph); m.position.copy(p); m.scale.setScalar(rad); };

  function build(parts) {
    used.c = 0; used.s = 0;
    const near = parts.filter(o => !o.far);
    const trunks = near.filter(o => o.type === 'trunk');
    const hip = trunks.length ? trunks[0].pts[0] : null;
    const sh = trunks.length ? trunks[trunks.length - 1].pts[1] : null;
    trunks.forEach((o, i) => {
      const t0 = i / trunks.length, t1 = (i + 1) / trunks.length;
      const r0 = R.torsoHip + (R.torsoSh - R.torsoHip) * t0, r1 = R.torsoHip + (R.torsoSh - R.torsoHip) * t1;
      const a = v3(o.pts[0], 0), b = v3(o.pts[1], 0);
      bone(a, b, (r0 + r1) / 2);
      joint(a, r0); joint(b, r1 * 0.92);
    });
    if (hip) bone(v3(hip, -HIP_Z), v3(hip, HIP_Z), R.thigh);
    if (sh) bone(v3(sh, -SH_Z), v3(sh, SH_Z), R.upper);
    near.filter(o => o.type === 'head').forEach(o => {
      const c = v3(o.pts[0], 0);
      if (sh) bone(v3(sh, 0), c, R.neck);
      joint(c, R.head);
    });
    /* 手足は手前の1本を左右に写す(奥の手足は2Dで見やすくするためにずらしてあるので使わない) */
    ['leg', 'arm'].forEach(type => {
      let list = near.filter(o => o.type === type);
      if (!list.length) list = parts.filter(o => o.type === type);
      const z = type === 'leg' ? HIP_Z : SH_Z;
      list.forEach(o => [-z, z].forEach(zz => {
        const pts = o.pts.map(p => v3(p, zz));
        for (let i = 0; i < pts.length - 1; i++) {
          const len = pts[i].distanceTo(pts[i + 1]);
          let rad;
          if (type === 'leg') rad = len < 20 ? R.foot : (i === pts.length - 2 ? R.thigh : R.shin);
          else rad = i === 0 ? R.upper : R.fore;
          bone(pts[i], pts[i + 1], rad);
          joint(pts[i + 1], rad * 1.02);
        }
        joint(pts[0], type === 'leg' ? R.foot : R.upper);
      }));
    });
    for (let i = used.c; i < pool.c.length; i++) pool.c[i].visible = false;
    for (let i = used.s; i < pool.s.length; i++) pool.s[i].visible = false;
  }

  /* 2D の位置(手前の面)を、いまのカメラで見た画面上の位置へ直す */
  const pv = new THREE.Vector3();
  const proj = p => {
    pv.set(p.x - CX, p.y, NEAR_Z).project(camera);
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
    build(c.parts);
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
