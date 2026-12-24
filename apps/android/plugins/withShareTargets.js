const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

module.exports = function withShareTargets(config) {
  return withAndroidManifest(config, (mod) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    const others = (activity["meta-data"] ?? []).filter(({ $ }) => $["android:name"] !== "android.app.shortcuts");
    activity["meta-data"] = [
      ...others,
      { $: { "android:name": "android.app.shortcuts", "android:resource": "@xml/chitti_share_targets" } },
    ];
    return mod;
  });
};
