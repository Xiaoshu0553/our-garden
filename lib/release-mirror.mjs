import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import contract from './release-contract.cjs';

const targets = ['android', ...Object.keys(contract.assetSuffixes)];
const releaseDirectories = /^v((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))$/;
const pendingFilename = /^\.(?:asset|manifest)-[0-9a-f-]{36}\.pending$/;
const hosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const manifestName = 'release.json';

export function versionedDownload(pathname) {
  const match = pathname.match(/^\/download\/releases\/(v[0-9.]+)\/([^/]+)$/);
  if (!match) return null;
  const version = match[1].match(releaseDirectories)?.[1];
  if (!version) return null;
  const target = targets.find(key => contract.assetFilename(key, version) === match[2]);
  return target ? { version, target, official: `${contract.source}/releases/download/v${version}/${match[2]}` } : null;
}

function requestedRange(request, size, etag) {
  const header = request.headers.range;
  if (!header || (request.headers['if-range'] && request.headers['if-range'] !== etag)) return null;
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = Math.min(size - 1, match[1] && match[2] ? Number(match[2]) : size - 1);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return false;
  return { start, end };
}

async function installerResponse(fetchAsset, asset, signal) {
  let url = new URL(asset.url);
  for (let redirects = 0; redirects < 6; redirects += 1) {
    if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.username || url.password || url.port) {
      throw new Error('安装包下载重定向来源不受信任。');
    }
    const response = await fetchAsset(url.href, { signal, redirect: 'manual', headers: { Range: 'bytes=0-' } });
    if (!redirectStatuses.has(response.status)) {
      if ((response.status === 200 || response.status === 206) && response.body) return response;
      await response.body?.cancel();
      throw new Error('GitHub 安装包暂时不可用。');
    }
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw new Error('GitHub 安装包重定向缺少地址。');
    url = new URL(location, url);
  }
  throw new Error('GitHub 安装包重定向次数过多。');
}

