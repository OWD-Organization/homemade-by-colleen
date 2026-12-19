#!/usr/bin/env node
/*
 * Rebuild the sitemaps and each page's schema dateModified from one source.
 *
 * Source: scripts/sitemap-pages.json
 * Writes: page-sitemap.xml, post-sitemap.xml, sitemap_index.xml
 * Also sets every "dateModified" in that page's JSON-LD to the same date.
 *
 * Run from the repository root:
 *   node scripts/build-sitemaps.js
 *
 * After a meaningful change to a page's visible main content, set that
 * page's lastmod in the source file, then run this script. A shared header,
 * footer, or schema-only edit does not need a new date.
 */

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const sourcePath = path.join(root, "scripts", "sitemap-pages.json");
const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const pages = source.pages;

if (!Array.isArray(pages) || pages.length === 0) {
  throw new Error("scripts/sitemap-pages.json has no pages");
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const seen = new Set();

for (const page of pages) {
  if (!page.file || !page.loc || !page.lastmod || !page.priority || !page.sitemap) {
    throw new Error("Incomplete page entry: " + JSON.stringify(page));
  }
  if (!dateRe.test(page.lastmod)) {
    throw new Error(page.file + " lastmod must be YYYY-MM-DD");
  }
  if (page.sitemap !== "page" && page.sitemap !== "post") {
    throw new Error(page.file + " sitemap must be page or post");
  }
  if (!Number.isInteger(page.schemaDates) || page.schemaDates < 1) {
    throw new Error(page.file + " schemaDates must be a positive integer");
  }
  if (seen.has(page.loc) || seen.has(page.file)) {
    throw new Error("Duplicate sitemap entry: " + page.file);
  }
  seen.add(page.loc);
  seen.add(page.file);

  const filePath = path.join(root, page.file);
  const before = fs.readFileSync(filePath, "utf8");
  const canonical = before.match(/<link rel="canonical" href="([^"]+)">/);
  if (!canonical || canonical[1] !== page.loc) {
    throw new Error(page.file + " canonical does not match " + page.loc);
  }
  const publishedBefore = before.match(/"datePublished"\s*:\s*"[^"]*"/g) || [];
  const dateModifiedRe = /"dateModified"\s*:\s*"\d{4}-\d{2}-\d{2}"/g;
  const found = before.match(dateModifiedRe) || [];
  if (found.length !== page.schemaDates) {
    throw new Error(
      page.file + " has " + found.length + " dateModified fields, expected " + page.schemaDates
    );
  }
  const after = before.replace(dateModifiedRe, '"dateModified":"' + page.lastmod + '"');
  const publishedAfter = after.match(/"datePublished"\s*:\s*"[^"]*"/g) || [];
  if (publishedBefore.join("\n") !== publishedAfter.join("\n")) {
    throw new Error(page.file + " datePublished changed");
  }
  const written = after.match(dateModifiedRe) || [];
  if (written.length !== page.schemaDates || written.some((item) => item !== '"dateModified":"' + page.lastmod + '"')) {
    throw new Error(page.file + " dateModified was not synced");
  }
  if (after !== before) fs.writeFileSync(filePath, after);
}

function xmlEscape(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function urlset(group) {
  const urls = pages.filter((page) => page.sitemap === group);
  const body = urls.map((page) => {
    return [
      "\t<url>",
      "\t\t<loc>" + xmlEscape(page.loc) + "</loc>",
      "\t\t<lastmod>" + page.lastmod + "</lastmod>",
      "\t\t<priority>" + page.priority + "</priority>",
      "\t</url>",
    ].join("\n");
  }).join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Generated from scripts/sitemap-pages.json. Regenerate with: node scripts/build-sitemaps.js -->",
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    "</urlset>",
    "",
  ].join("\n");
}

function maxDate(group) {
  return pages
    .filter((page) => page.sitemap === group)
    .map((page) => page.lastmod)
    .sort()
    .pop();
}

const index = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<!-- Generated from scripts/sitemap-pages.json. Regenerate with: node scripts/build-sitemaps.js -->",
  '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  "\t<sitemap>",
  "\t\t<loc>https://www.homemadebycolleen.com/page-sitemap.xml</loc>",
  "\t\t<lastmod>" + maxDate("page") + "</lastmod>",
  "\t</sitemap>",
  "\t<sitemap>",
  "\t\t<loc>https://www.homemadebycolleen.com/post-sitemap.xml</loc>",
  "\t\t<lastmod>" + maxDate("post") + "</lastmod>",
  "\t</sitemap>",
  "</sitemapindex>",
  "",
].join("\n");

fs.writeFileSync(path.join(root, "page-sitemap.xml"), urlset("page"));
fs.writeFileSync(path.join(root, "post-sitemap.xml"), urlset("post"));
fs.writeFileSync(path.join(root, "sitemap_index.xml"), index);

const pageCount = pages.filter((page) => page.sitemap === "page").length;
const postCount = pages.filter((page) => page.sitemap === "post").length;
console.log(
  "Wrote " + pageCount + " page URLs (index " + maxDate("page") + ") and " +
  postCount + " post URLs (index " + maxDate("post") + ")."
);
