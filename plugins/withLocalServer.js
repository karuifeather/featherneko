const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const LIBTORRENT4J_VERSION = '2.1.0-39';
const LIBTORRENT_DEPS = [
  `    implementation("org.libtorrent4j:libtorrent4j:${LIBTORRENT4J_VERSION}")`,
  `    implementation("org.libtorrent4j:libtorrent4j-android-arm64:${LIBTORRENT4J_VERSION}")`,
  `    implementation("org.libtorrent4j:libtorrent4j-android-arm:${LIBTORRENT4J_VERSION}")`,
  `    implementation("org.libtorrent4j:libtorrent4j-android-x86_64:${LIBTORRENT4J_VERSION}")`,
  `    implementation("org.libtorrent4j:libtorrent4j-android-x86:${LIBTORRENT4J_VERSION}")`,
];

function ensurePermission(manifest, permissionName) {
  if (!manifest['uses-permission']) {
    manifest['uses-permission'] = [];
  }
  const exists = manifest['uses-permission'].some(
    (entry) => entry?.$?.['android:name'] === permissionName
  );
  if (!exists) {
    manifest['uses-permission'].push({
      $: { 'android:name': permissionName },
    });
  }
}

function withLocalServerManifest(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    ensurePermission(manifest, 'android.permission.INTERNET');
    ensurePermission(manifest, 'android.permission.ACCESS_NETWORK_STATE');
    ensurePermission(manifest, 'android.permission.ACCESS_WIFI_STATE');
    return config;
  });
}

function withLocalServerGradle(config) {
  return withAppBuildGradle(config, (config) => {
    let contents = config.modResults.contents;
    if (!contents.includes('org.libtorrent4j:libtorrent4j:')) {
      const marker = 'implementation("com.facebook.react:react-android")';
      if (contents.includes(marker)) {
        contents = contents.replace(
          marker,
          `${marker}\n${LIBTORRENT_DEPS.join('\n')}`
        );
      } else {
        contents = contents.replace(
          /dependencies\s*\{/,
          `dependencies {\n${LIBTORRENT_DEPS.join('\n')}`
        );
      }
    }
    config.modResults.contents = contents;
    return config;
  });
}

function withLocalServerMainApp(config) {
  return withMainApplication(config, (config) => {
    let contents = config.modResults.contents;
    if (!contents.includes('LocalServerPackage')) {
      if (/\/\/\s*add\(MyReactNativePackage\(\)\)/.test(contents)) {
        contents = contents.replace(
          /\/\/\s*add\(MyReactNativePackage\(\)\)/,
          'add(LocalServerPackage())'
        );
      } else if (/add\(ImmersiveModePackage\(\)\)/.test(contents)) {
        contents = contents.replace(
          'add(ImmersiveModePackage())',
          'add(ImmersiveModePackage())\n          add(LocalServerPackage())'
        );
      } else if (/PackageList\(this\)\.packages\.apply\s*\{/.test(contents)) {
        contents = contents.replace(
          /(PackageList\(this\)\.packages\.apply\s*\{)/,
          '$1\n          add(LocalServerPackage())'
        );
      }
    }
    config.modResults.contents = contents;
    return config;
  });
}

function withLocalServerSources(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, 'plugins', 'android', 'localserver');
      const destDir = path.join(
        projectRoot,
        'android',
        'app/src/main/java/com/karuifeather/featherneko'
      );
      fs.mkdirSync(destDir, { recursive: true });

      if (fs.existsSync(srcDir)) {
        for (const file of fs.readdirSync(srcDir)) {
          if (file.endsWith('.kt')) {
            fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
          }
        }
      }
      return config;
    },
  ]);
}

function withLocalServer(config) {
  config = withLocalServerManifest(config);
  config = withLocalServerGradle(config);
  config = withLocalServerMainApp(config);
  config = withLocalServerSources(config);
  return config;
}

module.exports = withLocalServer;
