#!/usr/bin/env node
/**
 * Zero-dependency Chrome Web Store ZIP packager for AutoDark.
 *
 * Produces dist-cws/autodark-<version>-cws.zip tailored for Chrome Web Store review:
 *  - Sets CWS listing name ("AutoDark: Probe-First Dark Mode") & short_name ("AutoDark")
 *  - Strips declarativeNetRequestWithHostAccess, declarative_net_request, and rules/
 *    to avoid Single Purpose Policy friction (kept intact in GitHub/CRX releases)
 *  - Normalizes the local file match pattern (two slashes to three slashes) per Chrome MV3 match spec
 *  - Deletes update_url and key if present
 *  - Excludes _metadata/, .git/, .github/, scripts/, tests/, docs, and unused icon-off-128.png
 *  - Validates manifest fields, icon dimensions, referenced files, and ZIP integrity
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'dist-cws');

const CWS_NAME = 'AutoDark: Probe-First Dark Mode';
const CWS_SHORT_NAME = 'AutoDark';
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const INCLUDED_DIRS = ['icons', 'src'];
const EXCLUDED_REL_PATHS = new Set([
  'icons/icon-off-128.png',
]);
const FORBIDDEN_SEGMENTS = new Set([
  '_metadata',
  '.git',
  '.github',
  'node_modules',
  'rules',
  'scripts',
  'tests',
  'store-assets',
  'dist-cws',
  'dist-release',
]);

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal deterministic ZIP writer (DEFLATE, UTF-8 names, POSIX permissions). */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp: 2026-01-01 00:00:00
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : data;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix + version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function readPngDimensions(buf, label) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG file: ${label}`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`Missing IHDR chunk in PNG: ${label}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

function collectFiles(absDir, relPrefix, fileMap) {
  const items = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    const absPath = path.join(absDir, item.name);
    const relPath = path.posix.join(relPrefix, item.name);
    if (FORBIDDEN_SEGMENTS.has(item.name)) {
      throw new Error(`Forbidden entry encountered while staging: ${relPath}`);
    }
    if (item.isDirectory()) {
      collectFiles(absPath, relPath, fileMap);
      continue;
    }
    if (EXCLUDED_REL_PATHS.has(relPath)) continue;
    if (item.name.endsWith('.pem') || item.name === '.env' || item.name.startsWith('.env.') || item.name === '.DS_Store' || item.name === 'Thumbs.db') {
      throw new Error(`Forbidden file encountered while staging: ${relPath}`);
    }
    fileMap.set(relPath, fs.readFileSync(absPath));
  }
}

function transformManifest(sourceManifest) {
  const m = structuredClone(sourceManifest);
  m.name = CWS_NAME;
  m.short_name = CWS_SHORT_NAME;

  if (Array.isArray(m.permissions)) {
    m.permissions = m.permissions.filter((p) => p !== 'declarativeNetRequestWithHostAccess');
  }
  delete m.declarative_net_request;
  delete m.update_url;
  delete m.key;

  if (Array.isArray(m.content_scripts)) {
    for (const cs of m.content_scripts) {
      if (Array.isArray(cs.matches)) {
        cs.matches = cs.matches.map((pat) => (pat === 'file://*/*' ? 'file:///*' : pat));
      }
    }
  }

  return m;
}

function assert(cond, message) {
  if (!cond) throw new Error(`CWS validation failed: ${message}`);
}

