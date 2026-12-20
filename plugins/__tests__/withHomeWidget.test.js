const { addHomeWidgetPackage, addHomeWidgetReceiver } = require('../withHomeWidget');

// Expo SDK 58 bare template MainApplication.kt (excerpt).
const MAIN_APPLICATION = `class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        }
    )
  }
}`;

describe('withHomeWidget', () => {
  it('registers the package once', () => {
    const out = addHomeWidgetPackage(MAIN_APPLICATION);
    expect(out).toContain(
      'PackageList(this).packages.apply {\n          add(HomeWidgetPackage())\n          // Packages'
    );
    // Leaves the template comment other plugins anchor on.
    expect(out).toContain('// add(MyReactNativePackage())');
    expect(addHomeWidgetPackage(out)).toBe(out);
  });

  it('works after another plugin replaced the template comment', () => {
    const other = MAIN_APPLICATION.replace('// add(MyReactNativePackage())', 'add(LocalServerPackage())');
    const out = addHomeWidgetPackage(other);
    expect(out).toContain('add(HomeWidgetPackage())');
    expect(out).toContain('add(LocalServerPackage())');
  });

  it('throws when MainApplication has an unexpected shape', () => {
    expect(() => addHomeWidgetPackage('class MainApplication')).toThrow(/PackageList/);
  });

  it('adds the widget receiver once', () => {
    const manifest = {
      manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication' }, activity: [] }] },
    };
    addHomeWidgetReceiver(manifest);
    addHomeWidgetReceiver(manifest);
    const receivers = manifest.manifest.application[0].receiver;
    expect(receivers).toHaveLength(1);
    expect(receivers[0].$['android:name']).toBe('.HomeWidgetProvider');
    expect(receivers[0].$['android:exported']).toBe('true');
    expect(receivers[0]['intent-filter'][0].action[0].$['android:name']).toBe(
      'android.appwidget.action.APPWIDGET_UPDATE'
    );
    expect(receivers[0]['meta-data'][0].$).toEqual({
      'android:name': 'android.appwidget.provider',
      'android:resource': '@xml/home_widget_info',
    });
  });
});
