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
    favicon: "./assets/images/favicon.png",
    android: {
      package: "com.karuifeather.featherneko",
      versionCode: toVersionCode(version),
      softwareKeyboardLayoutMode: "resize",
      // In-app updates: lets FeatherNeko hand a downloaded release APK to the system installer.
      permissions: ["android.permission.REQUEST_INSTALL_PACKAGES"],
      adaptiveIcon: {
        foregroundImage: "./assets/images/android-icon-foreground.png",
        backgroundImage: "./assets/images/android-icon-background.png",
        monochromeImage: "./assets/images/android-icon-monochrome.png",
        // Fallback only; backgroundImage (teal gradient from assets/brand/background.svg) wins.
        backgroundColor: "#2e6264",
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
      [
        "expo-notifications",
        {
          // Status bar small icon: white silhouette, tinted with color in the shade.
          icon: "./assets/images/notification-icon.png",
          color: "#5fa8a0",
        },
      ],
      // Periodic refresh of episode alerts (WorkManager on Android, BGTaskScheduler on iOS).
      "expo-background-task",
      "expo-secure-store",
      "expo-local-authentication",
      ["expo-video", { supportsPictureInPicture: true }],
      [
        "expo-splash-screen",
        {
          // Android 12+ shows this as a centred icon cropped to a circle; the mark sits inside it.
          image: "./assets/images/splash-icon.png",
          imageWidth: 200,
          resizeMode: "contain",
          // Already dark, so no separate `dark` variant: night mode falls back to these values.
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
              // WorkManager (expo-background-task) builds its Room DB by reflection; R8 full mode
              // stripped WorkDatabase_Impl.<init>() and v1.2.0 crashed at launch in InitializationProvider.
              "-keep class * extends androidx.room.RoomDatabase { <init>(); }",
              "-keep class androidx.work.impl.** { *; }",
            ].join("\n"),
          },
        },
      ],
      [
        "react-native-google-cast",
        {
          // Google's Default Media Receiver: plays HLS/MP4 URLs without a custom receiver app.
          receiverAppId: "CC1AD845",
          // "+" resolves to 23.x, built with Kotlin 2.4 metadata: app:compileDebugKotlin fails on Kotlin 2.2.
          androidPlayServicesCastFrameworkVersion: "22.3.1",
        },
      ],
      // Opt-in crash reports (src/crash). Inert unless EXPO_PUBLIC_SENTRY_DSN is set and the user opts in.
      // Source map upload is off until CI has SENTRY_AUTH_TOKEN / org / project (follow-up).
      ["@sentry/react-native", { disableAutoUpload: true }],
      "./plugins/withAndroidTransitionFix.js",
      "./plugins/withAsyncStorageSize.js",
      "./plugins/withImmersiveMode.js",
      "./plugins/withLocalServer.js",
      "./plugins/withHomeWidget.js",
      "./plugins/withReleaseSigning.js",
    ],
  },
};
