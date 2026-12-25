const auditoria = require('../../utils/auditoria');
const { dce } = require('../../services/fiscal/sysnf');
const { comuns } = require('./sysnf_nfse');

/*
 * Fiscal > DC-e (Declaração de Conteúdo eletrônica) de um faturamento pelo SysNF: só a parte HTTP. Regras em
 * services/fiscal/sysnf/dce.js; rotas /sysnf/dce/:id/... (routes/fiscal/sysnf.js), com o :id do faturamento como nas demais.
 * Permissão 033.20 (Nota Fiscal Eletrônica), a mesma da NF-e.
 */

const ROTULOS = { situacao: 'Situação', chave_acesso: 'Chave de acesso', protocolo: 'Protocolo', ambiente: 'Ambiente', justificativa: 'Justificativa' };

/** Envolve a ação: permissão, faturamento visível e resposta de erro. */
const rota = (acao, contexto, executar) => async (req, res) => {
	try {
		const codigo = await comuns.faturamentoDaRequisicao(req, res, acao);
		return codigo ? await executar(req, res, codigo) : null;
	} catch (e) { return comuns.responderErro(res, e, contexto); }
};
const auditar = (req, codigo, antes, depois, descricao) => auditoria.registrar(req, {
	tabela: 'cad_nf', entidade: 'DC-e (SysNF)', registroId: codigo, acao: 'A', antes, depois, rotulos: ROTULOS, descricao,
});
function arquivo(res, r, tipo, disposicao) {
	res.setHeader('Content-Type', tipo);
	res.setHeader('Content-Disposition', `${disposicao}; filename="${r.nome}"`);
	res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
	return res.send(r.buffer);
}

exports.situacao = rota('ver a DC-e', 'GET /sysnf/dce/situacao', async (req, res, codigo) => res.json(await dce.situacao(codigo)));
exports.previa = rota('conferir a DC-e', 'GET /sysnf/dce/previa', async (req, res, codigo) => res.json(await dce.previa(codigo)));
exports.emitir = rota('transmitir a DC-e', 'POST /sysnf/dce/emitir', async (req, res, codigo) => {
	const r = await dce.emitir(codigo);
	await auditar(req, codigo, { situacao: 'não transmitida' }, { situacao: 'autorizada', chave_acesso: r.chave_acesso, protocolo: r.protocolo, ambiente: r.ambiente }, `DC-e do faturamento ${codigo} transmitida pelo SysNF`);
	return res.status(201).json(r);
});
exports.consultar = rota('consultar a DC-e', 'POST /sysnf/dce/consultar', async (req, res, codigo) => {
	const r = await dce.consultar(codigo);
	if (r.atualizado) await auditar(req, codigo, {}, { situacao: dce.SITUACOES[r.situacao], chave_acesso: r.chave_acesso, protocolo: r.protocolo }, `DC-e do faturamento ${codigo} atualizada pela consulta à SEFAZ`);
	return res.json(r);
});
exports.cancelar = rota('cancelar a DC-e', 'POST /sysnf/dce/cancelar', async (req, res, codigo) => {
	const { justificativa } = req.body || {};
	const r = await dce.cancelar(codigo, { justificativa });
	await auditar(req, codigo, { situacao: 'autorizada' }, { situacao: 'cancelada', chave_acesso: r.chave_acesso, protocolo: r.protocolo, justificativa }, `DC-e do faturamento ${codigo} cancelada pelo SysNF`);
	return res.json(r);
});
exports.dace = rota('imprimir o DACE', 'GET /sysnf/dce/pdf', async (req, res, codigo) => arquivo(res, await dce.dace(codigo), 'application/pdf', 'inline'));
exports.xml = rota('baixar o XML da DC-e', 'GET /sysnf/dce/xml', async (req, res, codigo) => arquivo(res, await dce.xml(codigo), 'application/xml; charset=utf-8', 'attachment'));
