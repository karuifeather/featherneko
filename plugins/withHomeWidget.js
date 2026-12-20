/**
 * Android home screen widget ("Up next" + "Continue watching").
 * - Copies plugins/android/homewidget/*.kt (provider, native module, package) into the app package.
 * - Copies plugins/android/homewidget/res/** (layout, appwidget-provider info, drawables, values).
 * - Registers the AppWidgetProvider receiver and the HomeWidgetPackage.
 */
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const RECEIVER_NAME = '.HomeWidgetProvider';
const PACKAGE_CALL = 'add(HomeWidgetPackage())';

/** Pure: adds the widget receiver to a parsed AndroidManifest (idempotent). */
function addHomeWidgetReceiver(androidManifest) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  if (!app.receiver) app.receiver = [];
  const exists = app.receiver.some((r) => r?.$?.['android:name'] === RECEIVER_NAME);
  if (!exists) {
    app.receiver.push({
      $: {
        'android:name': RECEIVER_NAME,
        // The launcher (another app) delivers APPWIDGET_UPDATE, so this must be exported.
        'android:exported': 'true',
        'android:label': '@string/home_widget_label',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }],
        },
      ],
      'meta-data': [
        {
          $: {
            'android:name': 'android.appwidget.provider',
            'android:resource': '@xml/home_widget_info',
          },
        },
      ],
    });
  }
  return androidManifest;
}

/** Pure: registers HomeWidgetPackage in MainApplication.kt (idempotent). */
function addHomeWidgetPackage(contents) {
  if (contents.includes('HomeWidgetPackage')) return contents;
  const opener = /(PackageList\(this\)\.packages\.apply\s*\{)/;
  if (opener.test(contents)) {
    return contents.replace(opener, `$1\n          ${PACKAGE_CALL}`);
  }
  throw new Error(
    'withHomeWidget: could not find `PackageList(this).packages.apply {` in MainApplication.kt'
  );
}

function withHomeWidgetManifest(config) {
  return withAndroidManifest(config, (config) => {
    config.modResults = addHomeWidgetReceiver(config.modResults);
    return config;
  });
}

function withHomeWidgetMainApp(config) {
  return withMainApplication(config, (config) => {
    config.modResults.contents = addHomeWidgetPackage(config.modResults.contents);
    return config;
  });
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(from, to);
    else fs.copyFileSync(from, to);
  }
}

function withHomeWidgetSources(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, 'plugins', 'android', 'homewidget');
      const mainDir = path.join(projectRoot, 'android', 'app', 'src', 'main');
      const javaDir = path.join(mainDir, 'java', 'com', 'karuifeather', 'featherneko');
      fs.mkdirSync(javaDir, { recursive: true });

      for (const file of fs.readdirSync(srcDir)) {
        if (file.endsWith('.kt')) {
          fs.copyFileSync(path.join(srcDir, file), path.join(javaDir, file));
        }
      }
      // All resource names are prefixed home_widget_*, so this never overwrites prebuild files.
      copyDirRecursive(path.join(srcDir, 'res'), path.join(mainDir, 'res'));
      return config;
    },
  ]);
}

function withHomeWidget(config) {
  config = withHomeWidgetManifest(config);
  config = withHomeWidgetMainApp(config);
  config = withHomeWidgetSources(config);
  return config;
}

module.exports = withHomeWidget;
module.exports.addHomeWidgetReceiver = addHomeWidgetReceiver;
module.exports.addHomeWidgetPackage = addHomeWidgetPackage;
