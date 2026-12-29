// Zusatzfunktionen von Satho-Net, getrennt von den Watchlist-Routen in server.js.
// server.js ruft das hier einmal auf und bekommt die Hooks für Push zurück.
const mountDrop = require('./drop');
const mountParty = require('./party');
const mountSecrets = require('./secrets');
const mountFiles = require('./files');
const mountPush = require('./push');
const mountApp = require('./app');
const createServerAlerts = require('./server-alerts');

module.exports = function mountFeatures(deps) {
  mountDrop(deps);
  mountParty(deps);
  mountSecrets(deps);
  mountFiles(deps);
  const inbox = mountApp(deps);
  const push = mountPush({ ...deps, inbox });
  return { push, serverAlerts: createServerAlerts(push) };
};
