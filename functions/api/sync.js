/* 端末どうしの同期の受け口 — Cloudflare Pages Functions + D1
 *
 * アプリ → /api/sync → D1(Cloudflare のデータベース)
 *
 * ここに届くのは、端末の中で暗号化した記録だけ。鍵(同期コード)はサーバーに来ないので、
 * サーバーもデータベースも中身を読めない。置いているのは「暗号文・版番号・更新時刻」の3つ。
 *
 * 必要な設定(Cloudflare のダッシュボードで行う。コードにもページにも書かない)
 *   SYNC_DB           … D1 データベースの紐づけ(Bindings に D1 を足し、変数名を SYNC_DB にする)
 *   FEEDBACK_AIKOTOBA … 合言葉。意見の受け口と同じものを使う
 *
 * 合言葉がある理由: このアプリにはログインが無いので、
 * これが無いと誰でもデータベースに書き込めてしまう。
 *
 * 取り合いの決まり: 書くときは「自分が最後に見た版番号(base)」を添える。
 * サーバーの版と違えば書かずに 409 と今の中身を返し、端末の側でまとめ直してもらう。
 */

const MAX_DATA = 1500000;            // 暗号文の上限(文字数)。D1 の1行の上限 2MB より小さく
const ID_RE = /^[0-9a-f]{64}$/;      // 同期コードから作ったハッシュ。コードそのものは来ない

let tableReady = false;

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (!env.SYNC_DB || !env.FEEDBACK_AIKOTOBA) {
      return json({ ok: false, error: '同期の準備がまだです(サーバーの設定待ち)' }, 503);
    }
    if (request.method === 'GET') return await handleGet(request, env);
    if (request.method === 'POST') return await handlePost(request, env);
    return json({ ok: false, error: 'この方法では受け付けていません' }, 405);
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: 'サーバー側で問題が起きました' }, 500);
  }
}

/* ---------- 共通 ---------- */

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// 合言葉の照合。長さが違っても早く抜けないようにして、総当たりの手がかりを減らす
function aikotobaOk(given, real) {
  const a = String(given || ''), b = String(real || '');
  if (!a || !b) return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

// 表が無ければ作る。ダッシュボードで表を作る手間を省くため
async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare(
    'CREATE TABLE IF NOT EXISTS sync (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)'
  ).run();
  tableReady = true;
}

async function current(db, id) {
  return db.prepare('SELECT rev, data FROM sync WHERE id = ?').bind(id).first();
}

/* ---------- 読む: 今の版番号と暗号文を返す ---------- */

async function handleGet(request, env) {
  // 合言葉と ID は URL に載せない(通信記録やブラウザの履歴に残るため)。ヘッダーで受ける
  if (!aikotobaOk(request.headers.get('X-Aikotoba'), env.FEEDBACK_AIKOTOBA)) {
    return json({ ok: false, error: '合言葉が違います' }, 401);
  }
  const id = String(request.headers.get('X-Sync-Id') || '');
  if (!ID_RE.test(id)) return json({ ok: false, error: '同期コードの形が違います' }, 400);
  await ensureTable(env.SYNC_DB);
  const row = await current(env.SYNC_DB, id);
  return json({ ok: true, rev: row ? row.rev : 0, data: row ? row.data : null });
}

/* ---------- 書く: 版番号が合っているときだけ置き換える ---------- */

async function handlePost(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: '形式が違います' }, 400); }
  if (!body || !aikotobaOk(body.aikotoba, env.FEEDBACK_AIKOTOBA)) {
    return json({ ok: false, error: '合言葉が違います' }, 401);
  }
  const id = String(body.id || '');
  const base = Number(body.base);
  const data = body.data;
  if (!ID_RE.test(id)) return json({ ok: false, error: '同期コードの形が違います' }, 400);
  if (!Number.isInteger(base) || base < 0) return json({ ok: false, error: '版番号が違います' }, 400);
  if (typeof data !== 'string' || !data || data.length > MAX_DATA) {
    return json({ ok: false, error: 'データが大きすぎるか、空です' }, 400);
  }

  const db = env.SYNC_DB;
  await ensureTable(db);
  const now = Date.now();
  // 1文で「確かめて書く」をするので、2台が同時に書いても片方だけが通る
  const r = base === 0
    ? await db.prepare('INSERT INTO sync (id, rev, data, updated) VALUES (?, 1, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, data, now).run()
    : await db.prepare('UPDATE sync SET rev = rev + 1, data = ?, updated = ? WHERE id = ? AND rev = ?')
      .bind(data, now, id, base).run();

  if (r.meta && r.meta.changes > 0) return json({ ok: true, rev: base + 1 });

  // 別の端末が先に書いていた。今の中身を返して、端末の側でまとめてもらう
  const row = await current(db, id);
  return json({ ok: false, conflict: true, rev: row ? row.rev : 0, data: row ? row.data : null }, 409);
}
