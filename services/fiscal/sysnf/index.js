const parametros = require('./parametros');
const emitente = require('./emitente');
const cliente = require('./cliente');
const constantes = require('./constantes');
const erros = require('./erros');
const nfse = require('./nfse');
const notas = require('./nfe');
const cte = require('./cte');

/*
 * Integração com o SysNF (serviço REST fiscal): NFS-e, NFC-e, NF-e e CT-e. Configuração por empresa em empresas.SYSNF_*
 * (parametros.js), cadastro do emitente no SysNF (emitente.js), cliente HTTP (cliente.js) e, por documento, emissão,
 * consulta e cancelamento (nfse.js; nfe.js serve a NF-e e a NFC-e, com o corpo montado em nfe_payload.js;
 * cte.js serve o CT-e, com o corpo em cte_payload.js).
 */
module.exports = { ...constantes, parametros, emitente, cliente, nfse, nfe: notas.nfe, nfce: notas.nfce, cte, ErroSysnf: cliente.ErroSysnf, ErroDocumento: erros.ErroDocumento };
