const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withMainApplication,
  withDangerousMod,
  AndroidConfig,
} = require('expo/config-plugins');

const ICON_VARIANTS = [
  {
    key: 'morning',
    srcFile: 'icon-morning.png',
    resName: 'ic_launcher_morning',
    bgName: 'dynamic_icon_bg_morning',
    bgColor: '#DCEEF3',
    aliasName: '.MainActivityMorning',
    defaultEnabled: false,
  },
  {
    key: 'day',
    srcFile: 'icon-day.png',
    resName: 'ic_launcher_day',
    bgName: 'dynamic_icon_bg_day',
    bgColor: '#64C1F2',
    aliasName: '.MainActivityDay',
    defaultEnabled: true,
  },
  {
    key: 'evening',
    srcFile: 'icon-evening.png',
    resName: 'ic_launcher_evening',
    bgName: 'dynamic_icon_bg_evening',
    bgColor: '#C69DA9',
    aliasName: '.MainActivityEvening',
    defaultEnabled: false,
  },
  {
    key: 'night',
    srcFile: 'icon-night.png',
    resName: 'ic_launcher_night',
    bgName: 'dynamic_icon_bg_night',
    bgColor: '#0D2036',
    aliasName: '.MainActivityNight',
    defaultEnabled: false,
  },
];

function buildDynamicIconHelperKt(packageName) {
  return `package ${packageName}

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import java.util.Calendar

object DynamicIconHelper {
  private const val PREFS_NAME = "walkloop_dynamic_icons"
  private const val KEY_ENABLED = "enabled"
  private const val ALARM_REQUEST_CODE = 1001

  const val ACTION_UPDATE_ICON = "${packageName}.ACTION_UPDATE_ICON"
  const val VARIANT_MORNING = "morning"
  const val VARIANT_DAY = "day"
  const val VARIANT_EVENING = "evening"
  const val VARIANT_NIGHT = "night"

  private const val ALIAS_MORNING = "${packageName}.MainActivityMorning"
  private const val ALIAS_DAY = "${packageName}.MainActivityDay"
  private const val ALIAS_EVENING = "${packageName}.MainActivityEvening"
  private const val ALIAS_NIGHT = "${packageName}.MainActivityNight"

  fun getVariantForHour(hour: Int): String {
    val normalized = ((hour % 24) + 24) % 24
    return when {
      normalized in 5..9 -> VARIANT_MORNING
      normalized in 10..16 -> VARIANT_DAY
      normalized in 17..20 -> VARIANT_EVENING
      else -> VARIANT_NIGHT
    }
  }

  fun isEnabled(context: Context): Boolean {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    return prefs.getBoolean(KEY_ENABLED, true)
  }

  fun setEnabled(context: Context, enabled: Boolean): String {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.edit().putBoolean(KEY_ENABLED, enabled).apply()
    return if (enabled) {
      applyIconForCurrentTime(context)
    } else {
      cancelScheduledUpdate(context)
      switchToVariant(context, VARIANT_DAY)
      VARIANT_DAY
    }
  }

  fun applyIconForCurrentTime(context: Context): String {
    if (!isEnabled(context)) {
      switchToVariant(context, VARIANT_DAY)
      return VARIANT_DAY
    }
    val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    val variant = getVariantForHour(hour)
    switchToVariant(context, variant)
    scheduleNextUpdate(context)
    return variant
  }

  private fun switchToVariant(context: Context, targetVariant: String) {
    val targetAlias = when (targetVariant) {
      VARIANT_MORNING -> ALIAS_MORNING
      VARIANT_EVENING -> ALIAS_EVENING
      VARIANT_NIGHT -> ALIAS_NIGHT
      else -> ALIAS_DAY
    }

    val pm = context.packageManager
    val allAliases = listOf(ALIAS_MORNING, ALIAS_DAY, ALIAS_EVENING, ALIAS_NIGHT)
    val targetComponent = ComponentName(context, targetAlias)
    val targetState = pm.getComponentEnabledSetting(targetComponent)
    val targetAlreadyEnabled =
      targetState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
        (targetState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && targetAlias == ALIAS_DAY)

    val allOthersDisabled = allAliases
      .filter { it != targetAlias }
      .all { alias ->
        val state = pm.getComponentEnabledSetting(ComponentName(context, alias))
        state == PackageManager.COMPONENT_ENABLED_STATE_DISABLED ||
          (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && alias != ALIAS_DAY)
      }

    if (targetAlreadyEnabled && allOthersDisabled) {
      return
    }

    // Enable target alias first so the launcher always sees at least one active entry
    pm.setComponentEnabledSetting(
      targetComponent,
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
      PackageManager.DONT_KILL_APP
    )

    for (alias in allAliases) {
      if (alias != targetAlias) {
        pm.setComponentEnabledSetting(
          ComponentName(context, alias),
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP
        )
      }
    }
  }

  fun scheduleNextUpdate(context: Context) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val cal = Calendar.getInstance()
    val hour = cal.get(Calendar.HOUR_OF_DAY)
    val nextBoundaryHour = when {
      hour < 5 -> 5
      hour < 10 -> 10
      hour < 17 -> 17
      hour < 21 -> 21
      else -> {
        cal.add(Calendar.DAY_OF_YEAR, 1)
        5
      }
    }
    cal.set(Calendar.HOUR_OF_DAY, nextBoundaryHour)
    cal.set(Calendar.MINUTE, 0)
    cal.set(Calendar.SECOND, 0)
    cal.set(Calendar.MILLISECOND, 0)

    val intent = Intent(context, DynamicIconReceiver::class.java).apply {
      action = ACTION_UPDATE_ICON
    }
    val pending = PendingIntent.getBroadcast(
      context,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val triggerAt = cal.timeInMillis
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
    } else {
      alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAt, pending)
    }
  }

  fun cancelScheduledUpdate(context: Context) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = Intent(context, DynamicIconReceiver::class.java).apply {
      action = ACTION_UPDATE_ICON
    }
    val pending = PendingIntent.getBroadcast(
      context,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
    )
    if (pending != null) {
      alarmManager.cancel(pending)
      pending.cancel()
    }
  }
}
`;
}

