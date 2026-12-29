// src/utils/logger.js
// Wraps console methods and suppresses output in production builds.
// Usage: import logger from "../utils/logger"; logger.error("msg", err);

const IS_DEV = import.meta.env.DEV;

const logger = {
  log:   IS_DEV ? console.log.bind(console)   : () => {},
  warn:  IS_DEV ? console.warn.bind(console)  : () => {},
  error: IS_DEV ? console.error.bind(console) : () => {},
  info:  IS_DEV ? console.info.bind(console)  : () => {},
};

export default logger;
