const {
  withAndroidStyles,
  withAndroidManifest,
  AndroidConfig,
} = require('expo/config-plugins');

/**
 * Expo config plugin that:
 * 1. Disables Android 14+ (API 34+) stylus auto-handwriting on AppTheme.
 * 2. Sets android:allowBackup="false" on <application> to protect local AsyncStorage routes/history.
 */
function withDisableStylusHandwriting(config) {
  config = withAndroidStyles(config, (mod) => {
    if (mod.modResults && mod.modResults.resources) {
      mod.modResults.resources.$ = {
        'xmlns:tools': 'http://schemas.android.com/tools',
        ...(mod.modResults.resources.$ || {}),
      };
    }
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'android:autoHandwritingEnabled',
      value: 'false',
      targetApi: '34',
    });
    return mod;
  });

  config = withAndroidManifest(config, (mod) => {
    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults
    );
    mainApp.$['android:allowBackup'] = 'false';
    return mod;
  });

  return config;
}

module.exports = withDisableStylusHandwriting;
