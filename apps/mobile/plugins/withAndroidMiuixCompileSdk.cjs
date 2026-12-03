const { withSettingsGradle } = require("expo/config-plugins");

// Miuix 0.9.5 (via TeakUI) requires every Android module that links it, directly or through
// another module such as `:expo`, to compile against Android 37.2. The project-wide
// `compileSdkVersion` extra only holds a major version, so settings raise it per module.
const MARKER = "// withAndroidMiuixCompileSdk";
const HOOK = `
${MARKER}
gradle.beforeProject { project ->
  ["com.android.library", "com.android.application"].each { pluginId ->
    project.plugins.withId(pluginId) {
      project.androidComponents.finalizeDsl { extension ->
        extension.compileSdk {
          version = release(37) { minorApiLevel = 2 }
        }
      }
    }
  }
}
`;

module.exports = function withAndroidMiuixCompileSdk(config) {
  return withSettingsGradle(config, (nextConfig) => {
    if (!nextConfig.modResults.contents.includes(MARKER)) {
      nextConfig.modResults.contents = `${nextConfig.modResults.contents.trimEnd()}\n${HOOK}`;
    }
    return nextConfig;
  });
};
