// Desliga rotinas agendadas no ambiente de teste (SAX_SEM_CRON avisa as rotinas que também rodam ao subir a API)
process.env.SAX_SEM_CRON = '1';
const Module = require('module');
const original = Module._load;
const nada = { schedule: () => ({ stop() {}, start() {} }), scheduleJob: () => ({ cancel() {} }), CronJob: function () { return { start() {}, stop() {} }; } };
Module._load = function (pedido, ...resto) {
  if (['node-cron', 'cron', 'node-schedule'].includes(pedido)) return nada;
  return original.call(this, pedido, ...resto);
};
