#!/usr/bin/env node
/**
 * Fetches live UK landlord news using:
 *  1. Oxylabs Google News Scraper API (https://github.com/oxylabs/google-news-scraper)
 *     when OXYLABS_USERNAME and OXYLABS_PASSWORD are set, and/or
 *  2. Google News UK RSS + UK specialist landlord RSS feeds (zero-key fallback).
 *
 * Extracts article thumbnails / Open Graph images with local UK property photo fallbacks,
 * filters for UK landlord relevance, deduplicates, and writes:
 *   artifacts/letvest-property/public/data/uk-landlord-news.json
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OUTPUT_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "letvest-property",
  "public",
  "data",
  "uk-landlord-news.json",
);

const MAX_ARTICLES = 12;
const REQUEST_TIMEOUT_MS = 8000;
const OG_TIMEOUT_MS = 4000;

const SEARCH_QUERIES = [
  '"UK landlord" OR "Renters Rights Act" OR "Renters Rights Bill" England',
  '"buy to let" UK landlord mortgage OR rent OR yield',
  '"HMO licensing" OR "Section 21" OR "EPC" UK landlords',
  'NRLA OR "private rented sector" UK landlord regulation',
];

const DIRECT_UK_LANDLORD_FEEDS = [
  {
    name: "Property Industry Eye",
    url: "https://propertyindustryeye.com/feed/",
  },
  {
    name: "LandlordZONE",
    url: "https://www.landlordzone.co.uk/feed",
  },
  {
    name: "Property118",
    url: "https://www.property118.com/feed/",
  },
  {
    name: "Landlord Today",
    url: "https://www.landlordtoday.co.uk/rss",
  },
  {
    name: "Letting Agent Today",
    url: "https://www.lettingagenttoday.co.uk/rss",
  },
];

const FALLBACK_IMAGES_BY_CATEGORY = {
  Legislation: [
    "images/landlord-guides-hero.png",
    "images/english-brick-homes.jpg",
    "images/home-in-safe-hands.jpg",
  ],
  "Compliance & Safety": [
    "images/about-home.jpg",
    "images/semi-detached-lettings.jpg",
    "images/english-family-home.jpg",
  ],
  "HMO & Licensing": [
    "images/rent-to-rent-terrace.png",
    "images/modern-apartment.jpg",
    "images/uk-home-rent.jpg",
  ],
  "Market & Finance": [
    "images/uk-home-lettings.jpg",
    "images/semi-detached-rent.jpg",
    "images/sussex-coast.jpg",
    "images/south-downs-cottage.jpg",
  ],
};

const POSITIVE_KEYWORDS = [
  "landlord",
  "landlords",
  "renters' rights",
  "renters rights",
  "section 21",
  "buy-to-let",
  "buy to let",
  "btl",
  "hmo",
  "tenancy",
  "tenants",
  "private rented",
  "prs",
  "lettings",
  "letting agent",
  "nrla",
  "epc",
  "gas safety",
  "eicr",
  "selective licensing",
  "deposit protection",
  "rental yield",
  "rent reform",
  "eviction",
  "awaab",
  "guaranteed rent",
  "rent to rent",
  "property management",
  "stamp duty",
  "housing minister",
  "mhclg",
];

const NON_UK_EXCLUSIONS = [
  "california",
  "new york",
  "texas",
  "florida",
  "ontario",
  "toronto",
  "vancouver",
  "australia",
  "sydney",
  "melbourne",
  "queensland",
  "dubai",
  "singapore",
  "india",
  "nigeria",
  "south africa",
];

function decodeHtmlEntities(input = "") {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#8217;|&#x2019;/gi, "’")
    .replace(/&#8216;|&#x2018;/gi, "‘")
    .replace(/&#8220;|&#x201c;/gi, "“")
    .replace(/&#8221;|&#x201d;/gi, "”")
    .replace(/&#8211;|&#x2013;/gi, "–")
    .replace(/&#8212;|&#x2014;/gi, "—")
    .replace(/&#8230;/g, "…")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripHtml(html = "") {
  const decodedOnce = decodeHtmlEntities(html);
  const withoutTags = decodedOnce.replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withoutTags);
}

function classifyCategory(text) {
  const lower = text.toLowerCase();
  if (
    /hmo|licensing|licence|selective|additional licensing|council|planning|article 4/.test(
      lower,
    )
  ) {
    return "HMO & Licensing";
  }
  if (
    /epc|gas safety|cp12|eicr|electrical|damp|mould|awaab|fire safety|energy efficiency|compliance|deposit/.test(
      lower,
    )
  ) {
    return "Compliance & Safety";
  }
  if (
    /renters.? rights|section 21|eviction|court|bill|act|parliament|legislation|tenancy reform|abolish|possession|gov\.uk|minister/.test(
      lower,
    )
  ) {
    return "Legislation";
  }
  return "Market & Finance";
}

function isRelevantUkLandlordStory(title, summary, source) {
  const combined = `${title} ${summary} ${source}`.toLowerCase();
  if (NON_UK_EXCLUSIONS.some((word) => combined.includes(word))) {
    return false;
  }
  return POSITIVE_KEYWORDS.some((kw) => combined.includes(kw));
}

function normalizeTitleKey(title) {
  return title
    .toLowerCase()
    .replace(/\s+-\s+[^-]+$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 72);
}

function isUsableRemoteImage(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes("news.google.com") ||
    lower.includes("googleusercontent.com/s2/favicons") ||
    lower.includes("gstatic.com") ||
    lower.includes("google.com/images") ||
    lower.includes("favicon") ||
    lower.includes("1x1") ||
    lower.endsWith(".ico")
  ) {
    return false;
  }
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept:
          "application/rss+xml, application/xml, text/xml, text/html, application/json;q=0.9, */*;q=0.8",
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = block.match(re);
  return match ? match[1] : "";
}

