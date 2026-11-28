import { readFile, writeFile } from 'node:fs/promises';

// Tauri generates this project on the Android runner. Retain its template and
// add the Android 17 permission and window layout before Gradle packages it.
const main = new URL('../src-tauri/gen/android/app/src/main/', import.meta.url);
const config = JSON.parse(await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const activity = new URL(`java/${config.identifier.replaceAll('.', '/')}/MainActivity.kt`, main);
const manifest = new URL('AndroidManifest.xml', main);
const permission = 'android.permission.ACCESS_LOCAL_NETWORK';

function insertBefore(source, marker, addition, tag) {
  if (source.includes(tag)) return source;
  if (!source.includes(marker)) throw new Error(`Tauri Android template changed: missing ${marker}`);
  return source.replace(marker, () => addition + marker);
}

const activitySource = await readFile(activity, 'utf8');
const manifestSource = await readFile(manifest, 'utf8');
const withPermission = insertBefore(
  manifestSource,
  '    <!-- AndroidTV support -->',
  `    <uses-permission android:name="${permission}" />\n\n`,
  permission,
);
const withSoftInputMode = insertBefore(
  withPermission,
  '            android:launchMode=',
  '            android:windowSoftInputMode="adjustResize"\n',
  'android:windowSoftInputMode="adjustResize"',
);
const withInsetsImports = insertBefore(
  activitySource,
  '\nclass MainActivity',
  'import androidx.core.graphics.Insets\n' +
  'import androidx.core.view.ViewCompat\n' +
  'import androidx.core.view.WindowInsetsCompat\n',
  'import androidx.core.view.WindowInsetsCompat',
);
const withInsets = insertBefore(
  withInsetsImports,
  '\n  }',
  '\n    // Older WebViews do not propagate system bars and the keyboard to CSS.\n' +
  '    val content = findViewById<android.view.View>(android.R.id.content)\n' +
  '    content.setBackgroundColor(android.graphics.Color.rgb(20, 25, 24))\n' +
  '    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->\n' +
  '      val types = WindowInsetsCompat.Type.systemBars() or\n' +
  '        WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()\n' +
  '      val padding = insets.getInsets(types)\n' +
  '      view.setPadding(padding.left, padding.top, padding.right, padding.bottom)\n' +
  '      WindowInsetsCompat.Builder(insets).setInsets(types, Insets.NONE).build()\n' +
  '    }\n' +
  '    ViewCompat.requestApplyInsets(content)',
  'ViewCompat.setOnApplyWindowInsetsListener',
);
const withPrompt = insertBefore(
  withInsets,
  '\n  }',
  '\n    // Android 17 gates direct local network access behind this runtime permission.\n' +
    `    val permission = "${permission}"\n` +
    '    if (android.os.Build.VERSION.SDK_INT >= 37 && savedInstanceState == null &&\n' +
    '        checkSelfPermission(permission) != android.content.pm.PackageManager.PERMISSION_GRANTED) {\n' +
    '      requestPermissions(arrayOf(permission), 37)\n' +
    '    }',
  permission,
);
await writeFile(manifest, withSoftInputMode);
await writeFile(activity, withPrompt);
