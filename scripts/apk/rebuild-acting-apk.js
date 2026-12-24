const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const forge = require('node-forge');

function normalizeName(name) {
  return name.replace(/\\/g, '/');
}

function toBase64Digest(bytes) {
  const md = forge.md.sha256.create();
  md.update(bytes, 'raw');
  return forge.util.encode64(md.digest().getBytes());
}

function crlf(text) {
  return text.replace(/\r?\n/g, '\r\n');
}

function buildManifest(entries) {
  const lines = [
    'Manifest-Version: 1.0',
    'Created-By: 1.0 (node-forge)',
    '',
  ];

  for (const entry of entries) {
    lines.push(`Name: ${entry.name}`);
    lines.push(`SHA-256-Digest: ${entry.digest}`);
    lines.push('');
  }

  return crlf(lines.join('\n')) + '\r\n';
}

function buildSignatureFile(manifest, entries) {
  const manifestMain = [
    'Signature-Version: 1.0',
    'Created-By: 1.0 (node-forge)',
    `SHA-256-Digest-Manifest: ${toBase64Digest(manifest)}`,
    '',
  ];
  const lines = manifestMain.slice();

  for (const entry of entries) {
    lines.push(`Name: ${entry.name}`);
    lines.push(`SHA-256-Digest: ${entry.manifestSectionDigest}`);
    lines.push('');
  }
  return crlf(lines.join('\n')) + '\r\n';
}

function buildManifestSection(entry) {
  const lines = [
    `Name: ${entry.name}`,
    `SHA-256-Digest: ${entry.digest}`,
    '',
  ];
  return crlf(lines.join('\n')) + '\r\n';
}

function buildHashForManifestSection(entry) {
  return toBase64Digest(buildManifestSection(entry));
}

function createDetachedSignature(sfBytes, p12, password) {
  const bags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
  const keyBag = bags[forge.pki.oids.pkcs8ShroudedKeyBag] && bags[forge.pki.oids.pkcs8ShroudedKeyBag][0];
  if (!keyBag) throw new Error('Private key not found in keystore');

  const key = keyBag.key;
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const cert = certBags[0] && certBags[0].cert;
  if (!cert) throw new Error('Certificate not found in keystore');

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(sfBytes, 'raw');
  p7.detached = true;
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      {
        type: forge.pki.oids.contentType,
        value: forge.pki.oids.data,
      },
      {
        type: forge.pki.oids.messageDigest,
        value: forge.md.sha256.create().update(sfBytes, 'raw').digest().getBytes(),
      },
      {
        type: forge.pki.oids.signingTime,
        value: new Date(),
      },
    ],
  });
  p7.sign();
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return Buffer.from(der, 'binary');
}

async function rebuildApk() {
  const root = path.resolve(__dirname, '..', '..');
  const downloads = path.join(root, 'downloads');
  const apkPath = path.join(downloads, 'acting-android.apk');
  const keystorePath = path.join(downloads, 'acting-release.jks');
  const assetDir = path.join(root, 'public', 'acting');
  const outputPath = path.join(downloads, 'acting-android-rebuilt.apk');

  if (!fs.existsSync(apkPath)) throw new Error(`APK not found: ${apkPath}`);
  if (!fs.existsSync(keystorePath)) throw new Error(`Keystore not found: ${keystorePath}`);

  const originalApk = fs.readFileSync(apkPath);
  const originalZip = await JSZip.loadAsync(originalApk);

  const zip = new JSZip();
  const assetNames = ['login.html', 'dashboard.html', 'panel.html', 'offline.html'];
  const entries = [];

  const fileNames = Object.keys(originalZip.files).filter(name => !name.startsWith('META-INF/'));
  fileNames.sort((a, b) => a.localeCompare(b));

  for (const name of fileNames) {
    const entry = originalZip.files[name];
    if (entry.dir) continue;
    const normalized = normalizeName(name);
    let content;
    if (normalized.startsWith('assets/') && assetNames.includes(path.basename(normalized))) {
      const sourcePath = path.join(assetDir, path.basename(normalized));
      if (!fs.existsSync(sourcePath)) throw new Error(`Source asset missing: ${sourcePath}`);
      content = fs.readFileSync(sourcePath);
      console.log('Replacing asset', normalized);
    } else {
      content = await entry.async('nodebuffer');
    }
    const compression = normalized === 'AndroidManifest.xml' || normalized === 'resources.arsc' ? 'STORE' : 'DEFLATE';
    zip.file(normalized, content, { compression, binary: true });
    const digest = toBase64Digest(content.toString('binary'));
    entries.push({ name: normalized, digest });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  entries.forEach(entry => { entry.manifestSectionDigest = buildHashForManifestSection(entry); });

  const manifest = buildManifest(entries);
  const sf = buildSignatureFile(manifest, entries);
  const p12Bytes = fs.readFileSync(keystorePath);
  const p12Asn1 = forge.asn1.fromDer(p12Bytes.toString('binary'));
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, 'ActingStudio2026');
  const signature = createDetachedSignature(Buffer.from(sf, 'utf8'), p12, 'ActingStudio2026');

  zip.file('META-INF/MANIFEST.MF', Buffer.from(manifest, 'utf8'), { compression: 'STORE', binary: true });
  zip.file('META-INF/ACTINGST.SF', Buffer.from(sf, 'utf8'), { compression: 'STORE', binary: true });
  zip.file('META-INF/ACTINGST.RSA', signature, { compression: 'STORE', binary: true });

  const output = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  fs.writeFileSync(outputPath, output);

  console.log('Rebuilt APK:', outputPath);
  const backupPath = path.join(downloads, `acting-android.apk.bak.${Date.now()}`);
  fs.copyFileSync(apkPath, backupPath);
  fs.renameSync(outputPath, apkPath);
  console.log('Original APK backed up to:', backupPath);
  console.log('New APK written to:', apkPath);
}

rebuildApk().catch(err => {
  console.error('Rebuild failed:', err);
  process.exit(1);
});
