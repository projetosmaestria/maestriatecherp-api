const parametros = require('./parametros');
const emitente = require('./emitente');
const cliente = require('./cliente');
const constantes = require('./constantes');
const erros = require('./erros');
const nfse = require('./nfse');
const notas = require('./nfe');
const cte = require('./cte');
const cteEventos = require('./cte_eventos');
const cteXml = require('./cte_xml');
const cteEmail = require('./cte_email');

/*
 * Integração com o SysNF (serviço REST fiscal): NFS-e, NFC-e, NF-e e CT-e. Configuração por empresa em empresas.SYSNF_*
 * (parametros.js), cadastro do emitente no SysNF (emitente.js), cliente HTTP (cliente.js) e, por documento, emissão,
 * consulta e cancelamento (nfse.js; nfe.js serve a NF-e e a NFC-e, com o corpo montado em nfe_payload.js;
 * cte.js serve o CT-e, com o corpo em cte_payload.js, cte_eventos.js o cancelamento e a carta de correção,
 * cte_xml.js a recuperação do XML autorizado e cte_email.js o envio por e-mail).
 */
module.exports = { ...constantes, parametros, emitente, cliente, nfse, nfe: notas.nfe, nfce: notas.nfce, cte, cteEventos, cteXml, cteEmail, ErroSysnf: cliente.ErroSysnf, ErroDocumento: erros.ErroDocumento };
