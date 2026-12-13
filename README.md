# Super-listener — the Music Plus build repo

> **For any AI assistant reading this:** this repo is NOT a normal app. It is a *recipe* that assembles the Music Plus Android app in GitHub Actions from several other repos plus the code here. Read "How a build works" and "Hard invariants" before editing anything. Use the tables to jump to the right file instead of exploring.

Last verified: 2026-12-10, by reading source and CI. Nothing was built or run in that pass. (The zip was named `Super-listener-from-build-32`; the repo is `Super-listener`.)

## The Music Plus family
Owner GitHub: `aditya20490`. Music Plus (APK `com.mymusic.plus`) is built ONLY here.

| Repo | What it is | Stack | Role in Music Plus |
|---|---|---|---|
| my-music-app | The music player | RN (Expo 54) + Kotlin | Base app: its `App.js` becomes `MusicApp.js`, `src/` copied, then patched |
| **Super-listener** (this) | Music Plus build repo | JS build scripts + RN screens + Kotlin/Java | Assembles everything |
| music-finder-app | Standalone Music Finder | Capacitor (HTML/JS) + Java | Only reused: `www/task/apple-music.task.json`, `COUNTRY_LIST` in `www/index.html` |
| Task-automater | Browser-step recorder/replayer | Native Android, Java | Engine copied in, layouts renamed `ta_*`, wrapped by `TaskAutomatorModule` |
| VocalSplitter | Vocal/instrumental splitter | Kotlin + Compose + ONNX | Engine `.kt` copied as-is, `MainActivity.kt` replaced; powers Karaoke |
| voice-studio | Voice cloner (Chatterbox) | Kotlin + Compose + ONNX | Engine copied as-is, `MainActivity.kt` + `SpeakTab.kt` replaced |
| audio-tag-editor | Tag editor web page | HTML/JS | `www/index.html`, `app.css`, `crop.js` packed into `src/tools/tagEditorHtml.js` |

The workflow checks each of these out by name from the same owner (`${{ github.repository_owner }}/<name>`) into `old-music`, `old-tags`, `old-finder`, `old-automator`, `old-splitter`, `old-voice`. **If one of those repos is renamed, deleted or private, the build fails.** The source repos are never modified by the build.

## How a build works (`.github/workflows/build.yml`)
Order matters. "hard" = failure stops that build attempt, "soft" = warning, build goes on without the feature.

1. Prepare signing key from secrets `ANDROID_KEYSTORE_B64` + `ANDROID_KEYSTORE_PASSWORD` (alias `musicplus`). Missing/wrong → build fails. Never change the key: installed users could no longer update.
2. Check out the 6 other repos (above). Caches: Gradle, `tts-cache` (Kokoro voices), `studio-cache` (vocal model).
3. **JS-level patches on the build copies** (run in the repo root, before the app exists):
   `make-tag-editor.js` → `patch-tools.js` → `make-finder.js` → `patch-finder.js` → `patch-studio.js` → `patch-stats.js` → `patch-karaoke.js` (soft, all-or-nothing) → `patch-home-finder.js` (soft, all-or-nothing) → `install-legal.js js`.
