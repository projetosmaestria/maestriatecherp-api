const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const modulosCliente = require('../../utils/modulos_cliente');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const b = require('../../services/financeiro/baixa/banco');
const lancamento = require('../../services/financeiro/lancamento_conta');

/*
 * Financeiro > Movimento de contas > Novo lançamento (CADMOVCONTAS.pas): só a parte HTTP (permissões, contas liberadas,
 * resposta e auditoria). As regras ficam em services/financeiro/lancamento_conta/.
 * Todas as rotas exigem a 120.02 (a do menu do desktop); o conteúdo do lançamento pode exigir também a 120.11 (data
 * diferente de hoje), a 120.06 (já conciliado) e a 120.12 (conciliado em mês anterior).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de contas &gt; 120 - Conciliação / Lançamentos';
const FUNCOES = {
	'120.02': ['fazer lançamentos em conta', 'Novo'],
	'120.06': ['conciliar', 'Conciliar'],
	'120.11': ['lançar em data diferente de hoje', 'Altera data da Conciliação/Lançamento ao incluir'],
	'120.12': ['conciliar em meses anteriores ao atual', 'Permitir conciliação em meses anteriores ao atual'],
};

const LOG = {
	tabela: 'mv_conta', entidade: 'Lançamento de conta',
	rotulos: { conta: 'Conta', tipo: 'Tipo', valor: 'Valor', data: 'Data', competencia: 'Competência', plano: 'Plano financeiro', centro: 'Centro de custo', projeto: 'Projeto', atividade: 'Atividade', historico: 'Histórico', conciliado: 'Conciliado' },
};

function avisoPermissao(codigo) {
	const [acao, funcao] = FUNCOES[codigo] || ['fazer esta ação', codigo];
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof lancamento.ErroLancamento) {
		const detalhes = erro.detalhes || {};
		const message = erro.status === 403 && detalhes.permissao ? avisoPermissao(detalhes.permissao) : erro.message;
		return res.status(erro.status).json({ ...detalhes, message });
	}
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Novo lançamento de conta: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

/** Embrulha cada rota: confere a 120.02 e responde o erro padronizado. */
const rota = (contexto, fn) => async (req, res) => {
	try {
		if (!(await helper.verificarPermissao('120.02', req.userId))) {
			return res.status(403).json({ message: avisoPermissao('120.02'), permissao: '120.02' });
		}
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** As permissões que mudam a tela e a gravação. */
async function permissoesDo(req) {
	const [alterarData, conciliar, mesesAnteriores] = await Promise.all(
		['120.11', '120.06', '120.12'].map((c) => helper.verificarPermissao(c, req.userId)),
	);
	return { alterarData: !!alterarData, conciliar: !!conciliar, mesesAnteriores: !!mesesAnteriores };
}

const projetosAtivos = () => modulosCliente.ativo('projeto').catch(() => false);
const visivelPara = (req) => (c) => contasAcesso.visivel(req, c);
const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;

/** GET /lancamento_conta/opcoes — hoje, competência, limites, permissões da tela e módulo de projetos. */
module.exports.opcoes = rota('carregar a tela de lançamento', async (req, res) => {
	const [permissoes, projetos] = await Promise.all([permissoesDo(req), projetosAtivos()]);
	res.json(lancamento.opcoes({ permissoes, projetos }));
});

/** GET /lancamento_conta/contas?texto=&offset=&limit= — contas que podem receber o lançamento. */
module.exports.contas = rota('buscar as contas', async (req, res) => {
	const { texto, offset, limit } = req.query;
	res.json(await lancamento.buscarContas({ texto, offset, limit, condicao: await contasAcesso.condicaoCompleta(req, 'c') }));
});

/** GET /lancamento_conta/contas/:codigo — uma conta com os saldos (404 fora das liberadas). */
module.exports.conta = rota('carregar a conta', async (req, res) => {
	const c = await lancamento.lerConta(codigoDe(req.params.codigo), { visivel: visivelPara(req) });
	if (!c) return res.status(404).json({ message: 'Conta movimento não encontrada ou não liberada para você.' });
	res.json(c);
});

/** GET /lancamento_conta/historicos?texto=&offset=&limit= — históricos padrão. */
module.exports.historicos = rota('buscar os históricos', async (req, res) => {
	const { texto, offset, limit } = req.query;
	res.json(await lancamento.buscarHistoricos({ texto, offset, limit }));
});

const nome = (x) => (x ? `${x.codigo} - ${x.nome}` : '');

/**
 * POST /lancamento_conta — { conta, tipo (C|D), valor, data, competencia?, plano, centro?, projeto?, atividade?, historico?, conciliar? }.
 * 201 { message, id, ..., conta (com os saldos novos) }; 403 { message, permissao }; 422 { message, erros }.
 */
module.exports.lancar = rota('gravar o lançamento', async (req, res) => {
	const [permissoes, projetos] = await Promise.all([permissoesDo(req), projetosAtivos()]);
	const r = await lancamento.lancar(req.body || {}, { visivel: visivelPara(req), permissoes, projetos });
	await auditoria.registrar(req, {
		...LOG, registroId: r.id, acao: 'I', antes: null,
		depois: {
			conta: nome(r.conta), tipo: r.tipo === 'C' ? 'Crédito' : 'Débito', valor: b.moeda(r.valor), data: b.dataBr(r.data), competencia: r.competencia,
			plano: nome(r.plano), centro: nome(r.centro), projeto: nome(r.projeto), atividade: nome(r.atividade), historico: r.historico, conciliado: r.conciliado ? 'Sim' : 'Não',
		},
		descricao: `lançamento direto de ${r.tipo === 'C' ? 'crédito' : 'débito'} na conta ${nome(r.conta)}`,
	});
	await auditoria.logDesktop(req, '1', r.log);
	const { log, ...resposta } = r;
	res.status(201).json({ message: 'Lançamento gerado com sucesso!', ...resposta });
});
