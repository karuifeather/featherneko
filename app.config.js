const { version } = require("./package.json");

const baseUrl = process.env.EXPO_PUBLIC_BASE_URL ?? "";

/** 1.2.3 -> 10203. Must grow with every release so APKs install over the previous one. */
function toVersionCode(v) {
  const [major = 0, minor = 0, patch = 0] = v
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  return major * 10000 + minor * 100 + patch;
}

module.exports = {
  expo: {
    scheme: "featherneko",
    name: "FeatherNeko",
    slug: "featherneko",
    version,
    userInterfaceStyle: "dark",
    backgroundColor: "#111827",
    icon: "./assets/images/icon.png",
    splash: {
      image: "./assets/images/splash-screen.png",
      resizeMode: "contain",
      backgroundColor: "#111827",
    },
    favicon: "./assets/images/favicon.png",
    android: {
      package: "com.karuifeather.featherneko",
      versionCode: toVersionCode(version),
      softwareKeyboardLayoutMode: "resize",
      // In-app updates: lets FeatherNeko hand a downloaded release APK to the system installer.
      permissions: ["android.permission.REQUEST_INSTALL_PACKAGES"],
      adaptiveIcon: {
        foregroundImage: "./assets/images/android-icon-foreground.png",
        monochromeImage: "./assets/images/android-icon-monochrome.png",
        backgroundColor: "#111827",
      },
    },
    ios: {
      bundleIdentifier: "com.karuifeather.featherneko",
      backgroundColor: "#111827",
    },
    web: {
      output: "single",
    },
    // For GitHub Pages subpath (username.github.io/repo). Use EXPO_PUBLIC_BASE_URL="/repo" or leave empty for custom domain.
    ...(baseUrl && { experiments: { baseUrl } }),
    plugins: [
      "expo-font",
      "expo-router",
      "expo-web-browser",
      "expo-sharing",
      "expo-notifications",
      "expo-secure-store",
      "expo-local-authentication",
      ["expo-video", { supportsPictureInPicture: true }],
      [
        "expo-splash-screen",
        {
          image: "./assets/images/splash-screen.png",
          resizeMode: "contain",
          backgroundColor: "#111827",
        },
      ],
      [
        "expo-status-bar",
        {
          style: "light",
        },
      ],
      [
        "expo-navigation-bar",
        {
          style: "light",
          // Let our tab bar background show in nav bar zone (no system scrim) for unified look
          enforceContrast: false,
        },
      ],
      [
        "expo-build-properties",
        {
          android: {
            minSdkVersion: 28,
            usesCleartextTraffic: true,
            extraProguardRules: [
              "-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod",
              "-keep class org.libtorrent4j.** { *; }",
              "-keep class com.karuifeather.featherneko.** { *; }",
            ].join("\n"),
          },
        },
      ],
      "./plugins/withAndroidTransitionFix.js",
      "./plugins/withAsyncStorageSize.js",
      "./plugins/withImmersiveMode.js",
      "./plugins/withLocalServer.js",
      "./plugins/withReleaseSigning.js",
    ],
  },
};
