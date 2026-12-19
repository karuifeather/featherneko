/**
 * Signs release builds with the project's own key from `credentials/` (gitignored).
 *
 * The same files are used locally and in CI (CI recreates them from repo secrets), so every
 * APK — local or GitHub Release — carries the same signature and installs over the previous one.
 * Without `credentials/signing.properties`, release falls back to the debug key; the build
 * scripts refuse to produce a release APK in that state.
 */
const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER = "// featherneko:release-signing";

const RELEASE_SIGNING_CONFIG = `
        release { ${MARKER}
            def signingFile = rootProject.file('../credentials/signing.properties')
            if (signingFile.exists()) {
                def props = new Properties()
                signingFile.withInputStream { props.load(it) }
                storeFile rootProject.file("../credentials/\${props['storeFile']}")
                storePassword props['storePassword']
                keyAlias props['keyAlias']
                keyPassword props['keyPassword']
            }
        }`;

function applyReleaseSigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;

  const signingConfigs = /signingConfigs\s*\{\s*debug\s*\{[^}]*\}/;
  if (!signingConfigs.test(gradle)) {
    throw new Error(
      "[withReleaseSigning] could not find signingConfigs.debug in app/build.gradle",
    );
  }
  let out = gradle.replace(signingConfigs, (m) => m + RELEASE_SIGNING_CONFIG);

  const releaseType =
    /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseType.test(out)) {
    throw new Error(
      "[withReleaseSigning] could not find the release buildType signingConfig",
    );
  }
  out = out.replace(
    releaseType,
    "$1signingConfig rootProject.file('../credentials/signing.properties').exists() ? signingConfigs.release : signingConfigs.debug",
  );
  return out;
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyReleaseSigning(cfg.modResults.contents);
    return cfg;
  });
};
module.exports.applyReleaseSigning = applyReleaseSigning;
