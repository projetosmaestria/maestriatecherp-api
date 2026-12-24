const helper = require('../../utils/helper.util');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const alteracoes = require('../../services/geral/regra_alteracao');

/*
 * Simulação, vigência e aprovação das regras de imposto, para todas as telas de regra (services/geral/regra_alteracao).
 * A permissão é a da tela da regra: consultar (.01) para ver as alterações; nova (.02) ou alterar (.03) para simular.
 *
 *   POST /regra_imposto/:imposto/simular         { codigo, regra, filtros: { inicio, fim, transacao, filial } }
 *   GET  /regra_imposto/:imposto/alteracoes      pendentes e últimas, com o que a tela precisa saber para salvar
 *   POST /regra_imposto/alteracao/:id/aprovar    supervisor
 *   POST /regra_imposto/alteracao/:id/recusar    supervisor, { motivo }
 *   POST /regra_imposto/alteracao/:id/cancelar   quem programou ou supervisor
 */

const FUNCOES = { '01': 'consultar as regras', '02': 'cadastrar regras', '03': 'alterar regras' };

async function permitido(req, res, def, funcao) {
	const codigo = `${def.permissao}.${funcao}`;
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${FUNCOES[funcao]} (${def.titulo}).<br><br><b>Solicite a um supervisor a liberação da permissão ${codigo} em Colaboradores &gt; Permissões de Acesso.</b>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	console.error(`Regras de imposto: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

function imposto(req, res) {
	const def = alteracoes.definicao(req.params.imposto);
	if (!def) res.status(404).json({ message: 'Regra de imposto não encontrada.' });
	return def;
}

module.exports.simular = async function (req, res) {
	const def = imposto(req, res);
	if (!def) return;
	const { codigo, regra, filtros } = req.body || {};
	const id = codigo ? Number(helper.verificarDecodificarPk(codigo)) || 0 : 0;
	if (codigo && !id) return res.status(404).json({ message: 'Regra não encontrada.' });
	if (!await permitido(req, res, def, id ? '03' : '02')) return;
	try {
		res.json(await alteracoes.simular(req, def.chave, id, regra, filtros || {}));
	} catch (erro) {
		responderErro(res, erro, 'simular a regra');
	}
};

module.exports.alteracoes = async function (req, res) {
	const def = imposto(req, res);
	if (!def || !await permitido(req, res, def, '01')) return;
	try {
		res.json(await alteracoes.listar(req, def.chave, { regra: Number(helper.verificarDecodificarPk(req.query.regra || 0)) || 0, limite: req.query.limit }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as alterações programadas');
	}
};

const acao = (nome, contexto) => async function (req, res) {
	try {
		const alteracao = await alteracoes.buscar(req.params.id);
		const def = alteracoes.definicao(alteracao.imposto);
		if (!def) return res.status(404).json({ message: 'Regra de imposto não encontrada.' });
		if (!await permitido(req, res, def, '01')) return;
		res.json(await alteracoes[nome](req, alteracao, (req.body || {}).motivo));
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};
module.exports.aprovar = acao('aprovar', 'aprovar a alteração');
module.exports.recusar = acao('recusar', 'recusar a alteração');
module.exports.cancelar = acao('cancelar', 'cancelar a alteração');
