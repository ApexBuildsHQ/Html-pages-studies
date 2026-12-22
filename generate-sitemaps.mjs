#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE_ORIGIN = 'https://calculator-king.pages.dev';
export const DEFAULT_LOCALE = 'en';

/**
 * Starter active locales included in XML Sitemaps & IndexNow URL batches.
 * Keeping a curated list here controls crawl budget and sitemap output
 * without changing any of the 50 supported languages in the UI.
 *
 * To enable another language later, simply add its code from src/i18n/languages.ts
 * (e.g. 'pt', 'it', 'ja', 'ko', 'tr', 'ru', 'hi', 'zh', 'nl', 'pl', ...).
 */
export const SITEMAP_ACTIVE_LOCALES = [
  'en',
  'ar',
  'es',
  'fr',
  'de',
  'ru',
  'ro',
  'bn',
  'zh',
  'ka'
];

const PUBLIC_STATIC_ROUTES = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/blog', changefreq: 'weekly', priority: '0.8' },
  { path: '/privacy', changefreq: 'monthly', priority: '0.4' },
  { path: '/terms', changefreq: 'monthly', priority: '0.4' },
  { path: '/contact', changefreq: 'monthly', priority: '0.5' },
];

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, '\u0026amp;')
    .replace(/</g, '\u0026lt;')
    .replace(/>/g, '\u0026gt;')
    .replace(/"/g, '\u0026quot;')
    .replace(/'/g, '\u0026apos;');
}

export function getCalculatorSlug(calcId) {
  return String(calcId).trim().toLowerCase().replace(/_/g, '-');
}

export function normalizeRoutePath(routePath) {
  const cleaned = String(routePath || '/')
    .trim()
    .replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLeading.replace(/\/+$/, '');
}

export function buildLocalizedUrl(origin, locale, routePath, defaultLocale = DEFAULT_LOCALE) {
  const base = String(origin).trim().replace(/\/+$/, '');
  const normalizedPath = normalizeRoutePath(routePath);

  let fullPath;
  if (locale === defaultLocale) {
    fullPath = normalizedPath;
  } else {
    fullPath = normalizedPath === '/' ? `/${locale}` : `/${locale}${normalizedPath}`;
  }

  const finalUrl = `${base}${fullPath}`;
  const pathPart = finalUrl.replace(/^https?:\/\//, '');
  if (pathPart.includes('//')) {
    throw new Error(`Invalid URL with double slashes generated: ${finalUrl}`);
  }
  return new URL(finalUrl).toString();
}

export function extractSupportedLanguagesFromSource(sourceText) {
  const codes = [];
  const regex = /\{\s*code:\s*'([^']+)'/g;
  let match;
  while ((match = regex.exec(sourceText)) !== null) {
    if (!codes.includes(match[1])) {
      codes.push(match[1]);
    }
  }
  return codes;
}

export function extractCalculatorIdsFromSource(sourceText) {
  const ids = [];
  const regex = /\bid:\s*'([a-z0-9_]+)'/g;
  let match;
  while ((match = regex.exec(sourceText)) !== null) {
    if (!ids.includes(match[1])) {
      ids.push(match[1]);
    }
  }
  return ids;
}

export function extractPillarArticleSlugsFromSource(sourceText) {
  const slugs = [];
  const arraySectionMatch = sourceText.match(/export const PILLAR_ARTICLES[\s\S]*$/);
  const targetText = arraySectionMatch ? arraySectionMatch[0] : sourceText;
  const regex = /\bslug:\s*'([a-z0-9-]+)'/g;
  let match;
  while ((match = regex.exec(targetText)) !== null) {
    if (!slugs.includes(match[1])) {
      slugs.push(match[1]);
    }
  }
  return slugs;
}

export function discoverProjectRoutes(rootDir) {
  const languagesFile = path.join(rootDir, 'src/i18n/languages.ts');
  const calculatorsFile = path.join(rootDir, 'src/data/calculatorsList.ts');
  const articlesFile = path.join(rootDir, 'src/data/blogArticles.ts');

  const supportedLocales = extractSupportedLanguagesFromSource(
    fs.readFileSync(languagesFile, 'utf8')
  );
  const calculatorIds = extractCalculatorIdsFromSource(
    fs.readFileSync(calculatorsFile, 'utf8')
  );
  const articleSlugs = extractPillarArticleSlugsFromSource(
    fs.readFileSync(articlesFile, 'utf8')
  );

  if (supportedLocales.length === 0) {
    throw new Error('Failed to discover supported languages from src/i18n/languages.ts');
  }
  if (calculatorIds.length === 0) {
    throw new Error('Failed to discover calculators from src/data/calculatorsList.ts');
  }
  if (articleSlugs.length === 0) {
    throw new Error('Failed to discover blog pillar articles from src/data/blogArticles.ts');
  }

  const calculatorRoutes = calculatorIds.map((id) => ({
    path: `/calculator/${getCalculatorSlug(id)}`,
    changefreq: 'weekly',
    priority: '0.9',
  }));

  const articleRoutes = articleSlugs.map((slug) => ({
    path: `/blog/${slug}`,
    changefreq: 'monthly',
    priority: '0.7',
  }));

  const seenPaths = new Set();
  const routes = [];
  for (const entry of [
    PUBLIC_STATIC_ROUTES[0],
    ...calculatorRoutes,
    PUBLIC_STATIC_ROUTES[1],
    ...articleRoutes,
    ...PUBLIC_STATIC_ROUTES.slice(2),
  ]) {
    const normalized = normalizeRoutePath(entry.path);
    if (!seenPaths.has(normalized)) {
      seenPaths.add(normalized);
      routes.push({ ...entry, path: normalized });
    }
  }

  return { supportedLocales, routes };
}

export function resolveActiveLocales(activeLocales, supportedLocales, rootDir) {
  const supportedSet = new Set(supportedLocales);
  const unique = [];

  for (const code of activeLocales) {
    if (!supportedSet.has(code)) {
      throw new Error(`Locale "${code}" in active locales is not registered in src/i18n/languages.ts`);
    }
    const uiPath = path.join(rootDir, 'src/locales', code, 'ui.json');
    const blogPath = path.join(rootDir, 'src/locales', code, 'blog.json');
    if (!fs.existsSync(uiPath) || !fs.existsSync(blogPath)) {
      throw new Error(`Locale "${code}" is missing translation files in src/locales/${code}/`);
    }
    if (!unique.includes(code)) {
      unique.push(code);
    }
  }

  if (unique.length === 0) {
    throw new Error('Active locales list must contain at least one language code.');
  }

  return unique;
}

export function buildLanguageSitemapXml({
  origin,
  locale,
  activeLocales,
  defaultLocale = DEFAULT_LOCALE,
  routes,
  lastmod,
}) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];

  const xDefaultLocale = activeLocales.includes(defaultLocale)
    ? defaultLocale
    : activeLocales[0];

  for (const route of routes) {
    const loc = buildLocalizedUrl(origin, locale, route.path, defaultLocale);
    const xDefaultUrl = buildLocalizedUrl(origin, xDefaultLocale, route.path, defaultLocale);

    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(loc)}</loc>`);
    lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    lines.push(`    <changefreq>${escapeXml(route.changefreq)}</changefreq>`);
    lines.push(`    <priority>${escapeXml(route.priority)}</priority>`);

    for (const altLocale of activeLocales) {
      const altHref = buildLocalizedUrl(origin, altLocale, route.path, defaultLocale);
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(altLocale)}" href="${escapeXml(altHref)}" />`
      );
    }

    lines.push(
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(xDefaultUrl)}" />`
    );
    lines.push('  </url>');
  }

  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}

