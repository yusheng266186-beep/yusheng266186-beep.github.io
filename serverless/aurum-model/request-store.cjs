'use strict';
const {AsyncLocalStorage} = require('node:async_hooks');

// A trusted platform adapter must supply auth. No fallback to process credentials.
function createRequestStore(Store, options) {
  const requests = new AsyncLocalStorage();
  function run(auth, work) {
    if (!['SecretId','SecretKey','Token'].every(k => typeof auth?.[k] === 'string' && auth[k].length && !/[\s,]/.test(auth[k]))) {
      throw new Error('STORE_ROLE_CONTEXT_REQUIRED');
    }
    const scoped = new Store({...options, auth: {
      SecretId: auth.SecretId, SecretKey: auth.SecretKey, Token: auth.Token
    }});
    return requests.run(scoped, work);
  }
  const store = {};
  for (const method of ['get','create','progress']) {
    store[method] = (...args) => {
      const scoped = requests.getStore();
      if (!scoped) throw new Error('STORE_ROLE_CONTEXT_REQUIRED');
      return scoped[method](...args);
    };
  }
  return {run, store: Object.freeze(store)};
}
module.exports = {createRequestStore};
