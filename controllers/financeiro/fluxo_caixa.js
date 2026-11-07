const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const fluxo = require('../../services/financeiro/fluxo_caixa');

/*
 * Financeiro > Movimento de contas > Fluxo de caixa (TForm_FluxoCaixa do desktop). Só leitura; regras em
 * services/financeiro/fluxo_caixa.js.
 *
 *   GET /fluxo_caixa/opcoes      empresas liberadas (nome pelo parâmetro EXIBIR_NOME_FILIAL, como o desktop)
 *   GET /fluxo_caixa             contas, atrasados, dias, totais e saldo acumulado
 *   GET /fluxo_caixa/detalhes    registros de uma célula (coluna + data ou atrasados=S), com os mesmos filtros
 *
 * Permissão 150.01 (Aba Financeiro > Movimentação > 150 - Fluxo de caixa). Quem não é supervisor vê só as empresas
 * liberadas (Colaboradores > Liberação de filial) e as contas liberadas (Contas do colaborador), como o desktop.
 */

const PERMISSAO = '150.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; 150 - Fluxo de caixa';

function hojeLocal() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function liberado(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para consultar o fluxo de caixa.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>` });
	return false;
}

async function filtrosDaRequisicao(req) {
	return fluxo.lerFiltros(req.query || {}, { hoje: hojeLocal(), filiaisLiberadas: await filiais.permitidas(req) });
}

function responderErro(res, erro, contexto) {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
	console.error(`Erro em fluxo_caixa (${contexto}):`, erro);
	return res.status(500).json({ message: 'Erro ao montar o fluxo de caixa.' });
}

module.exports.opcoes = async function (req, res) {
	try {
		if (!(await liberado(req, res))) return;
		const lista = await filiais.permitidas(req);
		let exibir = 'Z';
		try {
			const [p] = await principal.query(`SELECT EXIBIR_NOME_FILIAL e FROM ${bancoEmpresa.banco('principal')}.parametros LIMIT 1`, { type: QueryTypes.SELECT });
			if (p && ['R', 'F', 'Z'].includes(String(p.e || '').toUpperCase())) exibir = String(p.e).toUpperCase();
		} catch (e) { /* base sem a coluna: nome reduzido, como o desktop */ }
		const coluna = { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA', Z: 'NOME_REDUZ' }[exibir];
		const filtro = lista === null ? '' : ` AND FILIAL IN (${lista.length ? lista.join(',') : '-1'})`;
		const empresas = await principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
			FROM ${bancoEmpresa.banco('principal')}.empresas WHERE COALESCE(ATIVO, 'S') = 'S'${filtro} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
		res.json({ empresas, todas_liberadas: lista === null, hoje: hojeLocal() });
	} catch (erro) {
		responderErro(res, erro, 'opcoes');
	}
};

module.exports.consultar = async function (req, res) {
	try {
		if (!(await liberado(req, res))) return;
		const f = await filtrosDaRequisicao(req);
		res.json(await fluxo.calcular(f, await contasAcesso.condicao(req, 'c.CODIGO')));
	} catch (erro) {
		responderErro(res, erro, 'consultar');
	}
};

module.exports.detalhes = async function (req, res) {
	try {
		if (!(await liberado(req, res))) return;
		const f = await filtrosDaRequisicao(req);
		const q = req.query || {};
		const linhas = await fluxo.detalhar(f, String(q.coluna || ''), { data: q.data, atrasados: q.atrasados === 'S' },
			await contasAcesso.condicao(req, 'c.CODIGO'));
		res.json({ coluna: q.coluna, modo: f.modo, total: linhas.length, valor: Math.round(linhas.reduce((s, l) => s + (Number(l.valor) || 0), 0) * 100) / 100, linhas });
	} catch (erro) {
		responderErro(res, erro, 'detalhes');
	}
};