export function buildSitemapIndexXml({ origin, activeLocales, lastmod }) {
  const base = String(origin).trim().replace(/\/+$/, '');
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];

  for (const locale of activeLocales) {
    const sitemapUrl = `${base}/sitemap-${locale}.xml`;
    lines.push('  <sitemap>');
    lines.push(`    <loc>${escapeXml(sitemapUrl)}</loc>`);
    lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    lines.push('  </sitemap>');
  }

  lines.push('</sitemapindex>');
  return `${lines.join('\n')}\n`;
}

export function buildRobotsTxt(origin) {
  const base = String(origin).trim().replace(/\/+$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${base}/sitemap_index.xml`,
    '',
  ].join('\n');
}

export function generateSitemaps({
  rootDir = process.cwd(),
  outDir = path.resolve(rootDir, 'dist'),
  origin = SITE_ORIGIN,
  activeLocales = SITEMAP_ACTIVE_LOCALES,
  defaultLocale = DEFAULT_LOCALE,
  lastmod = new Date().toISOString().slice(0, 10),
} = {}) {
  const { supportedLocales, routes } = discoverProjectRoutes(rootDir);
  const resolvedLocales = resolveActiveLocales(activeLocales, supportedLocales, rootDir);

  fs.mkdirSync(outDir, { recursive: true });

  const existingFiles = fs.readdirSync(outDir);
  const expectedSitemapNames = new Set(resolvedLocales.map((l) => `sitemap-${l}.xml`));
  for (const fileName of existingFiles) {
    if (
      fileName.startsWith('sitemap-') &&
      fileName.endsWith('.xml') &&
      !expectedSitemapNames.has(fileName)
    ) {
      fs.unlinkSync(path.join(outDir, fileName));
    }
  }

  const allUrls = [];
  const generatedFiles = [];

  for (const locale of resolvedLocales) {
    const xml = buildLanguageSitemapXml({
      origin,
      locale,
      activeLocales: resolvedLocales,
      defaultLocale,
      routes,
      lastmod,
    });
    const fileName = `sitemap-${locale}.xml`;
    fs.writeFileSync(path.join(outDir, fileName), xml, 'utf8');
    generatedFiles.push(fileName);

    for (const route of routes) {
      allUrls.push(buildLocalizedUrl(origin, locale, route.path, defaultLocale));
    }
  }

  const indexXml = buildSitemapIndexXml({
    origin,
    activeLocales: resolvedLocales,
    lastmod,
  });
  fs.writeFileSync(path.join(outDir, 'sitemap_index.xml'), indexXml, 'utf8');
  generatedFiles.push('sitemap_index.xml');

  const uniqueUrls = Array.from(new Set(allUrls));
  fs.writeFileSync(path.join(outDir, 'urls.txt'), `${uniqueUrls.join('\n')}\n`, 'utf8');
  generatedFiles.push('urls.txt');

  const robotsTxt = buildRobotsTxt(origin);
  fs.writeFileSync(path.join(outDir, 'robots.txt'), robotsTxt, 'utf8');
  generatedFiles.push('robots.txt');

  return {
    outDir,
    origin,
    lastmod,
    activeLocales: resolvedLocales,
    totalSupportedLocales: supportedLocales.length,
    routesCount: routes.length,
    urls: uniqueUrls,
    generatedFiles,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (const token of argv) {
    if (token.startsWith('--out-dir=')) {
      args.outDir = path.resolve(process.cwd(), token.slice('--out-dir='.length));
    } else if (token.startsWith('--origin=')) {
      args.origin = token.slice('--origin='.length);
    } else if (token.startsWith('--locales=')) {
      args.activeLocales = token
        .slice('--locales='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return args;
}

const isMainModule =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMainModule) {
  const cli = parseCliArgs(process.argv.slice(2));
  const summary = generateSitemaps(cli);
  console.log(
    `[sitemaps] Generated ${summary.generatedFiles.length} files in ${path.relative(process.cwd(), summary.outDir) || '.'}/`
  );
  console.log(
    `[sitemaps] Active locales (${summary.activeLocales.length}/${summary.totalSupportedLocales}): ${summary.activeLocales.join(', ')}`
  );
  console.log(
    `[sitemaps] Routes per locale: ${summary.routesCount} | Total URLs written to urls.txt: ${summary.urls.length}`
  );
  console.log(`[sitemaps] Files: ${summary.generatedFiles.join(', ')}`);
    }
