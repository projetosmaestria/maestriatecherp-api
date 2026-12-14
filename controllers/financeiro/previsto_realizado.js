const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const servico = require('../../services/financeiro/previsto_realizado');

/*
 * Financeiro > Previsto x realizado: só a parte HTTP (permissão, leitura da requisição e resposta). O cálculo fica em
 * services/financeiro/previsto_realizado.js.
 *
 *   GET /previsto_realizado/opcoes     cenários visíveis, centros de custo, empresas e parâmetros (169.02 ou 170.01)
 *   GET /previsto_realizado            o relatório (visão cenario/centros: 169.02; comparar: 170.01)
 *   GET /previsto_realizado/detalhes   títulos ou lançamentos de uma célula do realizado (a mesma permissão da visão)
 *
 * No desktop os relatórios não conferiam permissão; a 169 e a 170 existem na árvore (Financeiro > Movimentação).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação';
const PERMISSOES = {
	previsto: ['169.02', '169 - Previsão e Realização de Receitas e Despesas', 'Relatório', 'emitir o previsto x realizado'],
	comparar: ['170.01', '170 - Relatório Comparativo de Cenários', 'Acessar', 'comparar cenários'],
};

const negar = (res, chave) => {
	const [codigo, item, funcao, acao] = PERMISSOES[chave];
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${item} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
};

const tem = (req, chave) => helper.verificarPermissao(PERMISSOES[chave][0], req.userId);

async function acessoDe(req) {
	return { usuario: Number(req.userId) || 0, todos: helper.ehSupervisor(req.supervisor) || !!req.restrito, filiais: await filiais.permitidas(req) };
}

async function filtrosDe(req) {
	const sistema = await parametros.sistema().catch(() => ({}));
	return servico.lerFiltros(req.query, { somenteResultado: String(sistema.EXIBIR_CONTASRESULTADOCENARIO || '').toUpperCase() === 'S' });
}

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroPrevisto) return res.status(erro.status).json({ message: erro.message });
	console.error(`Previsto x realizado: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

module.exports.opcoes = async function (req, res) {
	try {
		const [previsto, comparar] = await Promise.all([tem(req, 'previsto'), tem(req, 'comparar')]);
		if (!previsto && !comparar) return negar(res, 'previsto');
		const [dados, sistema, empresa] = await Promise.all([
			servico.opcoes(req, await acessoDe(req)), parametros.sistema().catch(() => ({})), parametros.empresaDoLogin().catch(() => null),
		]);
		const filialLogin = empresa ? Number(empresa.filial) || 0 : 0;
		res.json({
			...dados,
			// Como o comparativo do desktop: com EXIGIR_EMPRESA, a visão por centro de custo abre na empresa do login
			filial_login: dados.empresas.some((e) => Number(e.filial) === filialLogin) ? filialLogin : 0,
			exigir_empresa: String(sistema.EXIGIR_EMPRESA || '').toUpperCase() === 'S',
			ano: new Date().getFullYear(),
			somente_resultado: String(sistema.EXIBIR_CONTASRESULTADOCENARIO || '').toUpperCase() === 'S',
			permissoes: { previsto, comparar },
			limites: { cenarios: servico.MAX_CENARIOS, centros: servico.MAX_CENTROS },
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do previsto x realizado');
	}
};

module.exports.index = async function (req, res) {
	try {
		const f = await filtrosDe(req);
		const chave = f.visao === 'comparar' ? 'comparar' : 'previsto';
		if (!await tem(req, chave)) return negar(res, chave);
		res.json(await servico.calcular(req, f, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'calcular o previsto x realizado');
	}
};

module.exports.detalhes = async function (req, res) {
	try {
		const f = await filtrosDe(req);
		const chave = f.visao === 'comparar' ? 'comparar' : 'previsto';
		if (!await tem(req, chave)) return negar(res, chave);
		const conta = Number(req.query.conta) || 0;
		if (!conta) return res.status(422).json({ message: 'Escolha a conta do plano financeiro.' });
		res.json(await servico.detalhes(req, f, await acessoDe(req), {
			coluna: String(req.query.coluna || ''), conta, mes: Number(req.query.mes) || 0, limit: req.query.limit, offset: req.query.offset,
		}));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lançamentos do realizado');
	}
};

module.exports.PERMISSOES = PERMISSOES;
