const Caixa = require('../../services/financeiro/dashboard_caixa');
const saldoContas = require('../../services/financeiro/saldo_contas');
const erroBanco = require('../../utils/erro_banco');
const helper = require('../../utils/helper.util');

/*
 * Dashboard Caixa (724) e Dashboard Caixa Anual (725): o extrato conciliado das contas por plano financeiro
 * (services/financeiro/dashboard_caixa.js). As entradas e saídas são as mesmas do quadro de contas do Dashboard
 * Financeiro e da listagem de Contas movimento (services/financeiro/saldo_contas.js).
 */
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Dashboard Gerencial';
const PERMISSOES = {
	periodo: { codigo: '724.01', texto: '724 - Dashboard Caixa &gt; Marcar Acessar (724.01)' },
	anual: { codigo: '725.01', texto: '725 - Dashboard Caixa Anual &gt; Marcar Acessar (725.01)' },
};

async function barrar(req, res, chave) {
	if (await helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId)) return null;
	return res.status(403).json({
		success: false,
		message: `Você não tem permissão para ver este painel.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSOES[chave].texto}</small>`,
	});
}

function responderErro(res, error) {
	if (error instanceof Caixa.ErroParametro) return res.status(400).json({ success: false, message: error.message });
	if (error instanceof Caixa.ErroAcesso) return res.status(403).json({ success: false, message: error.message });
	if (erroBanco.bancoOcupado(error)) {
		console.error('Erro no dashboard caixa: banco ocupado (Operation timeout)');
		return res.status(503).json({ success: false, message: erroBanco.MENSAGEM_OCUPADO });
	}
	console.error('Erro no dashboard caixa:', error);
	return res.status(500).json({ success: false, message: 'Erro ao montar o Dashboard Caixa.', error: error.message });
}

// GET /dashboard_caixa?data_inicial=&data_final=&filial=&projeto=&tipo_conta=&todos_planos= — um período
module.exports.index = async function (req, res) {
	if (await barrar(req, res, 'periodo')) return;
	try {
		const f = Caixa.lerFiltros(req.query);
		const [dados, contas] = await Promise.all([Caixa.calcularPeriodo(f, req), Caixa.contasDoFiltro(f, req)]);
		// Quadro de contas: saldo inicial, entradas, saídas e saldo final de cada conta (fonte única do saldo)
		const saldos = await saldoContas.movimentoConciliado(contas.map((c) => c.codigo), { inicio: f.ini, fim: f.fim });
		const comMovimento = contas
			.map((c) => ({ ...c, ...(saldos[c.codigo] || { saldo_anterior: 0, entradas: 0, saidas: 0, saldo: 0 }) }))
			.filter((c) => c.ativa || c.saldo_anterior || c.entradas || c.saidas || c.saldo);
		const soma = (campo) => Math.round(comMovimento.reduce((s, c) => s + (Number(c[campo]) || 0), 0) * 100) / 100;
		res.json({
			success: true,
			data: {
				...dados,
				projeto: f.projeto,
				contas: comMovimento,
				saldo_inicial: soma('saldo_anterior'),
				saldo_final: soma('saldo'),
			},
		});
	} catch (error) {
		responderErro(res, error);
	}
};

// GET /dashboard_caixa/anual?ano=&filial=&projeto=&tipo_conta=&todos_planos= — os 12 meses do ano
module.exports.anual = async function (req, res) {
	if (await barrar(req, res, 'anual')) return;
	try {
		const f = Caixa.lerFiltros(req.query, { anual: true });
		res.json({ success: true, data: await Caixa.calcularAno(f, req) });
	} catch (error) {
		responderErro(res, error);
	}
};
