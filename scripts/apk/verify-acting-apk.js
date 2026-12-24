const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const forge = require('node-forge');

function base64Encode(bytes) {
  return forge.util.encode64(bytes);
}

function sha256(bytes) {
  const md = forge.md.sha256.create();
  md.update(bytes, 'raw');
  return md.digest().getBytes();
}

function parseSectionText(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const attrs = {};
  let currentKey = null;
  for (const line of lines) {
    if (line === '') break;
    if (line[0] === ' ' && currentKey) {
      attrs[currentKey] += line.slice(1);
      continue;
    }
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    attrs[key] = value;
    currentKey = key;
  }
  return attrs;
}

function buildSectionText(attrs) {
  const lines = [];
  for (const [k, v] of Object.entries(attrs)) {
    lines.push(`${k}: ${v}`);
  }
  return lines.join('\r\n') + '\r\n';
}

function splitRawSections(buffer) {
  const text = buffer.toString('utf8');
  const sections = [];
  let start = 0;
  const regex = /(?:\r\n){2}|\n{2}|(?:\r){2}/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const end = match.index + match[0].length;
    const sectionText = text.slice(start, end);
    if (sectionText.trim().length > 0) {
      sections.push({ text: sectionText, buf: buffer.slice(start, end) });
    }
    start = end;
  }
  if (start < text.length) {
    const sectionText = text.slice(start);
    if (sectionText.trim().length > 0) {
      sections.push({ text: sectionText, buf: buffer.slice(start) });
    }
  }
  return sections;
}

(async () => {
  const apkPath = path.join(path.resolve(__dirname, '..', '..'), 'downloads', 'acting-android.apk');
  if (!fs.existsSync(apkPath)) {
    console.error('APK not found:', apkPath);
    process.exit(1);
  }
  const data = fs.readFileSync(apkPath);
  const zip = await JSZip.loadAsync(data);
  const requiredEntries = [
    'AndroidManifest.xml',
    'resources.arsc',
    'classes.dex',
    'assets/login.html',
    'assets/dashboard.html',
    'assets/panel.html',
    'assets/offline.html',
    'META-INF/MANIFEST.MF',
    'META-INF/ACTINGST.SF',
    'META-INF/ACTINGST.RSA',
  ];

  console.log('APK filesize:', data.length);
  let missing = false;
  for (const name of requiredEntries) {
    if (!zip.file(name)) {
      console.error('Missing required entry:', name);
      missing = true;
    }
  }
  if (missing) process.exit(1);

  const manifestRaw = await zip.file('META-INF/MANIFEST.MF').async('nodebuffer');
  const sfRaw = await zip.file('META-INF/ACTINGST.SF').async('nodebuffer');
  const rsaBytes = await zip.file('META-INF/ACTINGST.RSA').async('nodebuffer');
  const manifestSections = splitRawSections(manifestRaw);
  const sfSections = splitRawSections(sfRaw);

  const mainSfAttrs = parseSectionText(sfSections[0].text);
  const mainSfDigest = mainSfAttrs['SHA-256-Digest-Manifest'];
  const manifestDigest = base64Encode(sha256(manifestRaw));
  console.log('SF main digest matches manifest:', manifestDigest === mainSfDigest);
  if (manifestDigest !== mainSfDigest) {
    console.error('Manifest digest mismatch');
    process.exit(1);
  }

  const manifestMap = new Map();
  for (const section of manifestSections.slice(1)) {
    const attrs = parseSectionText(section.text);
    if (attrs.Name) manifestMap.set(attrs.Name, attrs);
  }

  let ok = true;
  for (let i = 1; i < manifestSections.length; i++) {
    const section = manifestSections[i];
    const attrs = parseSectionText(section.text);
    const name = attrs.Name;
    if (!name) continue;
    const file = zip.file(name);
    if (!file) {
      console.error('Manifest references missing file:', name);
      ok = false;
      continue;
    }
    const bytes = await file.async('nodebuffer');
    const digest = base64Encode(sha256(bytes.toString('binary')));
    if (digest !== attrs['SHA-256-Digest']) {
      console.error('Digest mismatch for', name, digest, 'expected', attrs['SHA-256-Digest']);
      ok = false;
    }
  }
  if (!ok) process.exit(1);

  const sfSectionMap = new Map();
  for (let i = 1; i < sfSections.length; i++) {
    const section = sfSections[i];
    const attrs = parseSectionText(section.text);
    if (attrs.Name) sfSectionMap.set(attrs.Name, section);
  }

  for (let i = 1; i < manifestSections.length; i++) {
    const manifestSection = manifestSections[i];
    const attrs = parseSectionText(manifestSection.text);
    const name = attrs.Name;
    if (!name) continue;
    const sfSection = sfSectionMap.get(name);
    if (!sfSection) {
      console.error('SF missing entry for', name);
      ok = false;
      continue;
    }
    const sectionDigest = base64Encode(sha256(manifestSection.buf.toString('binary')));
    const sfAttrs = parseSectionText(sfSection.text);
    if (sfAttrs['SHA-256-Digest'] !== sectionDigest) {
      console.error('SF digest mismatch for', name, sectionDigest, 'expected', sfAttrs['SHA-256-Digest']);
      ok = false;
    }
  }
  if (!ok) process.exit(1);

  // Verify signature file parse with forge
  try {
    const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(rsaBytes).getBytes()));
    if (!p7.findCertificate) {
      console.log('Parsed PKCS7 signature successfully');
    }
    console.log('PKCS7 signer count:', p7.rawCapture.signerInfos ? p7.rawCapture.signerInfos.length : 'unknown');
  } catch (err) {
    console.error('Failed to parse RSA signature', err.message);
    process.exit(1);
  }

  console.log('APK verification successful: manifest and signature structure appear valid.');
})();
