const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * The bot engine is installed into `android/app/src/main/assets/nodejs-project`
 * by `npm run bundle:engine`. Metro must never try to bundle it: it is Node
 * code with Node-only built-ins, and it runs in its own runtime on the phone.
 */
const config = {
  resolver: {
    blockList: [
      new RegExp(`${path.resolve(__dirname, 'android', 'app', 'src', 'main', 'assets').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`),
      new RegExp(`${path.resolve(__dirname, 'engine', 'node_modules').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`)
    ]
  }
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