function extractImageFromRssItem(itemXml) {
  const mediaContent = itemXml.match(
    /<media:content[^>]+url=["']([^"']+)["']/i,
  );
  if (mediaContent && isUsableRemoteImage(mediaContent[1])) {
    return decodeHtmlEntities(mediaContent[1]);
  }
  const mediaThumb = itemXml.match(
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
  );
  if (mediaThumb && isUsableRemoteImage(mediaThumb[1])) {
    return decodeHtmlEntities(mediaThumb[1]);
  }
  const enclosure = itemXml.match(
    /<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image\//i,
  );
  if (enclosure && isUsableRemoteImage(enclosure[1])) {
    return decodeHtmlEntities(enclosure[1]);
  }
  const imgTag = itemXml.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgTag && isUsableRemoteImage(imgTag[1])) {
    return decodeHtmlEntities(imgTag[1]);
  }
  return null;
}

function parseRssXml(xml, fallbackSource) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  for (const itemXml of itemMatches) {
    const rawTitle = decodeHtmlEntities(extractTag(itemXml, "title"));
    const link = decodeHtmlEntities(extractTag(itemXml, "link"));
    const rawDesc = extractTag(itemXml, "description");
    const pubDateRaw = decodeHtmlEntities(extractTag(itemXml, "pubDate"));
    const sourceTag = decodeHtmlEntities(extractTag(itemXml, "source"));

    if (!rawTitle || !link) continue;

    // Google News titles often end with " - Publisher Name"
    let title = rawTitle;
    let source = sourceTag || fallbackSource || "UK Property News";
    const dashIdx = rawTitle.lastIndexOf(" - ");
    if (dashIdx > 20 && (!sourceTag || rawTitle.endsWith(` - ${sourceTag}`))) {
      source = sourceTag || rawTitle.slice(dashIdx + 3).trim();
      title = rawTitle.slice(0, dashIdx).trim();
    }

    let summary = stripHtml(rawDesc);
    // Strip leading publisher name or duplicate title from RSS descriptions
    if (
      source &&
      summary.toLowerCase().startsWith(source.toLowerCase())
    ) {
      summary = summary.slice(source.length).replace(/^[\s:–—-]+/, "").trim();
    }
    if (summary.toLowerCase().startsWith(title.toLowerCase().slice(0, 32))) {
      summary = summary.slice(title.length).replace(/^[\s:–—-]+/, "").trim();
    }
    if (
      summary.length < 25 ||
      summary.toLowerCase() === source.toLowerCase()
    ) {
      summary = "";
    }
    if (summary.length > 210) {
      summary = `${summary.slice(0, 207).replace(/\s+\S*$/, "")}…`;
    }

    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const image = extractImageFromRssItem(itemXml);

    items.push({
      title,
      summary:
        summary ||
        `Latest UK landlord update reported by ${source}. Open the full article for complete details.`,
      source,
      url: link,
      publishedAt,
      image,
    });
  }

  return items;
}

