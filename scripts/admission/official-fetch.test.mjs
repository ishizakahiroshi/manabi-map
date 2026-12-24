// scripts/admission/official-fetch.test.mjs
// official-fetch.mjs の純関数部分の unit test。実 HTTP は叩かない。

import { after, before, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWithRetry, parseArgs, urlKey, sha256Buf } from './official-fetch.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('直接起動: 空白と日本語を含むパスに置いても main が動く（引数なしなら使い方を出して終了コード 2）', () => {
  const root = mkdtempSync(join(tmpdir(), 'official fetch 起動-'));
  try {
    const files = ['scripts/admission/official-fetch.mjs', 'web/scripts/lib/site.mjs', 'web/data/site.json'];
    for (const rel of files) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      copyFileSync(join(REPO_ROOT, rel), join(root, rel));
    }
    const result = spawnSync(process.execPath, [join(root, 'scripts/admission/official-fetch.mjs')], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(result.status, 2, `stderr=${result.stderr}`);
    assert.match(result.stderr, /Usage: official-fetch\.mjs/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// 手元だけで動く HTTP サーバー（外の通信はしない）。
// /stall はヘッダーと本文の一部を送ったあと止まる。/ok は普通に全部返す。
let server;
let baseUrl;
let stallRequests = 0;
let busyRequests = 0;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/stall') {
      stallRequests++;
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': '1000000' });
      res.write(Buffer.alloc(1024));
      return; // 残りの本文を送らずに止まる
    }
    if (req.url === '/busy' || (req.url === '/busy-once' && busyRequests++ === 0)) {
      res.writeHead(429, { 'Retry-After': req.url === '/busy' ? '86400' : '7' });
      res.end();
      return;
    }
    if (req.url === '/missing') {
      res.writeHead(404);
      res.end('none');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('abc');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

test('fetchWithRetry: 本文の受信が止まったら時間切れにしてリトライし、最後は失敗で返す', { timeout: 10000 }, async () => {
  const result = await fetchWithRetry(`${baseUrl}/stall`, { timeoutMs: 200, backoffBaseMs: 10 });
  assert.equal(result.ok, false);
  assert.equal(result.attempt, 3);
  assert.equal(stallRequests, 3);
});

test('fetchWithRetry: 429（混みすぎ）は待ってやり直し、Retry-After の秒数を上限つきで守る', { timeout: 10000 }, async () => {
  busyRequests = 0;
  const waits = [];
  const result = await fetchWithRetry(`${baseUrl}/busy-once`, { timeoutMs: 2000, sleep: async (ms) => waits.push(ms) });
  assert.equal(result.ok, true);
  assert.equal(result.attempt, 2);
  assert.deepEqual(waits, [7000]);

  const capped = [];
  const refused = await fetchWithRetry(`${baseUrl}/busy`, { timeoutMs: 2000, sleep: async (ms) => capped.push(ms) });
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 429);
  assert.equal(refused.attempt, 3);
  assert.equal(refused.error, 'http_429');
  assert.deepEqual(capped, [60000, 60000]);
});

test('fetchWithRetry: 4xx はやり直さず、失敗の理由を error に入れる', { timeout: 10000 }, async () => {
  const result = await fetchWithRetry(`${baseUrl}/missing`, { timeoutMs: 2000, sleep: async () => {} });
  assert.equal(result.ok, false);
  assert.equal(result.attempt, 1);
  assert.equal(result.error, 'http_404');
});

test('fetchWithRetry: 普通の応答は本文まで読んで返す', { timeout: 10000 }, async () => {
  const result = await fetchWithRetry(`${baseUrl}/ok`, { timeoutMs: 2000, backoffBaseMs: 10 });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.body.toString(), 'abc');
  assert.equal(result.sha256, sha256Buf(Buffer.from('abc')));
});

test('parseArgs: single URL with --out', () => {
  const args = parseArgs(['https://example.com/a.pdf', '--out', './raw/a.pdf']);
  assert.deepEqual(args.urls, ['https://example.com/a.pdf']);
  assert.equal(args.out, './raw/a.pdf');
  assert.equal(args.cacheDir, null);
  assert.equal(args.sleepMs, 500);
});

test('parseArgs: batch mode with --list and --cache-dir', () => {
  const args = parseArgs(['--list', 'urls.txt', '--cache-dir', './verify-cache', '--sleep-ms', '800']);
  assert.equal(args.list, 'urls.txt');
  assert.equal(args.cacheDir, './verify-cache');
  assert.equal(args.sleepMs, 800);
  assert.deepEqual(args.urls, []);
});

test('parseArgs: multiple positional URLs', () => {
  const args = parseArgs(['https://a.example/x', 'https://b.example/y', '--sleep-ms', '200']);
  assert.deepEqual(args.urls, ['https://a.example/x', 'https://b.example/y']);
  assert.equal(args.sleepMs, 200);
});

test('urlKey: deterministic sha1-based cache key', () => {
  const k1 = urlKey('https://example.com/a');
  const k2 = urlKey('https://example.com/a');
  const k3 = urlKey('https://example.com/b');
  assert.equal(k1, k2, 'same URL produces same key');
  assert.notEqual(k1, k3, 'different URL produces different key');
  assert.match(k1, /^[0-9a-f]{40}$/, 'sha1 hex string');
});

test('sha256Buf: known vector', () => {
  const empty = sha256Buf(Buffer.from(''));
  assert.equal(empty, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const abc = sha256Buf(Buffer.from('abc'));
  assert.equal(abc, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
