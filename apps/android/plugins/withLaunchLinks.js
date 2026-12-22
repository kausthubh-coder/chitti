const { CodeGenerator, withMainActivity } = require("expo/config-plugins");

const FORGET_OPENED_LINK = `    if (savedInstanceState != null || intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0)
      intent = android.content.Intent(android.content.Intent.ACTION_MAIN)`;

const KEEP_NEW_LINK = `
  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }`;

const BACK_KEEPS_THE_APP = "      if (moveTaskToBack(true)) return";

module.exports = function withLaunchLinks(config) {
  return withMainActivity(config, (mod) => {
    const forgetting = CodeGenerator.mergeContents({
      src: mod.modResults.contents,
      newSrc: FORGET_OPENED_LINK,
      tag: "chitti-forget-opened-link",
      anchor: /override fun onCreate\(savedInstanceState: Bundle\?\) \{/,
      offset: 1,
      comment: "//",
    });
    const keeping = CodeGenerator.mergeContents({
      src: forgetting.contents,
      newSrc: KEEP_NEW_LINK,
      tag: "chitti-keep-new-link",
      anchor: /class MainActivity : ReactActivity\(\) \{/,
      offset: 1,
      comment: "//",
    });
    mod.modResults.contents = CodeGenerator.mergeContents({
      src: keeping.contents,
      newSrc: BACK_KEEPS_THE_APP,
      tag: "chitti-back-keeps-the-app",
      anchor: /override fun invokeDefaultOnBackPressed\(\) \{/,
      offset: 1,
      comment: "//",
    }).contents;
    return mod;
  });
};