/**
 * Oxylabs Google News Scraper API integration
 * Compatible with https://github.com/oxylabs/google-news-scraper
 */
async function fetchViaOxylabs() {
  const username = process.env.OXYLABS_USERNAME;
  const password = process.env.OXYLABS_PASSWORD;
  if (!username || !password) return [];

  const auth = Buffer.from(`${username}:${password}`).toString("base64");
  const collected = [];

  for (const query of SEARCH_QUERIES) {
    try {
      const res = await fetchWithTimeout(
        "https://realtime.oxylabs.io/v1/queries",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            source: "google_search",
            domain: "co.uk",
            geo_location: "United Kingdom",
            query,
            parse: true,
            context: [{ key: "tbm", value: "nws" }],
          }),
        },
        15000,
      );

      if (!res.ok) {
        console.warn(`Oxylabs query failed (${res.status}) for: ${query}`);
        continue;
      }

      const json = await res.json();
      const organic =
        json?.results?.[0]?.content?.results?.organic ||
        json?.results?.[0]?.content?.results?.news ||
        [];

      for (const item of organic) {
        const title = decodeHtmlEntities(item.title || "");
        const url = item.url || item.link || "";
        if (!title || !url) continue;

        const source =
          decodeHtmlEntities(item.source || item.publisher || "") ||
          new URL(url).hostname.replace(/^www\./, "");
        const summary =
          decodeHtmlEntities(item.desc || item.snippet || "") ||
          `Latest UK landlord story from ${source}.`;
        const image = isUsableRemoteImage(item.thumbnail || item.image)
          ? item.thumbnail || item.image
          : null;

        collected.push({
          title,
          summary,
          source,
          url,
          publishedAt: item.date
            ? new Date(item.date).toISOString()
            : new Date().toISOString(),
          image,
        });
      }
    } catch (err) {
      console.warn(`Oxylabs fetch error for "${query}":`, err.message);
    }
  }

  return collected;
}

