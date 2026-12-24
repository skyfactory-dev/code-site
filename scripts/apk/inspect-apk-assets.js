const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const root = path.resolve(__dirname, '..', '..');
const apkPath = path.join(root, 'downloads', 'acting-android.apk');
const sourceDir = path.join(root, 'public','acting');
const assetFiles = ['login.html','dashboard.html','panel.html','offline.html'];
(async () => {
  const data = fs.readFileSync(apkPath);
  const zip = await JSZip.loadAsync(data);
  for (const name of assetFiles) {
    const assetPath = `assets/${name}`;
    const file = zip.file(assetPath);
    if (!file) {
      console.log(`${assetPath} missing in APK`);
      continue;
    }
    const apkContent = await file.async('string');
    const srcPath = path.join(sourceDir, name);
    const srcContent = fs.existsSync(srcPath) ? fs.readFileSync(srcPath, 'utf8') : null;
    const same = srcContent !== null && apkContent === srcContent;
    console.log(`${name}: source ${srcContent === null ? 'missing' : 'present'}, apk ${same ? 'identical' : 'different'}`);
    if (!same && srcContent !== null) {
      console.log('--- first diff ---');
      const linesA = apkContent.split(/\r?\n/);
      const linesB = srcContent.split(/\r?\n/);
      for (let i = 0; i < Math.min(linesA.length, linesB.length); i++) {
        if (linesA[i] !== linesB[i]) {
          console.log(i+1, 'apk:', linesA[i]);
          console.log(i+1, 'src:', linesB[i]);
          break;
        }
      }
    }
  }
})();
