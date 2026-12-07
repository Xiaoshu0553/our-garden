import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import test from 'node:test';
import contract from '../lib/release-contract.cjs';
import { createReleaseMirror, versionedDownload } from '../lib/release-mirror.mjs';
import { createApp } from '../server.mjs';

const targets = [...Object.keys(contract.assetSuffixes), 'android'];
const asset = Buffer.from('a verified installer sample');

function release(version) {
  const sha256 = createHash('sha256').update(asset).digest('hex');
  return {
    schemaVersion: 1, version, publishedAt: '2026-12-07T00:00:00.000Z', notes: '测试版本',
    assets: Object.fromEntries(targets.map(key => [key, {
      url: `${contract.source}/releases/download/v${version}/${contract.assetFilename(key, version)}`,
      sha256, size: asset.length,
    }])),
  };
}

async function fixture(t, options) {
  const directory = await mkdtemp(join(tmpdir(), 'garden-release-mirror-'));
  const mirrors = [];
  let mirror;
  function restart() {
    mirror?.close();
    mirror = createReleaseMirror({ directory, enabled: true, ...options });
    mirrors.push(mirror);
    return mirror;
  }
  restart();
  const server = createServer(async (request, response) => {
    const item = versionedDownload(request.url);
    if (!item) { response.writeHead(404); response.end(); return; }
    if (await mirror.serve(request, response, item.version, item.target, { immutable: true })) return;
    response.writeHead(302, { location: item.official });
    response.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const item of mirrors) item.close();
    const closed = once(server, 'close');
    server.close(); server.closeAllConnections();
    await closed;
    const inside = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  });
  return {
    directory, restart, sync: value => mirror.sync(value),
    download: (version, target, request = {}) => fetch(`http://127.0.0.1:${server.address().port}/download/releases/v${version}/${contract.assetFilename(target, version)}`, { redirect: 'manual', ...request }),
  };
}

test('完整校验前回退 GitHub，完成后支持 APK、桌面包、HEAD 和 Range，重启仍可下载', async t => {
  const requests = [];
  let start, finish;
  const started = new Promise(resolve => { start = resolve; });
  const delay = new Promise(resolve => { finish = resolve; });
  const current = release('0.4.5');
  const f = await fixture(t, { fetchAsset: async (url, options) => {
    requests.push(url);
    assert.equal(options.headers.Range, 'bytes=0-');
    assert.equal(options.redirect, 'manual');
    if (requests.length === 1) { start(); await delay; }
    return new Response(asset);
  } });
  const sync = f.sync(current);
  await started;
  try {
    const fallback = await f.download(current.version, 'android');
    assert.equal(fallback.status, 302);
    assert.equal(fallback.headers.get('location'), current.assets.android.url);
    assert.deepEqual(requests, [current.assets.android.url]);
  } finally { finish(); }
  await sync;
  assert.equal(requests.length, targets.length);

  const apk = await f.download(current.version, 'android');
  assert.equal(apk.status, 200);
  assert.equal(apk.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.deepEqual(Buffer.from(await apk.arrayBuffer()), asset);
  const head = await f.download(current.version, 'darwin-x64', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(asset.length));
  assert.equal(await head.text(), '');
  const part = await f.download(current.version, 'win32-x64', { headers: { Range: 'bytes=2-6' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 2-6/${asset.length}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), asset.subarray(2, 7));
  const bad = await f.download(current.version, 'android', { headers: { Range: `bytes=${asset.length}-` } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get('content-range'), `bytes */${asset.length}`);

  f.restart();
  assert.equal((await f.download(current.version, 'android', { method: 'HEAD' })).status, 200);
  assert.equal(requests.length, targets.length);
});

test('禁止镜像错误哈希、不完整文件和不可信重定向，磁盘上限淘汰较早安装包', async t => {
  const current = release('0.4.5');
  const next = release('0.4.6');
  const requests = [];
  const f = await fixture(t, { maximumBytes: asset.length * targets.length, fetchAsset: async url => {
    requests.push(url);
    if (url === next.assets['win32-x64'].url) return new Response(Buffer.alloc(asset.length));
    if (url === next.assets['darwin-x64'].url) return new Response(asset.subarray(0, 3));
    if (url === next.assets['darwin-arm64'].url) return new Response(null, { status: 302, headers: { Location: 'https://example.invalid/wrong.dmg' } });
    return new Response(asset);
  } });
  await f.sync(current);
  assert.equal((await f.download(current.version, 'android', { method: 'HEAD' })).status, 200);
  await f.sync(next);
  await Promise.all(['win32-x64', 'darwin-x64', 'darwin-arm64'].map(async target => {
    const response = await f.download(next.version, target, { method: 'HEAD' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), next.assets[target].url);
  }));
  assert.equal((await f.download(current.version, 'android', { method: 'HEAD' })).status, 302);
  assert.equal((await f.download(next.version, 'android', { method: 'HEAD' })).status, 200);
  assert.deepEqual(await readdir(f.directory), [`v${next.version}`]);
  const names = await readdir(join(f.directory, `v${next.version}`));
  assert.ok(names.every(name => !name.endsWith('.pending')));
  assert.equal(requests.some(url => url.includes('example.invalid')), false);
});

test('网页最新版本与固定版本路由先回退 GitHub，镜像就绪后提供同一文件', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'garden-release-app-'));
  const current = release('0.4.5');
  let unblock;
  const delay = new Promise(resolve => { unblock = resolve; });
  const server = createApp({
    dataDir: directory, githubReleaseMirror: true,
    githubReleaseFetch: async () => Response.json(current),
    githubReleaseAssetFetch: async () => { await delay; return new Response(asset); },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    unblock();
    const closed = once(server, 'close');
    server.close(); server.closeAllConnections();
    await closed;
    const inside = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const latest = `${base}/download/android`;
  const versioned = `${base}/download/releases/v${current.version}/${contract.assetFilename('android', current.version)}`;
  const head = url => fetch(url, { method: 'HEAD', redirect: 'manual' });
  const metadata = await (await fetch(`${base}/api/android/release`)).json();
  assert.deepEqual(metadata.release.asset, current.assets.android);
  for (const url of [latest, versioned]) {
    const fallback = await head(url);
    assert.equal(fallback.status, 302);
    assert.equal(fallback.headers.get('location'), metadata.release.asset.url);
  }

  unblock();
  let response;
  for (let attempts = 0; attempts < 40; attempts += 1) {
    response = await head(latest);
    if (response.status === 200) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const fixed = await fetch(versioned, { headers: { Range: 'bytes=-8' } });
  assert.equal(fixed.status, 206);
  assert.equal(fixed.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(Buffer.from(await fixed.arrayBuffer()), asset.subarray(-8));
  assert.equal((await head(`${base}/download/releases/v${current.version}/mismatched.apk`)).status, 404);
  assert.equal((await fetch(versioned, { method: 'POST' })).status, 405);
});
