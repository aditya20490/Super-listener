// Runs during the build (called from link-persist.js, inside musicapp/, after Task Automator has been copied in).
// Music Finder downloads no longer open a full-screen animation. The real website keeps working in a see-through,
// touch-through screen (BrowserRunActivity) on top of the player, and the app's own screens show the progress
// inside the song row / the Download card (RunTracker keeps the status, TaskAutomator.status() hands it over).
// Only the Music Finder download uses it (project "music-finder-run"); the Task Automator screens you open yourself
// stay exactly as they were. The engine (BrowserActivity) is not rewritten: only the same few hook lines as before are added.
//
// This step must succeed: if it could not be linked, the plain browser page would show during downloads. So it stops the build.
const fs = require('fs');

function die(msg) {
  console.error('ERROR:', msg);
  process.exit(1);
}

const dst = 'android/app/src/main/java/com/taskautomator';
const file = dst + '/BrowserActivity.java';
if (!fs.existsSync(file)) die('BrowserActivity was not found, the download screen could not be linked.');

// 1) the new native files (and no old overlay)
if (fs.existsSync(dst + '/RunOverlay.java')) fs.unlinkSync(dst + '/RunOverlay.java');
fs.copyFileSync('../native-finder/RunTracker.java', dst + '/RunTracker.java');
fs.copyFileSync('../native-finder/BrowserRunActivity.java', dst + '/BrowserRunActivity.java');

// 2) the see-through theme
fs.mkdirSync('android/app/src/main/res/values', { recursive: true });
fs.writeFileSync(
  'android/app/src/main/res/values/ta_run_theme.xml',
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<resources>',
    '    <style name="Theme.TaskAutomator.Run" parent="Theme.TaskAutomator">',
    '        <item name="android:windowIsTranslucent">true</item>',
    '        <item name="android:windowBackground">@android:color/transparent</item>',
    '        <item name="android:windowNoTitle">true</item>',
    '        <item name="android:windowAnimationStyle">@null</item>',
    '        <item name="android:backgroundDimEnabled">false</item>',
    '        <item name="android:statusBarColor">@android:color/transparent</item>',
    '        <item name="android:navigationBarColor">@android:color/transparent</item>',
    '    </style>',
    '</resources>',
    '',
  ].join('\n')
);

// 3) the screen in the manifest
const mfPath = 'android/app/src/main/AndroidManifest.xml';
let mf = fs.readFileSync(mfPath, 'utf8');
if (mf.indexOf('com.taskautomator.BrowserRunActivity') < 0) {
  if (mf.indexOf('</application>') < 0) die('AndroidManifest.xml has no </application>');
  const entry =
    '\n        <activity android:name="com.taskautomator.BrowserRunActivity" android:theme="@style/Theme.TaskAutomator.Run" android:exported="false"' +
    ' android:windowSoftInputMode="adjustNothing"' +
    ' android:configChanges="orientation|screenSize|keyboardHidden|screenLayout|smallestScreenSize"/>';
  mf = mf.replace('</application>', () => entry + '\n    </application>');
  fs.writeFileSync(mfPath, mf);
}

// 4) the hook lines in the engine screen (the same five places the old overlay used)
let s = fs.readFileSync(file, 'utf8');
if (s.indexOf('runTracker') >= 0) {
  console.log('The download tracker is already linked.');
  return;
}

let missing = [];
function add(label, test, replace) {
  if (typeof test === 'string') {
    if (s.indexOf(test) < 0) {
      missing.push(label);
      return;
    }
    s = s.replace(test, () => replace(test));
  } else {
    const m = s.match(test);
    if (!m) {
      missing.push(label);
      return;
    }
    s = s.replace(test, (x) => replace(x));
  }
}

add('field', 'private int failedSteps = 0;', (x) => x + '\n    private RunTracker runTracker;');
add(
  'create',
  'bridge = new RecorderBridge(webView);',
  (x) =>
    x +
    '\n        if (!recordMode && "music-finder-run".equals(getIntent().getStringExtra("projectId"))) {' +
    '\n            runTracker = RunTracker.attach(this, project.steps.length(), () -> secondaryBtn.performClick());' +
    '\n        }'
);
add('start', /statusText\.setText\("Starting[^"]*"\);/, (x) => x + '\n        if (runTracker != null) runTracker.onStart();');
add('step', 'statusText.setText("Running step " + shown + " of " + total);', (x) => x + '\n        if (runTracker != null) runTracker.onStep(shown, total);');
add(
  'done',
  '            secondaryBtn.setText("Close");\n            return;\n        }\n\n        // wait while a page is still loading',
  (x) => '            if (runTracker != null) runTracker.onAllSteps(failedSteps);\n' + x
);
add('stop', '        statusText.setText(msg);\n        secondaryBtn.setText("Close");', (x) => '        statusText.setText(msg);\n        if (runTracker != null) runTracker.onStopped(msg);\n        secondaryBtn.setText("Close");');
add('destroy', '    protected void onDestroy() {\n        handler.removeCallbacksAndMessages(null);', (x) => x + '\n        if (runTracker != null) runTracker.shutdown();');

if (missing.length > 0) die('The download tracker could not be linked (' + missing.join(', ') + '). The Task Automator screen changed; update link-runui.js.');
fs.writeFileSync(file, s);
console.log('Download tracker linked into the Task Automator run screen (hidden, touch-through)');
