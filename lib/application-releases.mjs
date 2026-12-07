import { readFileSync, statSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import contract from './release-contract.cjs';

export const latestReleasePage = `${contract.source}/releases/latest`;
const manifestUrl = `${latestReleasePage}/download/release.json`;
const maxManifestBytes = 64 * 1024;

async function releaseFrom(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxManifestBytes) {
    await response.body?.cancel();
    throw new Error('无法读取 GitHub 发布清单。');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxManifestBytes) throw new Error('发布清单过长。');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return contract.validateUnifiedRelease(JSON.parse(Buffer.concat(chunks, size).toString('utf8')));
}

async function saveRelease(filename, release) {
  const pendingFile = `${filename}-${randomUUID()}.pending`;
  try {
    await writeFile(pendingFile, `${JSON.stringify(release, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(pendingFile, filename);
  } catch (error) {
    await unlink(pendingFile).catch(() => {});
    throw error;
  }
}

function previousRelease(filename) {
  try {
    if (statSync(filename).size <= maxManifestBytes) {
      return contract.validateUnifiedRelease(JSON.parse(readFileSync(filename, 'utf8')));
    }
  } catch { /* An invalid cache is never advertised. */ }
  return null;
}

function validateUpgrade(candidate, previous, assets) {
  if (!previous) return;
  const order = contract.compareVersions(candidate.version, previous.version);
  if (order < 0 || (order === 0 && JSON.stringify(assets) !== JSON.stringify(previous.assets))) {
    throw new Error('GitHub 发布降级或替换了同一版本的安装包。');
  }
}

export function createApplicationReleases({
  filename, enabled = false, fetchRelease = fetch, legacy, changed, synced = () => {}, pollMs = 5 * 60_000,
}) {
  const closed = new AbortController();
  let release = previousRelease(filename);
  let expires = 0;
  let pending;
  let timer;

  async function update() {
    try {
      const response = await fetchRelease(manifestUrl, {
        signal: AbortSignal.any([closed.signal, AbortSignal.timeout(5000)]),
      });
      const candidate = await releaseFrom(response);
      if (closed.signal.aborted) return;
      validateUpgrade(candidate, release, candidate.assets);
      validateUpgrade(candidate, legacy(), contract.desktopRelease(candidate).assets);
      if (JSON.stringify(candidate) !== JSON.stringify(release)) {
        await saveRelease(filename, candidate);
        if (closed.signal.aborted) return;
        release = candidate;
        changed();
      }
      synced(release);
      expires = Date.now() + pollMs;
    } catch {
      // Keep the last verified release on network, validation and write failures.
      expires = Date.now() + Math.min(pollMs, 30_000);
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!enabled || closed.signal.aborted) return;
    timer = setTimeout(() => {
      timer = undefined;
      void refresh();
    }, Math.max(1, expires - Date.now())).unref();
  }

  async function refresh() {
    if (enabled && !closed.signal.aborted) {
      if (Date.now() >= expires) {
        pending ??= update().finally(() => { pending = undefined; schedule(); });
        await pending;
      } else if (!timer && !pending) schedule();
    }
    return release;
  }

  if (enabled) void refresh();
  return {
    current: () => release,
    refresh,
    close() { closed.abort(); clearTimeout(timer); },
  };
}
