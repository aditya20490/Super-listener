const fs = require('fs');
const path = require('path');

if (process.env.SKIP_ADS) {
  console.log('Start.io Ads: skipped (SKIP_ADS is set)');
  process.exit(0);
}

const dst = 'android/app/src/main';

function walk(dir, out) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

try {
  // 1) Add Start.io SDK to app/build.gradle
  const gradlePath = 'android/app/build.gradle';
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  if (gradle.indexOf('com.startapp:inapp-sdk') < 0) {
    const re = /^dependencies\s*\{/m;
    if (!re.test(gradle)) throw new Error('Could not find dependencies block in app/build.gradle');
    gradle = gradle.replace(re, () => "dependencies {\n    implementation 'com.startapp:inapp-sdk:5.+'");
    fs.writeFileSync(gradlePath, gradle);
  }

  // 2) Copy StartIoModule.kt into com.mymusic.player
  const K = dst + '/java/com/mymusic/player';
  fs.mkdirSync(K, { recursive: true });
  fs.copyFileSync('../native-ads/StartIoModule.kt', K + '/StartIoModule.kt');

  // 3) Register StartIoPackage in MainApplication
  const mainApp = walk(dst + '/java', []).find((p) => /MainApplication\.(kt|java)$/.test(p));
  if (!mainApp) throw new Error('MainApplication not found');
  let ma = fs.readFileSync(mainApp, 'utf8');
  if (ma.indexOf('StartIoPackage') < 0) {
    const anchor = 'PackageList(this).packages.apply {';
    if (ma.indexOf(anchor) < 0) throw new Error('Could not find PackageList in MainApplication');
    ma = ma.replace(anchor, () => anchor + '\n              add(com.mymusic.player.StartIoPackage())');
    fs.writeFileSync(mainApp, ma);
  }

  console.log('Start.io Ads: linked into the app successfully');
} catch (e) {
  console.error('Start.io Ads ERROR: ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
}
