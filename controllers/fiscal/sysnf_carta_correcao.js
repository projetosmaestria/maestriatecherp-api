const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const faturamentos = require('../financeiro/faturamento_acoes');
const carta = require('../../services/fiscal/sysnf/carta_correcao');
const impressao = require('../../services/fiscal/sysnf/carta_correcao_pdf');
const { comuns } = require('./sysnf_nfse');

/*
 * Fiscal > Carta de correção da NF-e pela chave de acesso (rotas /sysnf/carta_correcao) e as cartas da nota que está no SAX
 * (GET /sysnf/nfe/:id/cce e /cce/pdf). Permissão 033.20 e só as empresas liberadas. Regras em services/fiscal/sysnf/carta_correcao.js.
 */
const ROTULOS = { chave: 'Chave de acesso', numero: 'Número', serie: 'Série', sequencia: 'Sequência', protocolo: 'Protocolo', ambiente: 'Ambiente', correcao: 'Correção' };

const permitido = async (req, res, acao) => (await helper.verificarPermissao(comuns.PERMISSAO.codigo, req.userId)) || comuns.negar(res, acao);
const condicao = (req) => filiais.condicao(req, 'FILIAL');

/** Nota que está no SAX: o código para abri-la, ou o aviso quando o usuário não a enxerga. */
async function notaParaTela(req, nota) {
	if (await faturamentos.visivel(req, nota.codigo)) return { codigo: helper.verificarCodificarPk(nota.codigo), numero: nota.numero, visivel: true };
	return { codigo: null, numero: nota.numero, visivel: false };
}

async function enviarPdf(res, dados) {
	const r = await impressao.pdf(dados);
	res.setHeader('Content-Type', 'application/pdf');
	res.setHeader('Content-Disposition', `inline; filename="${r.nome}"`);
	res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
	return res.send(r.buffer);
}

exports.disponivel = async (req, res) => {
	try { return res.json({ disponivel: await carta.disponivel(await condicao(req)) }); } catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/carta_correcao/disponivel'); }
};

exports.conferir = async (req, res) => {
	try {
		if (!(await permitido(req, res, 'enviar carta de correção'))) return null;
		const r = await carta.conferir(req.query.chave, { condicao: await condicao(req) });
		return res.json(r.nota ? { ...r, nota: await notaParaTela(req, r.nota) } : r);
	} catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/carta_correcao'); }
};

exports.enviar = async (req, res) => {
	try {
		if (!(await permitido(req, res, 'enviar carta de correção'))) return null;
		const { chave, correcao } = req.body || {};
		const r = await carta.enviar(chave, correcao, { condicao: await condicao(req) });
		await auditoria.registrar(req, {
			tabela: 'carta_correcao', entidade: 'Carta de correção pela chave (SysNF)', registroId: r.chave, acao: 'I', antes: null, rotulos: ROTULOS,
			depois: { chave: r.chave, numero: r.numero, serie: r.serie, sequencia: r.sequencia, protocolo: r.protocolo, ambiente: r.ambiente, correcao: r.correcao },
			descricao: `Carta de correção ${r.sequencia} da NF-e ${r.numero}, série ${r.serie} (empresa ${r.filial}), que não está no MaestriaTech`,
		});
		return res.status(201).json(r);
	} catch (e) { return comuns.responderErro(res, e, 'POST /sysnf/carta_correcao'); }
};

exports.pdf = async (req, res) => {
	try {
		if (!(await permitido(req, res, 'imprimir carta de correção'))) return null;
		const r = await carta.imprimirPelaChave(req.query.chave, req.query.sequencia, { condicao: await condicao(req) });
		if (r.nota) return res.status(409).json({ message: 'Esta nota está no MaestriaTech: imprima a carta de correção pela própria nota.', codigo: 'nota_no_sax' });
		return await enviarPdf(res, r);
	} catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/carta_correcao/pdf'); }
};

exports.daNota = async (req, res) => {
	try {
		const codigo = await comuns.faturamentoDaRequisicao(req, res, 'ver as cartas de correção da NF-e');
		if (!codigo) return null;
		return res.json(await carta.daNota(codigo));
	} catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/nfe/cce'); }
};

exports.pdfDaNota = async (req, res) => {
	try {
		const codigo = await comuns.faturamentoDaRequisicao(req, res, 'imprimir a carta de correção da NF-e');
		if (!codigo) return null;
		return await enviarPdf(res, await carta.imprimirDaNota(codigo, req.query.sequencia));
	} catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/nfe/cce/pdf'); }
};
