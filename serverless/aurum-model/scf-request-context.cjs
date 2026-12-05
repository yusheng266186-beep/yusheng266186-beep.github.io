'use strict';

// Only enable this adapter on an SCF Web Function whose ingress is exclusively
// a platform-managed gateway that reserves and injects these headers.
function readScfRoleContext(req) {
  const headers = req.headersDistinct;
  if (!headers || typeof headers !== 'object') return null;
  const names = {SecretId:'x-scf-secret-id', SecretKey:'x-scf-secret-key', Token:'x-scf-session-token'};
  const role = {};
  for (const [key, name] of Object.entries(names)) {
    const values = headers[name];
    if (!Array.isArray(values) || values.length !== 1 ||
        typeof values[0] !== 'string' || values[0].length > 16384 || !/^[^\s,]+$/.test(values[0])) return null;
    role[key] = values[0];
  }
  return role;
}
module.exports = {readScfRoleContext};