function buildDynamicIconReceiverKt(packageName) {
  return `package ${packageName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class DynamicIconReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (
      action == DynamicIconHelper.ACTION_UPDATE_ICON ||
      action == Intent.ACTION_BOOT_COMPLETED ||
      action == Intent.ACTION_TIME_CHANGED ||
      action == Intent.ACTION_TIMEZONE_CHANGED
    ) {
      if (DynamicIconHelper.isEnabled(context)) {
        DynamicIconHelper.applyIconForCurrentTime(context)
      }
    }
  }
}
`;
}

function buildDynamicIconModuleKt(packageName) {
  return `package ${packageName}

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class DynamicIconModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "DynamicIconModule"

  @ReactMethod
  fun setDynamicIconsEnabled(enabled: Boolean, promise: Promise) {
    try {
      val variant = DynamicIconHelper.setEnabled(reactApplicationContext, enabled)
      promise.resolve(variant)
    } catch (err: Exception) {
      promise.reject("DYNAMIC_ICON_ERROR", err.message, err)
    }
  }

  @ReactMethod
  fun applyIconForCurrentTime(promise: Promise) {
    try {
      val variant = DynamicIconHelper.applyIconForCurrentTime(reactApplicationContext)
      promise.resolve(variant)
    } catch (err: Exception) {
      promise.reject("DYNAMIC_ICON_ERROR", err.message, err)
    }
  }
}
`;
}

