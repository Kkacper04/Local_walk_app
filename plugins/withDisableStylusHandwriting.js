const { withAndroidStyles, AndroidConfig } = require('expo/config-plugins');

/**
 * Expo config plugin that disables Android 14+ (API 34+) stylus auto-handwriting
 * on AppTheme so TextInput opens the standard keyboard without floating handwriting UI.
 */
function withDisableStylusHandwriting(config) {
  return withAndroidStyles(config, (mod) => {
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
}

module.exports = withDisableStylusHandwriting;
