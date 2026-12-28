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
const notaXml = require('./nota_xml');
const notaEmail = require('./nota_email');
const sefazSituacao = require('./sefaz_situacao');
const cartaCorrecao = require('./carta_correcao');
const mdfe = require('./mdfe');
const mdfeEventos = require('./mdfe_eventos');
const mdfeRecuperar = require('./mdfe_recuperar');
const mdfeAbertos = require('./mdfe_abertos');
const dce = require('./dce');

/*
 * Integração com o SysNF (serviço REST fiscal): NFS-e, NFC-e, NF-e, CT-e e MDF-e. Configuração por empresa em empresas.SYSNF_*
 * (parametros.js), cadastro do emitente no SysNF (emitente.js), cliente HTTP (cliente.js) e, por documento, emissão,
 * consulta e cancelamento (nfse.js; nfe.js serve a NF-e e a NFC-e, com o corpo montado em nfe_payload.js;
 * cte.js serve o CT-e, com o corpo em cte_payload.js, cte_eventos.js o cancelamento e a carta de correção,
 * cte_xml.js a recuperação do XML autorizado e cte_email.js o envio por e-mail; nota_xml.js e nota_email.js fazem o mesmo
 * para a NF-e, a NFC-e e a NFS-e; sefaz_situacao.js consulta se a SEFAZ está no ar; carta_correcao.js serve a carta pela chave e o histórico das cartas; mdfe.js serve o MDF-e, com o corpo em
 * mdfe_payload.js mdfe_eventos.js para encerrar e cancelar,
 * mdfe_recuperar.js a recuperação do XML e mdfe_abertos.js os que ainda não foram encerrados;
 * dce.js a declaração de conteúdo do faturamento, com o corpo em dce_payload.js).
 */
module.exports = { ...constantes, parametros, emitente, cliente, nfse, nfe: notas.nfe, nfce: notas.nfce, cte, cteEventos, cteXml, cteEmail, notaXml, notaEmail, sefazSituacao, cartaCorrecao, mdfe, mdfeEventos, mdfeRecuperar, mdfeAbertos, dce, ErroSysnf: cliente.ErroSysnf, ErroDocumento: erros.ErroDocumento };