function buildDynamicIconPackageKt(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class DynamicIconPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(DynamicIconModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

function buildAdaptiveIconXml(variant) {
  return `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/${variant.bgName}"/>
  <foreground>
    <inset
      android:drawable="@mipmap/${variant.resName}_fg"
      android:inset="14%" />
  </foreground>
</adaptive-icon>
`;
}

function withDynamicIcons(config) {
  const packageName = config.android?.package || 'com.anonymous.walkloop';

  // 1. Copy variant PNGs, adaptive XMLs, color resources, and generate Kotlin classes
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const androidRoot = mod.modRequest.platformProjectRoot;
      const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
      const mipmapXxxhdpi = path.join(resDir, 'mipmap-xxxhdpi');
      const mipmapAnydpi = path.join(resDir, 'mipmap-anydpi-v26');
      const valuesDir = path.join(resDir, 'values');

      fs.mkdirSync(mipmapXxxhdpi, { recursive: true });
      fs.mkdirSync(mipmapAnydpi, { recursive: true });
      fs.mkdirSync(valuesDir, { recursive: true });

      for (const variant of ICON_VARIANTS) {
        const srcPath = path.join(projectRoot, 'assets', 'icons', variant.srcFile);
        if (fs.existsSync(srcPath)) {
          fs.copyFileSync(srcPath, path.join(mipmapXxxhdpi, `${variant.resName}.png`));
          fs.copyFileSync(srcPath, path.join(mipmapXxxhdpi, `${variant.resName}_fg.png`));
        } else {
          console.warn(`[withDynamicIcons] Missing icon asset: ${srcPath}`);
        }

        fs.writeFileSync(
          path.join(mipmapAnydpi, `${variant.resName}.xml`),
          buildAdaptiveIconXml(variant),
          'utf8'
        );
      }

      const colorEntries = ICON_VARIANTS.map(
        (v) => `  <color name="${v.bgName}">${v.bgColor}</color>`
      ).join('\n');
      fs.writeFileSync(
        path.join(valuesDir, 'dynamic_icon_colors.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${colorEntries}\n</resources>\n`,
        'utf8'
      );

      const javaDir = path.join(
        androidRoot,
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.')
      );
      fs.mkdirSync(javaDir, { recursive: true });

      fs.writeFileSync(
        path.join(javaDir, 'DynamicIconHelper.kt'),
        buildDynamicIconHelperKt(packageName),
        'utf8'
      );
      fs.writeFileSync(
        path.join(javaDir, 'DynamicIconReceiver.kt'),
        buildDynamicIconReceiverKt(packageName),
        'utf8'
      );
      fs.writeFileSync(
        path.join(javaDir, 'DynamicIconModule.kt'),
        buildDynamicIconModuleKt(packageName),
        'utf8'
      );
      fs.writeFileSync(
        path.join(javaDir, 'DynamicIconPackage.kt'),
        buildDynamicIconPackageKt(packageName),
        'utf8'
      );

      return mod;
    },
  ]);

  // 2. Register DynamicIconPackage in MainApplication.kt (idempotent)
  config = withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('DynamicIconPackage()')) {
      mod.modResults.contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n              add(DynamicIconPackage())'
      );
    }
    return mod;
  });

  // 3. Configure AndroidManifest: RECEIVE_BOOT_COMPLETED, activity-aliases, and DynamicIconReceiver
  config = withAndroidManifest(config, (mod) => {
    AndroidConfig.Permissions.addPermission(
      mod.modResults,
      'android.permission.RECEIVE_BOOT_COMPLETED'
    );

    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const mainActivity = (mainApp.activity || []).find(
      (act) => act.$?.['android:name'] === '.MainActivity'
    );

    if (mainActivity) {
      mainActivity.$['android:exported'] = 'true';
      if (Array.isArray(mainActivity['intent-filter'])) {
        mainActivity['intent-filter'] = mainActivity['intent-filter']
          .map((filter) => {
            if (!Array.isArray(filter.category)) return filter;
            const remainingCategories = filter.category.filter(
              (cat) => cat.$?.['android:name'] !== 'android.intent.category.LAUNCHER'
            );
            return {
              ...filter,
              category: remainingCategories,
            };
          })
          .filter((filter) => {
            const hasActions = Array.isArray(filter.action) && filter.action.length > 0;
            const hasCategories =
              Array.isArray(filter.category) && filter.category.length > 0;
            // Drop empty MAIN-only intent filter left after removing LAUNCHER
            if (
              hasActions &&
              !hasCategories &&
              filter.action.every((a) => a.$?.['android:name'] === 'android.intent.action.MAIN')
            ) {
              return false;
            }
            return true;
          });
      }
    }

    const aliasNames = new Set(ICON_VARIANTS.map((v) => v.aliasName));
    const existingAliases = Array.isArray(mainApp['activity-alias'])
      ? mainApp['activity-alias'].filter((a) => !aliasNames.has(a.$?.['android:name']))
      : [];

    const dynamicAliases = ICON_VARIANTS.map((variant) => ({
      $: {
        'android:name': variant.aliasName,
        'android:enabled': variant.defaultEnabled ? 'true' : 'false',
        'android:exported': 'true',
        'android:icon': `@mipmap/${variant.resName}`,
        'android:roundIcon': `@mipmap/${variant.resName}`,
        'android:targetActivity': '.MainActivity',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
        },
      ],
    }));

    mainApp['activity-alias'] = [...existingAliases, ...dynamicAliases];

    const existingReceivers = Array.isArray(mainApp.receiver)
      ? mainApp.receiver.filter((r) => r.$?.['android:name'] !== '.DynamicIconReceiver')
      : [];

    existingReceivers.push({
      $: {
        'android:name': '.DynamicIconReceiver',
        'android:enabled': 'true',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': `${packageName}.ACTION_UPDATE_ICON` } },
            { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
            { $: { 'android:name': 'android.intent.action.TIME_SET' } },
            { $: { 'android:name': 'android.intent.action.TIMEZONE_CHANGED' } },
          ],
        },
      ],
    });

    mainApp.receiver = existingReceivers;
    return mod;
  });

  return config;
}

module.exports = withDynamicIcons;
