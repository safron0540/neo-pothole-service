const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const configuredFile = process.env.GOOGLE_SERVICES_JSON;
  const googleServicesFile = configuredFile
    ? path.resolve(__dirname, configuredFile)
    : path.join(__dirname, 'google-services.json');

  if (configuredFile && !fs.existsSync(googleServicesFile)) {
    throw new Error(`Firebase Android config not found: ${googleServicesFile}`);
  }
  if (!fs.existsSync(googleServicesFile)) {
    console.warn('Firebase Android config is missing; FCM will not work in this build.');
  }

  return {
    ...config,
    android: {
      ...config.android,
      ...(fs.existsSync(googleServicesFile) ? { googleServicesFile } : {}),
    },
  };
};
