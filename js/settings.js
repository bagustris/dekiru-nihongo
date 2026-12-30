// User preferences (as opposed to a progress/history module, if this app
// has one), saved to its own localStorage entry so resetting progress never
// wipes configured preferences and vice versa.

const SettingsManager = (() => {
  const STORAGE_KEY = 'dekiru-nihongo-settings';
  const DEFAULTS = {
    showAlt: false,
    showKansai: false,
    showSpeaker: true,
    showParticles: true,
    autoNext: false,
    speed: 1,
  };

  // Choices that could not be stored (site data blocked, storage full): they still hold until the page closes.
  let unsaved = {};

  function load() {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
      // unreadable or unavailable: the defaults
    }
    return { ...DEFAULTS, ...stored, ...unsaved };
  }

  function save(settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      unsaved = {};
    } catch {
      unsaved = { ...settings };
    }
  }

  function get(key) {
    return load()[key];
  }

  function set(key, value) {
    const settings = load();
    settings[key] = value;
    save(settings);
  }

  return { load, save, get, set };
})();