function validatePackage(manifest, fileMap) {
  assert(manifest.manifest_version === 3, 'manifest_version must be 3');
  assert(typeof manifest.name === 'string' && manifest.name.length > 0 && manifest.name.length <= 75, `name length ${manifest.name?.length} must be 1..75`);
  assert(!manifest.short_name || manifest.short_name.length <= 12, `short_name length ${manifest.short_name?.length} must be <= 12`);
  assert(typeof manifest.description === 'string' && manifest.description.length > 0 && manifest.description.length <= 132, `description length ${manifest.description?.length} must be 1..132`);
  assert(/^\d+(?:\.\d+){0,3}$/.test(manifest.version || ''), `invalid version: ${manifest.version}`);
  assert(!('update_url' in manifest), 'update_url must not be present in CWS package');
  assert(!('key' in manifest), 'key must not be present in CWS package');
  assert(!('declarative_net_request' in manifest), 'declarative_net_request must be stripped for CWS package');
  assert(!(manifest.permissions || []).includes('declarativeNetRequestWithHostAccess'), 'declarativeNetRequestWithHostAccess must be stripped for CWS package');

  // Verify icons exist and match exact square dimensions
  for (const sizeStr of ['16', '32', '48', '128']) {
    const iconPath = manifest.icons?.[sizeStr];
    assert(iconPath && fileMap.has(iconPath), `missing manifest.icons["${sizeStr}"]: ${iconPath}`);
    const dims = readPngDimensions(fileMap.get(iconPath), iconPath);
    const expected = Number(sizeStr);
    assert(dims.width === expected && dims.height === expected, `${iconPath} is ${dims.width}x${dims.height}, expected ${expected}x${expected}`);
  }

  // Verify action default icons
  if (manifest.action?.default_icon) {
    for (const [sizeStr, iconPath] of Object.entries(manifest.action.default_icon)) {
      assert(fileMap.has(iconPath), `missing action.default_icon["${sizeStr}"]: ${iconPath}`);
      const dims = readPngDimensions(fileMap.get(iconPath), iconPath);
      const expected = Number(sizeStr);
      assert(dims.width === expected && dims.height === expected, `${iconPath} is ${dims.width}x${dims.height}, expected ${expected}x${expected}`);
    }
  }

  // Verify entrypoints exist
  for (const ref of [
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    manifest.options_page,
  ].filter(Boolean)) {
    assert(fileMap.has(ref), `missing referenced file: ${ref}`);
  }

  for (const cs of manifest.content_scripts || []) {
    for (const pat of cs.matches || []) {
      assert(pat !== 'file://*/*', 'invalid file match pattern file://*/* (must be file:///*)');
    }
    for (const f of [...(cs.js || []), ...(cs.css || [])]) {
      assert(fileMap.has(f), `missing content_script file: ${f}`);
    }
  }

  // Verify no forbidden paths leaked into the archive
  for (const relPath of fileMap.keys()) {
    const parts = relPath.split('/');
    for (const part of parts) {
      assert(!FORBIDDEN_SEGMENTS.has(part), `forbidden path segment in ZIP: ${relPath}`);
    }
  }
}

function main() {
  const sourceManifestPath = path.join(ROOT_DIR, 'manifest.json');
  const sourceManifest = JSON.parse(fs.readFileSync(sourceManifestPath, 'utf8'));
  const cwsManifest = transformManifest(sourceManifest);

  const fileMap = new Map();
  fileMap.set('manifest.json', Buffer.from(`${JSON.stringify(cwsManifest, null, 2)}\n`, 'utf8'));

  for (const dir of INCLUDED_DIRS) {
    collectFiles(path.join(ROOT_DIR, dir), dir, fileMap);
  }

  validatePackage(cwsManifest, fileMap);

  const entries = Array.from(fileMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, data]) => ({ name, data }));

  const zipBuf = buildZip(entries);
  const zipName = `autodark-${cwsManifest.version}-cws.zip`;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const zipPath = path.join(OUT_DIR, zipName);
  fs.writeFileSync(zipPath, zipBuf);

  console.log(`Built ${path.relative(ROOT_DIR, zipPath)} (${zipBuf.length.toLocaleString()} bytes, ${entries.length} files)`);
  console.log(`  name:        ${cwsManifest.name} (${cwsManifest.name.length}/75 chars)`);
  console.log(`  short_name:  ${cwsManifest.short_name} (${cwsManifest.short_name.length}/12 chars)`);
  console.log(`  version:     ${cwsManifest.version}`);
  console.log(`  description: ${cwsManifest.description.length}/132 chars`);
  console.log(`  permissions: ${JSON.stringify(cwsManifest.permissions)}`);
  console.log(`  host_perms:  ${JSON.stringify(cwsManifest.host_permissions)}`);
  console.log(`  cs matches:  ${JSON.stringify(cwsManifest.content_scripts[0].matches)}`);
  console.log('Files:');
  for (const e of entries) {
    console.log(`  - ${e.name} (${e.data.length} B)`);
  }
}

main();
