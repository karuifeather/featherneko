/**
 * Raises RN AsyncStorage's Android SQLite quota (default 6 MB) to 512 MB. It is a ceiling, not a
 * reservation: the file grows with use. The response cache keeps up to 8,000 entries for weeks;
 * once the quota is hit every write fails with SQLITE_FULL. Images are cached separately (expo-image).
 */
const { withGradleProperties } = require('@expo/config-plugins');

module.exports = (config) =>
  withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter(
      (p) => !(p.type === 'property' && p.key === 'AsyncStorage_db_size_in_MB')
    );
    cfg.modResults.push({ type: 'property', key: 'AsyncStorage_db_size_in_MB', value: '512' });
    return cfg;
  });
