const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const certificado = require('./certificado');
const configuracao = require('./configuracao');
const { PRAZOS } = require('./constantes');

/*
 * Avisos no sino (utils/notificacao.js):
 *   - prazos da manifestação das NF-e das empresas processadas pela web (decisão 8): ciência vencendo em 5 dias (C5) e
 *     conclusiva vencendo em 15 e 5 dias (N15/N5) — para quem tem 1043.03 (Manifestar) e a empresa liberada, mais os
 *     supervisores; cada aviso uma vez por documento (nfe_destinadas.AVISOS_PRAZO);
 *   - vencimento do certificado digital em 30, 15 e 5 dias (dfe_configuracao.AVISO_VENCIMENTO) — para quem tem 1043.06
 *     e a empresa liberada, mais os supervisores.
 * Rodam uma vez por dia pela rotina (cron.js). Falhas só vão para o console.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const TELA = 'sales/received_documents';
const TELA_CERTIFICADO = 'sales/received_documents/configuracao';

async function destinatarios(permissao, empresa) {
	const linhas = await b.consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${PUB()}.cad_vend v
		WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
		  AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${PRI()}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :perm)
		    AND EXISTS (SELECT 1 FROM ${PRI()}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { perm: permissao, empresa: Number(empresa) });
	return linhas.map((l) => Number(l.usuario));
}

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const TEXTOS = {
	C5: (p) => `ciência vence em ${p.dias_ciencia} dia(s) (${dataBr(p.ciencia_ate)})`,
	N15: (p) => `manifestação conclusiva vence em ${p.dias_conclusiva} dia(s) (${dataBr(p.conclusiva_ate)})`,
	N5: (p) => `manifestação conclusiva vence em ${p.dias_conclusiva} dia(s) (${dataBr(p.conclusiva_ate)})`,
};

/** Avisos de prazo de uma empresa. Devolve a quantidade de documentos avisados. */
async function avisarPrazos(c, { agora = new Date(), criar = null } = {}) {
	const notificacao = criar ? { criar } : require('../../../utils/notificacao');
	const dias = Math.max(PRAZOS.conclusivaDiasAntes, c.prazoConclusivaDias || 0) + 5;
	const linhas = await b.consultar(`SELECT ID, CHAVE_NFE, NOME, VALOR_NFE, SITUACAO_MANIFESTO, SITUACAO_NFE, DATA_AUTORIZACAO, DATA_CONSULTA, DATA_EMISSAO, AVISOS_PRAZO
		FROM ${PRI()}.nfe_destinadas WHERE EMPRESA = :f AND TIPO_NFE = 'NFE' AND SITUACAO_MANIFESTO IN (0, 2) AND IFNULL(SITUACAO_NFE, 'A') NOT IN ('C', 'D')
		AND DATA_EMISSAO >= DATE_SUB(CURDATE(), INTERVAL ${dias} DAY)`, { f: c.filial });
	const avisar = [];
	for (const l of linhas) {
		const doc = { tipo: 'NFE', situacao_manifesto: l.SITUACAO_MANIFESTO, situacao: l.SITUACAO_NFE || 'A', autorizacao: l.DATA_AUTORIZACAO, data_consulta: l.DATA_CONSULTA, emissao: l.DATA_EMISSAO };
		const novos = regras.avisosDevidos(doc, c, agora, l.AVISOS_PRAZO);
		if (novos.length) avisar.push({ l, novos, p: regras.prazos(doc, c, agora) });
	}
	if (!avisar.length) return 0;
	const usuarios = await destinatarios('1043.03', c.filial);
	const lista = avisar.slice(0, 15).map((a) => `- NF-e ${String(a.l.CHAVE_NFE).slice(25, 34).replace(/^0+/, '')} de ${a.l.NOME}: ${TEXTOS[a.novos[a.novos.length - 1]](a.p)}`).join('\n');
	for (const u of usuarios) {
		await notificacao.criar(u, {
			tipo: 'DFE_PRAZO', titulo: `Manifestação: ${avisar.length} NF-e com prazo vencendo (empresa ${c.filial})`, link: `${TELA}?empresa=${c.filial}&manifesto=pendentes`,
			registroTabela: 'nfe_destinadas', registroId: String(avisar[0].l.ID),
			mensagem: `NF-e recebidas pela empresa ${c.filial} - ${c.nome} com prazo de manifestação vencendo (Vendas > Documentos fiscais recebidos):\n${lista}${avisar.length > 15 ? `\n... e mais ${avisar.length - 15}` : ''}`,
		});
	}
	for (const a of avisar) {
		const todos = [...new Set([...String(a.l.AVISOS_PRAZO || '').split(',').filter(Boolean), ...a.novos])].join(',').slice(0, 30);
		await b.executar(`UPDATE ${PRI()}.nfe_destinadas SET AVISOS_PRAZO = :a WHERE ID = :id`, { a: todos, id: a.l.ID });
	}
	return avisar.length;
}

/** Faixa de aviso do certificado ('30', '15', '5' ou '' fora delas). */
function faixaVencimento(dias) {
	if (dias === null || dias === undefined) return '';
	const faixa = [...PRAZOS.avisoCertificado].sort((x, y) => x - y).find((f) => dias <= f);
	return faixa === undefined ? '' : String(faixa);
}

/** Aviso de vencimento do certificado (uma vez por faixa). true quando avisou. */
async function avisarCertificado(c, { agora = new Date(), criar = null } = {}) {
	if (!c.certificado || !c.certificado.validade) return false;
	const dias = certificado.diasParaVencer(c.certificado.validade, agora);
	const faixa = faixaVencimento(dias);
	if (!faixa || (c.avisoVencimento && Number(c.avisoVencimento) <= Number(faixa))) return false;
	const notificacao = criar ? { criar } : require('../../../utils/notificacao');
	const texto = dias < 0 ? 'venceu' : `vence em ${dias} dia(s)`;
	for (const u of await destinatarios('1043.06', c.filial)) {
		await notificacao.criar(u, {
			tipo: 'DFE_CERTIFICADO', titulo: `Certificado digital da empresa ${c.filial} ${texto}`, link: `${TELA_CERTIFICADO}?empresa=${c.filial}`,
			registroTabela: 'dfe_configuracao', registroId: String(c.filial),
			mensagem: `O certificado digital A1 da empresa ${c.filial} - ${c.nome} (${c.certificado.titular}) ${texto} (${dataBr(configuracao.paraBanco(c.certificado.validade))}). Sem ele, a busca e a manifestação dos documentos fiscais recebidos param. Envie o novo certificado em Vendas > Documentos fiscais recebidos > Certificado digital.`,
		});
	}
	await configuracao.gravarAvisoVencimento(c.filial, faixa);
	return true;
}

module.exports = { avisarPrazos, avisarCertificado, faixaVencimento, destinatarios };
