const { withGradleProperties, withSettingsGradle } = require("expo/config-plugins");

const PROPERTIES = { "org.gradle.caching": "true", "org.gradle.priority": "low" };

const ONE_BUILD_AT_A_TIME = `
def androidBuildLock = new File(System.getProperty("user.home"), ".cache/android-build.lock")
androidBuildLock.parentFile.mkdirs()
def androidBuildFile = new RandomAccessFile(androidBuildLock, "rw")
def androidBuildTurn = androidBuildFile.channel.tryLock()
if (androidBuildTurn == null) {
  println "Waiting for the Android build in \${androidBuildFile.readLine()} to finish. Builds on this machine take turns."
  androidBuildTurn = androidBuildFile.channel.lock()
}
androidBuildFile.setLength(0)
androidBuildFile.write("\${rootDir} (pid \${ProcessHandle.current().pid()})\\n".getBytes("UTF-8"))
gradle.buildFinished {
  androidBuildTurn.release()
  androidBuildFile.close()
}
`;

module.exports = function withSharedBuild(config) {
  const queued = withSettingsGradle(config, (mod) => {
    if (!mod.modResults.contents.includes("android-build.lock")) mod.modResults.contents += ONE_BUILD_AT_A_TIME;
    return mod;
  });
  return withGradleProperties(queued, (mod) => {
    mod.modResults = [
      ...mod.modResults.filter((line) => line.type !== "property" || !(line.key in PROPERTIES)),
      ...Object.entries(PROPERTIES).map(([key, value]) => ({ type: "property", key, value })),
    ];
    return mod;
  });
};