async function fetchViaGoogleNewsRss() {
  const collected = [];

  await Promise.all(
    SEARCH_QUERIES.map(async (query) => {
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
        query,
      )}&hl=en-GB&gl=GB&ceid=GB:en`;
      try {
        const res = await fetchWithTimeout(url);
        if (!res.ok) return;
        const xml = await res.text();
        collected.push(...parseRssXml(xml, "Google News UK"));
      } catch (err) {
        console.warn(`Google News RSS error for "${query}":`, err.message);
      }
    }),
  );

  return collected;
}

async function fetchDirectUkLandlordFeeds() {
  const collected = [];

  await Promise.all(
    DIRECT_UK_LANDLORD_FEEDS.map(async (feed) => {
      try {
        const res = await fetchWithTimeout(feed.url);
        if (!res.ok) return;
        const xml = await res.text();
        collected.push(...parseRssXml(xml, feed.name));
      } catch (err) {
        console.warn(`Feed fetch error for ${feed.name}:`, err.message);
      }
    }),
  );

  return collected;
}

function tryDecodeGoogleNewsUrl(gnewsUrl) {
  try {
    const u = new URL(gnewsUrl);
    if (!u.hostname.includes("news.google.com")) return gnewsUrl;
    const match = u.pathname.match(/\/articles\/([^/?]+)/);
    if (!match) return gnewsUrl;
    const decoded = Buffer.from(match[1], "base64").toString("latin1");
    const urlMatch = decoded.match(/https?:\/\/[^\s"'<>\\\x00-\x1f]+/);
    if (urlMatch && urlMatch[0] && !urlMatch[0].includes("google.com")) {
      return urlMatch[0];
    }
  } catch {
    // Ignore decode failure
  }
  return gnewsUrl;
}

async function tryFetchOgImage(articleUrl) {
  const targetUrl = tryDecodeGoogleNewsUrl(articleUrl);
  if (targetUrl.includes("news.google.com/rss/articles")) {
    return null;
  }
  try {
    const res = await fetchWithTimeout(targetUrl, {}, OG_TIMEOUT_MS);
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 45000);
    const patterns = [
      /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
      /<img[^>]+class=["'][^"']*wp-post-image[^"']*["'][^>]+src=["']([^"']+)["']/i,
    ];
    for (const pattern of patterns) {
      const m = html.match(pattern);
      if (m && m[1]) {
        const candidate = decodeHtmlEntities(m[1]);
        if (isUsableRemoteImage(candidate)) {
          return candidate;
        }
      }
    }
  } catch {
    // Ignore timeout / publisher block
  }
  return null;
}

async function main() {
  let provider = "Google News UK + Specialist UK Landlord Feeds";
  const allCandidates = [];

  const oxylabsArticles = await fetchViaOxylabs();
  if (oxylabsArticles.length > 0) {
    provider = "Oxylabs Google News Scraper + UK Landlord Feeds";
    allCandidates.push(...oxylabsArticles);
  }

  const [googleRssArticles, directFeedArticles] = await Promise.all([
    fetchViaGoogleNewsRss(),
    fetchDirectUkLandlordFeeds(),
  ]);

  // Prefer direct UK landlord specialist feeds first (they have clean URLs & rich images),
  // followed by Google News UK search results for broad breaking coverage.
  allCandidates.push(...directFeedArticles, ...googleRssArticles);

  // Filter for UK landlord relevance and deduplicate
  const seenKeys = new Set();
  const filtered = [];

  for (const item of allCandidates) {
    if (!isRelevantUkLandlordStory(item.title, item.summary, item.source)) {
      continue;
    }
    const key = normalizeTitleKey(item.title);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    filtered.push({
      ...item,
      category: classifyCategory(`${item.title} ${item.summary}`),
    });
  }

  // Sort newest first
  filtered.sort(
    (a, b) =>
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
  );

  // Inspect a wider pool so we can prioritize stories with real publisher images
  const candidatePool = filtered.slice(0, MAX_ARTICLES * 3);

  // Resolve missing OG images in parallel
  const categoryCursor = {};
  const enrichedPool = await Promise.all(
    candidatePool.map(async (article) => {
      let image = article.image;
      if (!isUsableRemoteImage(image)) {
        image = await tryFetchOgImage(article.url);
      }

      const fallbacks =
        FALLBACK_IMAGES_BY_CATEGORY[article.category] ||
        FALLBACK_IMAGES_BY_CATEGORY["Market & Finance"];
      const cursor = categoryCursor[article.category] || 0;
      categoryCursor[article.category] = cursor + 1;
      const fallbackImage = fallbacks[cursor % fallbacks.length];

      const hasRemoteImage = isUsableRemoteImage(image);
      const resolvedUrl = tryDecodeGoogleNewsUrl(article.url);

      return {
        id: `uk-news-${crypto
          .createHash("sha256")
          .update(resolvedUrl)
          .digest("hex")
          .slice(0, 10)}`,
        title: article.title,
        summary: article.summary,
        source: article.source,
        category: article.category,
        publishedAt: article.publishedAt,
        url: resolvedUrl,
        image: hasRemoteImage ? image : fallbackImage,
        fallbackImage,
        _hasStoryImage: hasRemoteImage,
      };
    }),
  );

  // Prioritize stories that include a real image from the story itself (newest first within each group)
  enrichedPool.sort((a, b) => {
    if (a._hasStoryImage !== b._hasStoryImage) {
      return a._hasStoryImage ? -1 : 1;
    }
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  const enriched = enrichedPool
    .slice(0, MAX_ARTICLES)
    .map(({ _hasStoryImage, ...rest }) => rest);

  if (enriched.length === 0) {
    console.error("No UK landlord news articles fetched; keeping existing file.");
    process.exitCode = 1;
    return;
  }

  const payload = {
    updatedAt: new Date().toISOString(),
    provider,
    scraperReference: "https://github.com/oxylabs/google-news-scraper",
    articleCount: enriched.length,
    articles: enriched,
  };

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");

  console.log(
    `Updated ${OUTPUT_PATH} with ${enriched.length} UK landlord news articles (${provider}).`,
  );
  const withRemoteImages = enriched.filter((a) =>
    a.image.startsWith("https://"),
  ).length;
  console.log(
    `Images: ${withRemoteImages} live publisher images, ${
      enriched.length - withRemoteImages
    } curated UK property fallbacks.`,
  );
}

main().catch((err) => {
  console.error("Failed to fetch UK landlord news:", err);
  process.exitCode = 1;
});
