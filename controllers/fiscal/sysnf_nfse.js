const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const faturamentos = require('../financeiro/faturamento_acoes');
const sysnf = require('../../services/fiscal/sysnf');

/*
 * Fiscal > NFS-e pelo SysNF: só a parte HTTP (permissão, faturamento visível ao usuário, auditoria e resposta). Regras em
 * services/fiscal/sysnf/nfse.js. Rotas /sysnf/nfse/:id/... (routes/fiscal/sysnf.js). O :id é o código do faturamento (cad_nf),
 * codificado como nas demais rotas de faturamento.
 *
 * Permissão 033.20 (Faturamento > Nota Fiscal Eletrônica), a mesma da NF-e. Faturamento que o usuário não enxerga
 * (empresa não liberada, outro vendedor...) responde 404.
 */

const PERMISSAO = { codigo: '033.20', nome: 'Nota Fiscal Eletrônica (NF-e)' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const ROTULOS = { situacao: 'Situação da NFS-e', numero_nfse: 'Número da NFS-e', numero_rps: 'Número do RPS', ambiente: 'Ambiente' };

function negar(res, acao) {
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSAO.nome} (${PERMISSAO.codigo})</small>`,
		permissao: PERMISSAO.codigo,
	});
	return null;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof sysnf.ErroDocumento || erro instanceof sysnf.parametros.ErroParametros || erro instanceof sysnf.ErroSysnf) {
		const status = Number(erro.status) >= 400 && Number(erro.status) < 600 ? Number(erro.status) : 502;
		const corpo = { message: erro.message };
		if (erro.situacao) corpo.situacao = erro.situacao;
		if (erro.codigo) corpo.codigo = erro.codigo;
		if (erro.erros && erro.erros.length) corpo.erros = erro.erros.map((e) => (typeof e === 'string' ? e : [e && e.codigo, e && (e.descricao || e.correcao)].filter(Boolean).join(' ') || String(e)));
		return res.status(status).json(corpo);
	}
	console.error(`Erro em ${contexto}:`, erro && erro.message);
	return res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
}

/** Faturamento da URL se o usuário tem a permissão e o enxerga; senão já respondeu (403/404/422) e devolve null. */
async function faturamentoDaRequisicao(req, res, acao) {
	if (!(await helper.verificarPermissao(PERMISSAO.codigo, req.userId))) return negar(res, acao);
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	if (!Number.isInteger(codigo) || codigo <= 0) { res.status(422).json({ message: 'Faturamento inválido.' }); return null; }
	if (!(await faturamentos.visivel(req, codigo))) { res.status(404).json({ message: 'Faturamento não encontrado.' }); return null; }
	return codigo;
}

async function auditar(req, codigo, antes, depois, descricao) {
	await auditoria.registrar(req, { tabela: 'cad_nf', entidade: 'NFS-e (SysNF)', registroId: codigo, acao: 'A', antes, depois, rotulos: ROTULOS, descricao });
}

exports.previa = async (req, res) => {
	try {
		const codigo = await faturamentoDaRequisicao(req, res, 'conferir a NFS-e');
		if (!codigo) return null;
		return res.json(await sysnf.nfse.previa(codigo));
	} catch (e) { return responderErro(res, e, 'GET /sysnf/nfse/previa'); }
};

exports.emitir = async (req, res) => {
	try {
		const codigo = await faturamentoDaRequisicao(req, res, 'emitir a NFS-e');
		if (!codigo) return null;
		const r = await sysnf.nfse.emitir(codigo);
		await auditar(req, codigo, { situacao: 'não emitida' }, { situacao: 'autorizada', numero_nfse: r.numero_nfse, numero_rps: r.numero_rps, ambiente: r.ambiente }, `NFS-e ${r.numero_nfse} emitida pelo SysNF (faturamento ${codigo})`);
		return res.status(201).json(r);
	} catch (e) { return responderErro(res, e, 'POST /sysnf/nfse/emitir'); }
};

exports.consultar = async (req, res) => {
	try {
		const codigo = await faturamentoDaRequisicao(req, res, 'consultar a NFS-e');
		if (!codigo) return null;
		const r = await sysnf.nfse.consultar(codigo);
		if (r.atualizado) await auditar(req, codigo, {}, { situacao: r.situacao, numero_nfse: r.numero_nfse }, `NFS-e do faturamento ${codigo} atualizada pela consulta ao SysNF (${r.mensagem})`);
		return res.json(r);
	} catch (e) { return responderErro(res, e, 'POST /sysnf/nfse/consultar'); }
};

exports.cancelar = async (req, res) => {
	try {
		const codigo = await faturamentoDaRequisicao(req, res, 'cancelar a NFS-e');
		if (!codigo) return null;
		const c = req.body || {};
		const r = await sysnf.nfse.cancelar(codigo, { motivo: c.motivo, justificativa: c.justificativa });
		await auditar(req, codigo, { situacao: 'autorizada' }, { situacao: 'cancelada' }, `NFS-e do faturamento ${codigo} cancelada pelo SysNF (motivo ${Number(c.motivo) || 1})`);
		return res.json(r);
	} catch (e) { return responderErro(res, e, 'POST /sysnf/nfse/cancelar'); }
};

exports.danfse = async (req, res) => {
	try {
		const codigo = await faturamentoDaRequisicao(req, res, 'imprimir a NFS-e');
		if (!codigo) return null;
		const r = await sysnf.nfse.danfse(codigo, { origem: req.query.origem });
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', `inline; filename="${r.nome}"`);
		res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-DANFSE-Origem');
		if (r.origem) res.setHeader('X-DANFSE-Origem', r.origem);
		return res.send(r.buffer);
	} catch (e) { return responderErro(res, e, 'GET /sysnf/nfse/danfse'); }
};

/** Partes comuns aos controllers de documento do SysNF (NFS-e, NFC-e e NF-e): permissão, erro, faturamento da URL. */
exports.comuns = { PERMISSAO, negar, responderErro, faturamentoDaRequisicao };
