'use strict';

const { evaluateCompatibility } = require('./compatibility.cjs');
const { assessIntegrity } = require('./integrity.cjs');
const { buildInstallPlan } = require('./planner.cjs');
const { buildRecoveryPlan } = require('./recovery.cjs');
const {
  normalizeRelativePath,
  validId,
  validateComponentManifest,
  validateGameProfile,
  validateReceipt,
} = require('./validation.cjs');

module.exports = Object.freeze({
  assessIntegrity,
  buildInstallPlan,
  buildRecoveryPlan,
  evaluateCompatibility,
  normalizeRelativePath,
  validId,
  validateComponentManifest,
  validateGameProfile,
  validateReceipt,
});
