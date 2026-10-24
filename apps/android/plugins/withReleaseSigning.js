const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_CONFIG = `
        release {
            if (project.hasProperty("CHITTI_RELEASE_STORE_FILE")) {
                storeFile file(project.property("CHITTI_RELEASE_STORE_FILE"))
                storePassword project.property("CHITTI_RELEASE_STORE_PASSWORD")
                keyAlias project.property("CHITTI_RELEASE_KEY_ALIAS")
                keyPassword project.property("CHITTI_RELEASE_KEY_PASSWORD")
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    let gradle = mod.modResults.contents;
    if (!gradle.includes("CHITTI_RELEASE_STORE_FILE")) {
      gradle = gradle.replace(/signingConfigs \{\n/, (m) => `${m}${RELEASE_CONFIG}\n`);
      gradle = gradle.replace(
        /(release \{[^}]*?)signingConfig signingConfigs\.debug/s,
        '$1signingConfig project.hasProperty("CHITTI_RELEASE_STORE_FILE") ? signingConfigs.release : signingConfigs.debug',
      );
    }
    mod.modResults.contents = gradle;
    return mod;
  });
};
