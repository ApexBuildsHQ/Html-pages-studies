#!/usr/bin/env node
/**
 * IndexNow Batch Submission Script for Calculator King
 *
 * Verification Setup (Required once before live submissions):
 * 1. Create a 32-char hexadecimal (or 8-128 alphanumeric/hyphen) IndexNow key.
 * 2. Place a plain-text file named `<KEY>.txt` inside `public/` containing ONLY `<KEY>`.
 *    During `npm run build`, Vite copies it to `dist/<KEY>.txt` so it is publicly served at:
 *    https://calculator-king.pages.dev/<KEY>.txt
 * 3. Provide the key via environment variable `INDEXNOW_KEY` (or `--key=<KEY>` for local runs).
 *    Never hardcode the secret key inside source files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const DEFAULT_SITE_HOST = 'calculator-king.pages.dev';
export const DEFAULT_SITE_ORIGIN = `https://${DEFAULT_SITE_HOST}`;
export const DEFAULT_BATCH_SIZE = 200;
export const MAX_INDEXNOW_BATCH_SIZE = 10000;

export function parseBatchSize(rawValue, fallback = DEFAULT_BATCH_SIZE) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(rawValue), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(`Invalid batch size "${rawValue}". Expected a positive integer.`);
  }
  return Math.min(parsed, MAX_INDEXNOW_BATCH_SIZE);
}

export function extractUrlsFromSitemapXml(xmlText) {
  const urls = [];
  const regex = /<url>\s*<loc>([^<]+)<\/loc>/g;
  let match;
  while ((match = regex.exec(xmlText)) !== null) {
    const decoded = match[1]
      .trim()
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"')
      .replace(/'/g, "'");
    if (decoded) {
      urls.push(decoded);
    }
  }
  return urls;
}

export function filterValidHostUrls(urls, expectedHost = DEFAULT_SITE_HOST) {
  const cleanHost = String(expectedHost).trim().toLowerCase();
  const valid = [];
  for (const rawUrl of urls) {
    try {
      const parsed = new URL(String(rawUrl).trim());
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.hostname.toLowerCase() === cleanHost
      ) {
        valid.push(parsed.toString());
      }
    } catch {
      // Ignore malformed URL entries
    }
  }
  return Array.from(new Set(valid));
}

export function loadTargetUrls({
  rootDir = process.cwd(),
  urlsFile = path.resolve(rootDir, 'dist/urls.txt'),
  sitemapsDir = path.resolve(rootDir, 'dist'),
  host = DEFAULT_SITE_HOST,
} = {}) {
  const collected = [];

  if (fs.existsSync(urlsFile)) {
    const raw = fs.readFileSync(urlsFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        collected.push(trimmed);
      }
    }
  } else if (fs.existsSync(sitemapsDir)) {
    const files = fs
      .readdirSync(sitemapsDir)
      .filter((name) => name.startsWith('sitemap-') && name.endsWith('.xml'))
      .sort();
    for (const fileName of files) {
      const xmlText = fs.readFileSync(path.join(sitemapsDir, fileName), 'utf8');
      collected.push(...extractUrlsFromSitemapXml(xmlText));
    }
  } else {
    throw new Error(
      `No URLs source found. Run "node scripts/generate-sitemaps.mjs" first (missing ${urlsFile}).`
    );
  }

  return filterValidHostUrls(collected, host);
}

export function loadIndexNowState(stateFile, host = DEFAULT_SITE_HOST) {
  if (!fs.existsSync(stateFile)) {
    return {
      host,
      submittedUrls: [],
      lastRunAt: null,
      lastBatchCount: 0,
      totalSubmitted: 0,
    };
  }

  const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const submittedUrls = Array.isArray(parsed?.submittedUrls)
    ? Array.from(new Set(parsed.submittedUrls.filter((u) => typeof u === 'string' && u.trim())))
    : [];

  return {
    host: typeof parsed?.host === 'string' && parsed.host ? parsed.host : host,
    submittedUrls,
    lastRunAt: typeof parsed?.lastRunAt === 'string' ? parsed.lastRunAt : null,
    lastBatchCount: Number.isFinite(parsed?.lastBatchCount) ? parsed.lastBatchCount : 0,
    totalSubmitted: submittedUrls.length,
  };
}

export function saveIndexNowState(stateFile, state) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export function selectNextBatch(targetUrls, submittedUrls, batchSize = DEFAULT_BATCH_SIZE) {
  const submittedSet = new Set(submittedUrls);
  const pendingUrls = targetUrls.filter((url) => !submittedSet.has(url));
  const batch = pendingUrls.slice(0, batchSize);
  const remainingCount = Math.max(0, pendingUrls.length - batch.length);
  return {
    batch,
    pendingCount: pendingUrls.length,
    remainingCount,
  };
}

export function buildIndexNowPayload({
  host = DEFAULT_SITE_HOST,
  origin = DEFAULT_SITE_ORIGIN,
  key,
  urlList,
}) {
  const trimmedKey = String(key || '').trim();
  if (!trimmedKey) {
    throw new Error(
      'Missing INDEXNOW_KEY. Set the INDEXNOW_KEY environment variable and deploy public/<KEY>.txt.'
    );
  }
  const cleanOrigin = String(origin).trim().replace(/\/+$/, '');
  return {
    host,
    key: trimmedKey,
    keyLocation: `${cleanOrigin}/${trimmedKey}.txt`,
    urlList,
  };
}

export function describeIndexNowHttpStatus(status) {
  switch (status) {
    case 200:
      return 'OK - URLs submitted successfully.';
    case 202:
      return 'Accepted - URLs queued for IndexNow key validation and indexing.';
    case 400:
      return '400 Bad Request - Invalid JSON payload or malformed URL format.';
    case 403:
      return '403 Forbidden - IndexNow key does not match public/<KEY>.txt at keyLocation.';
    case 422:
      return '422 Unprocessable Entity - URLs do not belong to the declared host or fail schema validation.';
    case 429:
      return '429 Too Many Requests - Rate limited by IndexNow; state preserved for retry on next schedule.';
    default:
      return `HTTP ${status} - Unexpected response from IndexNow.`;
  }
}

export async function submitIndexNowBatch({
  rootDir = process.cwd(),
  urlsFile = path.resolve(rootDir, 'dist/urls.txt'),
  stateFile = path.resolve(rootDir, '.indexnow-state.json'),
  batchSize = DEFAULT_BATCH_SIZE,
  key = process.env.INDEXNOW_KEY,
  host = DEFAULT_SITE_HOST,
  origin = DEFAULT_SITE_ORIGIN,
  endpoint = INDEXNOW_ENDPOINT,
  dryRun = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const allUrls = loadTargetUrls({
    rootDir,
    urlsFile,
    sitemapsDir: path.dirname(urlsFile),
    host,
  });
  const state = loadIndexNowState(stateFile, host);
  const { batch, pendingCount, remainingCount } = selectNextBatch(
    allUrls,
    state.submittedUrls,
    batchSize
  );

  if (batch.length === 0) {
    return {
      status: 'complete',
      httpStatus: null,
      totalTargetUrls: allUrls.length,
      submittedInRun: 0,
      remainingCount: 0,
      totalSubmitted: state.submittedUrls.length,
    };
  }

  const effectiveKey = dryRun && !key ? 'DRY_RUN_KEY_PREVIEW' : key;
  const payload = buildIndexNowPayload({
    host,
    origin,
    key: effectiveKey,
    urlList: batch,
  });

  if (dryRun) {
    return {
      status: 'dry-run',
      httpStatus: null,
      payload,
      totalTargetUrls: allUrls.length,
      pendingBeforeRun: pendingCount,
      submittedInRun: batch.length,
      remainingCount,
      totalSubmitted: state.submittedUrls.length,
    };
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch API is not available in this Node.js runtime.');
  }

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(payload),
  });

  const httpStatus = response.status;
  const responseText = await response.text().catch(() => '');

  if (httpStatus !== 200 && httpStatus !== 202) {
    const diagnostic = describeIndexNowHttpStatus(httpStatus);
    throw new Error(
      `IndexNow submission failed (${diagnostic})${responseText ? ` Response: ${responseText.slice(0, 300)}` : ''}`
    );
  }

  const nextSubmitted = Array.from(new Set([...state.submittedUrls, ...batch]));
  const nextState = {
    host,
    submittedUrls: nextSubmitted,
    lastRunAt: new Date().toISOString(),
    lastBatchCount: batch.length,
    totalSubmitted: nextSubmitted.length,
  };
  saveIndexNowState(stateFile, nextState);

  return {
    status: 'submitted',
    httpStatus,
    message: describeIndexNowHttpStatus(httpStatus),
    totalTargetUrls: allUrls.length,
    submittedInRun: batch.length,
    remainingCount,
    totalSubmitted: nextSubmitted.length,
  };
}

function parseCliArgs(argv) {
  const options = {};
  for (const token of argv) {
    if (token === '--dry-run') {
      options.dryRun = true;
    } else if (token.startsWith('--batch-size=')) {
      options.batchSize = parseBatchSize(token.slice('--batch-size='.length));
    } else if (token.startsWith('--urls-file=')) {
      options.urlsFile = path.resolve(process.cwd(), token.slice('--urls-file='.length));
    } else if (token.startsWith('--state-file=')) {
      options.stateFile = path.resolve(process.cwd(), token.slice('--state-file='.length));
    } else if (token.startsWith('--key=')) {
      options.key = token.slice('--key='.length);
    }
  }
  return options;
}

const isMainModule =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMainModule) {
  (async () => {
    const cli = parseCliArgs(process.argv.slice(2));
    const batchSize =
      cli.batchSize ?? parseBatchSize(process.env.INDEXNOW_BATCH_SIZE, DEFAULT_BATCH_SIZE);
    const urlsFile =
      cli.urlsFile ??
      (process.env.INDEXNOW_URLS_FILE
        ? path.resolve(process.cwd(), process.env.INDEXNOW_URLS_FILE)
        : undefined);
    const stateFile =
      cli.stateFile ??
      (process.env.INDEXNOW_STATE_FILE
        ? path.resolve(process.cwd(), process.env.INDEXNOW_STATE_FILE)
        : undefined);

    const result = await submitIndexNowBatch({
      batchSize,
      urlsFile,
      stateFile,
      key: cli.key ?? process.env.INDEXNOW_KEY,
      dryRun: Boolean(cli.dryRun),
    });

    if (result.status === 'complete') {
      console.log(
        `[indexnow] Complete: All ${result.totalTargetUrls} URLs have already been submitted (0 remaining).`
      );
      return;
    }

    if (result.status === 'dry-run') {
      console.log(
        `[indexnow] Dry run: would submit ${result.submittedInRun} URLs (${result.remainingCount} remaining out of ${result.totalTargetUrls} total).`
      );
      return;
    }

    console.log(
      `[indexnow] HTTP ${result.httpStatus}: ${result.message} Submitted ${result.submittedInRun} URLs | Remaining: ${result.remainingCount} | Total tracked: ${result.totalSubmitted}/${result.totalTargetUrls}`
    );
  })().catch((err) => {
    console.error(`[indexnow] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
