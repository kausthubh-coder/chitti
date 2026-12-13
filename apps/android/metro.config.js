const { setDefaultResultOrder } = require("node:dns");
const { getDefaultConfig } = require("expo/metro-config");

setDefaultResultOrder("ipv4first");
module.exports = getDefaultConfig(__dirname);