4. Create Expo project (`blank@sdk-54`), copy: root `App.js` (this repo's), `old-music/App.js` → `MusicApp.js`, `old-music/src` → `src`, `src/tools/*` (this repo + generated files) → `src/tools`. Install libraries (`npx expo install …`, `react-native-track-player@4.1.2`, optional `@missingcore/react-native-metadata-retriever`, optional `expo-notifications`). Same track-player Kotlin `sed` fix as the player repo.
5. `make-splash.js` (black splash + logo), then `app.json` is rewritten (name "Music Plus", package `com.mymusic.plus`, version `1.0.<run>`, permissions list, `newArchEnabled=false`).
6. `expo prebuild`, then `add_native`:
   `link-finder.js` (**hard**: copies Task-automater Java, wraps it; then calls `link-persist.js` → which calls `link-audioedit.js` → `link-icon.js`, and `link-runui.js`) → `install-legal.js native` (**hard**, crash logger) → `install-legal.js sign` (**hard**, release signing) → `link-tts.js` (soft) → `link-studio.js` (**hard**, but see ladder) → `link-karaoke.js` (soft) → copy `old-music/native-android/*.kt` then this repo's `native-android/*.kt` (**this repo's `EightDPackage.kt` overwrites the player's**) → add Island services + accessibility XML to the manifest → register `EightDPackage` in `MainApplication`.
7. `./gradlew assembleRelease` for arm64-v8a only.

### Fallback ladder (so a broken new feature doesn't kill the whole APK)
1. everything → 2. without Karaoke (`SKIP_KARAOKE=1`) → 3. also without Vocal Splitter + Voice Cloner (`SKIP_STUDIO=1`; Karaoke also needs Splitter so it drops too) → 4. also without offline voices (`SKIP_TTS=1`) → 5. also without the metadata library. The GitHub Release body (`release_notes.md`) states which parts are INCLUDED and shows an error summary. **If a feature is missing in the installed app, read that release's notes first.** JS screens for dropped features still exist and show "Not in this build" instead of crashing.

Output: Release tag `build-<run number>`, file `MusicPlus.apk`, marked latest. The in-app updater compares against this.

## Generated at build time (NOT in the repo — don't look for them)
- `src/tools/tagEditorHtml.js` (from `make-tag-editor.js`), `src/tools/finderData.js` (`TASK`, `COUNTRY_LIST`, from `make-finder.js`), `src/tools/buildInfo.js` (BUILD, REPO).
- From **`install-legal.js`'s template strings** (`FILES` object, ~1,400 lines): `legalData.js` (privacy policy/licenses/Voice Cloner rules, `PRIVACY_UPDATED`), `crashLog.js`, `crashBoot.js`, `updater.js`, `AboutScreen.js`, `UpdatePrompt.js`, and native `CrashProvider.kt`. **To change About & Legal, the privacy text, update check, update pop-up or crash reports, edit the strings inside `install-legal.js`.**
- The final root `App.js`: the repo's `App.js` only mounts `MusicApp`, `Tools`, `IslandSetup`, `MkaScreen` and the start screen. The patch scripts insert `FinderScreen`, `AudioEditorScreen`, `TtsScreen`, `StatsScreen`, `AboutScreen`, `UpdatePrompt` (and `import './src/tools/crashBoot'` first).
- Final hamburger menu = `FinderScreen.js` + rows inserted by `patch-finder` (Audio Editor, Text to Speech), `patch-studio` (Studio: Vocal Splitter, Voice Cloner; scrollable), `patch-stats` (Statistics), `install-legal` (slide animation; About fallback).
- Everything the patches add to the player (`old-music/…`): hamburger button + `Persist.sync` calls in `App.js`, info button in `EditSong.js`, K button + 8D circle in `NowPlaying.js`, Karaoke hooks in `audioEngine.js`, About & Legal row in `SettingsScreen.js`, online results on the home search.

## Where is feature X?
| Feature | JS (`src/tools/`) | Native / build |
|---|---|---|
| "+" floating menu (shown only on the Songs tab; it morphs into a "New" button on the Playlists tab and is hidden elsewhere, following the `musicFabMode` event from the player; "New" sends `musicNewPlaylist`): Tag editor, YouTube link reader, Island setup, MKA bundles | `Tools.js` (also exports `Screen`, `Btn`, `SongPicker`, `useAppTheme` after `patch-tools.js`) | — |
| Hamburger menu + Music Finder (Songs / Covers / Lyrics, opens by itself when an Apple Music link is copied) | `FinderScreen.js`, `finderCore.js` | `native-finder/TaskAutomatorModule.java` (`TaskAutomator`), `link-finder.js` |
| Online results on the player's home search | `HomeFinder.js`, `FinderCard.js`, `finderCore.js` | `patch-home-finder.js` |
| Animated download screen (7-step ticks, hopping icons) | — | `native-finder/RunOverlay.java`, `runloop.html`, `link-runui.js` (patches Task-automater's `BrowserActivity` text; falls back to the plain screen) |
| Audio Editor (multi-strip timeline: split, volume, speed, overlay…) | `AudioEditorScreen.js`, `audioTimeline.js` | `native-audioedit/MultiEditorModule.java` + `MultiMix.java` (module `MultiEditor`) |
| Old single-song editor / loop finder (still compiled, unused by UI) | — | `AudioEditorModule.java`, `LoopEngine/LoopMaker/LoopStream.java`, `AudioOps.java`, `OpsRunner.java` (module `AudioEditor`) |
| 8D for editor strips | — | `Eight.java` (same algorithm as player's `EightDDsp.kt`) |
| Writing tags/cover into exported M4A/WAV | — | `Tagger.java` |
| Karaoke K button (instrumental via Vocal Splitter engine, "Super fast" mode) | `KaraokeButton.js`, `karaoke.js` | `native-karaoke/*.kt` (module `Karaoke`), `link-karaoke.js`, `patch-karaoke.js` |
| Text to Speech (offline Kokoro voices) | `TtsScreen.js` (voice list = `sid` numbers) | `native-tts/TtsModule.kt` (module `KokoroTts`), `link-tts.js` (sherpa-onnx 1.13.7 .aar + model). Only Bella + Adam are shipped: `link-tts.js` calls `prune-tts-voices.js`, which rewrites the packed `voices.bin` (2 voices, numbers 0 and 1) and the speaker-count label in `model.onnx`, then writes `src/tools/ttsVoices.js` with the new numbers. If the model does not look as expected nothing is changed (all voices stay inside, numbers 2 and 11 are used) and the release notes say so |
| Vocal Splitter + Voice Cloner inside Music Plus | `studioApps.js` | `native-studio/*` (themed `MainActivity.kt`, `SpeakTab.kt`, `StudioTheme.kt`, `StudioAppsModule.kt`), `link-studio.js` |
| Dynamic Island over other apps | `IslandSetup.js` | `native-android/IslandService.kt` (AccessibilityService), `IslandListener` (in `IslandModule.kt`), `IslandViews.kt`, `island-manifest.xml` |
| MKA bundles (original + remixes in one Matroska audio file) | `MkaScreen.js` | `native-android/MkaModule.kt` (module `Mka`, own EBML reader/writer) |
| Statistics + reminders | `StatsScreen.js`, `stats.js`, `reminders.js`, `messages.js` | `native-persist/PersistentStoreModule.java` |
| Listening-history backup that survives uninstall | `persist.js` | `native-persist/*`, `link-persist.js` |
| Saving files to Downloads/Music | `saver.js` | `native-android/FileSaverModule.kt` (module `FileSaver`) |
| YouTube link reader (thumbnail, captions → lyrics) | `youtube.js` | — |
| App icon, splash | — | `app-icon.png`, `link-icon.js`, `make-splash.js` |
| About & Legal, update check, crash log, signing | generated by `install-legal.js` | `install-legal.js native|sign` |

## JS ↔ JS events (`DeviceEventEmitter`)
`openFinder {tab,query}`, `openFinderMenu`, `openAudioEditor`, `audioEditorBack`, `AudioEditorProgress {fraction,stage}` (native→JS), `openIslandSetup`, `openMka`, `openStats`, `openTts`, `openAbout`, `mmPrepEnd`, `musicPickMode(bool)`.

## Native module contract (JS name → methods)
- `TaskAutomator`: `run(template, link, selector)`, `openHome`, `openDownloads`
- `MultiEditor`: `loadSource(uri)`, `setProject(json)`, `play(startSec)`, `getPosition`, `stop`, `exportWav/exportM4a(name, metaJson, coverPath)`, `prepareCover(uri)`, `haptic(kind)`, `clearExports`, `release`
- `AudioEditor` (legacy): `open`, `render`, `findLoops`, `play`, `getPosition`, `stop`, `exportWav/exportM4a`, `getPeaks`, `analyzeSelection`, `previewLoop`, `cancelAnalysis`, `clearExports`, `release`
- `Karaoke`: `generate(uri,key,title)`, `status`, `ack`, `cancel`, `dir`, `list`, `remove`, `cleanup`, `playerStart/Stop/SetPlaying/Seek/SetVolume/Status/Position`
- `KokoroTts`: `prepare`, `speak(text,sid,speed)`, `stop`, `saveWav`
- `StudioApps`: `open(which, themeJson)`
- `Island`: `status`, `openAccessibility`, `openNotificationAccess`, `openAppInfo`, `requestBattery`, `getPrefs`, `setPrefs(enabled,yoff,width,height)`, `setForeground`, `setPreview`, `demo`
- `Mka`: `create(inputsJson,title,outPath)`, `cover`, `list`, `extract`
- `PersistentStore`: `read(name)`, `readOld(name)`, `write(name, content)`, `info`
- `FileSaver`: `save(srcPath,name,mime,toMusic)`
- `EightD`, `SongTools`, `BeatMap` (Piano Tiles beat analysis): come from the player repo. Since this repo's `EightDPackage.kt` overwrites the player's, every new player module must be added to BOTH files.
Registration: `EightDPackage.kt` (EightD, FileSaver, Island, Mka, SongTools, BeatMap) + packages added by link scripts: `TaskAutomatorPackage`, `PersistentStorePackage`, `AudioEditorPackage` (registers both editor modules), `TtsPackage`, `StudioAppsPackage`, `KaraokePackage`. Each link script inserts `add(…)` after `PackageList(this).packages.apply {` in `MainApplication`.

## Hard invariants (the owner's own rules — do not break)
- Package name **`com.mymusic.plus`** never changes: the history/stats backup folder `Android/media/com.mymusic.plus/MusicPlus/` is named after it (`listening-history.json` from `persist.js`, `listening-stats.json` from `stats.js`).
- Backups only **grow** (merge, keep the bigger number; never overwrite). Songs match by `songKey` fingerprint (normalised title + artist + duration), never by phone song id. Flags `mm_persist_restored_v1`, `mm_stats_restored_v1` must not be renamed. JSON format `v:1` must stay readable. Native module name `PersistentStore` stays.
- **Owner-protected files** (explicit "do not modify unless the owner asks" notices in the code): `persist.js`, `stats.js` (+ `StatsScreen.js`, `reminders.js`, `PersistentStoreModule.java`, `patch-stats.js`), `AudioEditorScreen.js` (+ `audioTimeline.js`, `MultiEditorModule.java`, `MultiMix.java`). If something there looks wrong, ask first.
- Karaoke files are never indexed/shown/shared; auto-deleted after 30 days (`COUNT_FROM_LAST_USE` flag); one job at a time.
- Patches must stay idempotent ("done" marker checked first) and, for optional features, all-or-nothing and non-fatal.
- Keep the keystore alias `musicplus` and the two secrets.

## Fragile points
- **Patch anchors**: every `patch-*.js` finds exact text in the player repo and in `FinderScreen.js`/`Tools.js`. A harmless-looking edit in `my-music-app` (see its README → "Contract with Music Plus") breaks a patch. Hard patches stop the build with `Could not find in <file>: <anchor>`; soft ones silently drop Karaoke / home-search results.
- **Two ONNX Runtimes**: Splitter/Cloner use Maven `onnxruntime-android`; the TTS library (sherpa-onnx) ships its own. `link-studio.js` renames sherpa's copy to `libortsherpa12.so` (same-length byte patch) and picks a Maven version ≥ the one inside sherpa. When bumping `SHERPA` in `link-tts.js` or ONNX versions, re-read step 5 of `link-studio.js` first.
- Compose compiler plugin version is read from React Native's Kotlin version; Splitter/Cloner are Compose apps living inside an RN app.
- Download flow depends on a third-party website's element ids (`#id_url`, `#find-by-text-only`, `#audioDropdownTrigger` …) recorded in the Task-automater task JSON; if that site changes, downloads break. (Also check that site's terms and the rules of any store before publishing.)
- Big downloads at build time: Kokoro model (sherpa-onnx releases), `UVR-MDX-NET-Voc_FT.onnx` (TRvlvr/model_repo), Chatterbox models are downloaded by the *phone* on first use (voice-studio).
- `youtube.js` uses YouTube's internal Android client API; it can break without notice.
- `link-runui.js` comment says "7 steps"; the real count comes from the task file (currently 5 recorded steps).
- Music Plus's `EightDPackage.kt` omits `CoverColorModule` → cover colors use the slower JS path.

## Working with the owner
Aditya builds only via GitHub Actions and installs from Releases; he is not a mobile developer. Prefer complete changed files or exact find/replace blocks, name the file each goes in, and explain in plain language. After any change to a patch script, say which player anchors it relies on. Never paste secrets or API keys from any repo into chats or docs.
