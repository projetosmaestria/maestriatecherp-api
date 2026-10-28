// Desliga rotinas agendadas no ambiente de teste
const Module = require('module');
const original = Module._load;
const nada = { schedule: () => ({ stop() {}, start() {} }), scheduleJob: () => ({ cancel() {} }), CronJob: function () { return { start() {}, stop() {} }; } };
Module._load = function (pedido, ...resto) {
  if (['node-cron', 'cron', 'node-schedule'].includes(pedido)) return nada;
  return original.call(this, pedido, ...resto);
};
