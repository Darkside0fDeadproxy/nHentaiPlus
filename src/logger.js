const { C, LEVEL_COLORS } = require('./config');

function log(level, message) {
  const now = new Date();
  const time = now.toTimeString().slice(0, 8);
  const color = LEVEL_COLORS[level] || C.reset;
  const tag = `[${level}]`.padEnd(8);
  console.log(`${C.gray}[${time}]${C.reset} ${color}${tag}${C.reset} ${message}`);
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

module.exports = { log, sleep };