async function saveInstaller(fetchAsset, asset, filename, directory, shutdown) {
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(10 * 60_000)]);
  const temporary = join(directory, `.asset-${randomUUID()}.pending`);
  const response = await installerResponse(fetchAsset, asset, signal);
  const hash = createHash('sha256');
  let bytes = 0;
  const verify = new Transform({ transform(chunk, _encoding, done) {
    bytes += chunk.length;
    if (bytes > asset.size) return done(new Error('安装包超出清单字节数。'));
    hash.update(chunk);
    done(null, chunk);
  } });
  try {
    await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(temporary, { mode: 0o600, flags: 'wx' }), { signal });
    if (bytes !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('安装包校验失败。');
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function fileSize(filename) {
  try {
    const item = await lstat(filename);
    return item.isFile() ? item.size : 0;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

export function createReleaseMirror({ directory, enabled, fetchAsset = fetch, maximumBytes = 2 * 1024 ** 3, retainedVersions = 2 }) {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || !Number.isSafeInteger(retainedVersions) || retainedVersions < 1) {
    throw new Error('安装包存储上限与保留版本数必须是正整数。');
  }
  const versions = new Map();
  const directories = new Set();
  const shutdown = new AbortController();
  const releasePath = version => join(directory, `v${version}`);
  const filePath = (version, target) => join(releasePath(version), contract.assetFilename(target, version));
  let wanted;
  let worker;

  async function initialize() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const version = entry.isDirectory() && entry.name.match(releaseDirectories)?.[1];
      if (!version) continue;
      directories.add(version);
      const path = releasePath(version);
      const files = await readdir(path, { withFileTypes: true });
      for (const file of files.filter(item => item.isFile() && pendingFilename.test(item.name))) {
        await unlink(join(path, file.name)).catch(() => {});
      }
      try {
        const manifestPath = join(path, manifestName);
        const size = await fileSize(manifestPath);
        if (!size || size > 64 * 1024) continue;
        const release = contract.validateUnifiedRelease(JSON.parse(await readFile(manifestPath, 'utf8')));
        if (release.version === version) versions.set(version, release);
      } catch { /* Invalid storage metadata is never advertised. */ }
    }
  }

  const ready = enabled ? initialize().then(() => true, () => false) : Promise.resolve(false);

  function olderVersions(version) {
    return [...directories].filter(item => contract.compareVersions(item, version) < 0)
      .sort(contract.compareVersions);
  }

  async function removeVersion(version) {
    versions.delete(version);
    for (const target of targets) {
      try { await unlink(filePath(version, target)); }
      catch (error) { if (error.code !== 'ENOENT') return false; }
    }
    const path = releasePath(version);
    await unlink(join(path, manifestName)).catch(() => {});
    await rmdir(path).catch(() => {});
    directories.delete(version);
    return true;
  }

  async function storedBytes() {
    let total = 0;
    for (const version of directories) {
      for (const target of targets) total += await fileSize(filePath(version, target));
    }
    return total;
  }

  async function reserve(version, size) {
    if (size > maximumBytes) return false;
    let available = maximumBytes - await storedBytes();
    for (const previous of olderVersions(version)) {
      if (available >= size) break;
      await removeVersion(previous);
      available = maximumBytes - await storedBytes();
    }
    return available >= size;
  }

  async function storeManifest(release) {
    const path = releasePath(release.version);
    const temporary = join(path, `.manifest-${randomUUID()}.pending`);
    await mkdir(path, { recursive: true, mode: 0o700 });
    directories.add(release.version);
    try {
      await writeFile(temporary, `${JSON.stringify(release)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, join(path, manifestName));
      versions.set(release.version, release);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }

  async function mirror(release) {
    const { assets, version } = release;
    const previous = versions.get(version);
    if (previous && JSON.stringify(previous.assets) !== JSON.stringify(assets)) return;
    if (!previous) {
      if (directories.has(version) && !await removeVersion(version)) return;
      await storeManifest(release);
    }
    const oldest = olderVersions(version);
    while (oldest.length >= retainedVersions) await removeVersion(oldest.shift());
    if (!await reserve(version, 0)) {
      let size = await storedBytes();
      for (const target of [...targets].reverse()) {
        if (size <= maximumBytes) break;
        const path = filePath(version, target);
        const bytes = await fileSize(path);
        if (!bytes) continue;
        await unlink(path);
        size -= bytes;
      }
    }
    for (const target of targets) {
      if (shutdown.signal.aborted || (wanted && wanted.version !== version)) return;
      try {
        const path = filePath(version, target);
        const bytes = await fileSize(path);
        if (bytes === assets[target].size) continue;
        if (bytes) await unlink(path);
        if (await reserve(version, assets[target].size)) {
          await saveInstaller(fetchAsset, assets[target], path, releasePath(version), shutdown.signal);
        }
      } catch { /* Permit exact GitHub download fallback and retry on the next sync. */ }
    }
  }

  async function processQueue() {
    if (!await ready) {
      wanted = null;
      return;
    }
    while (wanted && !shutdown.signal.aborted) {
      const release = wanted;
      wanted = null;
      await mirror(release).catch(() => {});
    }
  }

  function runQueue() {
    worker ??= processQueue().finally(() => {
      worker = undefined;
      if (wanted && !shutdown.signal.aborted) void runQueue();
    });
    return worker;
  }

  return {
    sync(release) {
      if (!enabled || !release || shutdown.signal.aborted) return Promise.resolve();
      wanted = release;
      return runQueue();
    },
    async serve(request, response, version, target, { immutable = false } = {}) {
      if (!await ready) return false;
      const asset = versions.get(version)?.assets[target];
      if (!asset || await fileSize(filePath(version, target)).catch(() => 0) !== asset.size) return false;
      const path = filePath(version, target);
      const file = await open(path, 'r').catch(() => null);
      if (!file) return false;
      const etag = `"${asset.sha256}"`;
      const range = requestedRange(request, asset.size, etag);
      const cache = immutable ? 'public, max-age=31536000, immutable' : 'no-store';
      if (range === false) {
        await file.close();
        response.writeHead(416, { 'Content-Range': `bytes */${asset.size}`, 'Cache-Control': 'no-store' });
        response.end();
        return true;
      }
      const type = target === 'android' ? 'application/vnd.android.package-archive' : 'application/octet-stream';
      const size = range ? range.end - range.start + 1 : asset.size;
      response.writeHead(range ? 206 : 200, {
        'Accept-Ranges': 'bytes', 'Content-Type': type, 'Content-Length': size,
        'Content-Disposition': `attachment; filename="${contract.assetFilename(target, version)}"`, 'Cache-Control': cache, ETag: etag,
        ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${asset.size}` } : {}),
      });
      if (request.method === 'HEAD') {
        await file.close();
        response.end();
      } else await pipeline(file.createReadStream(range ?? {}), response).catch(() => {});
      return true;
    },
    close() { shutdown.abort(); },
  };
}
