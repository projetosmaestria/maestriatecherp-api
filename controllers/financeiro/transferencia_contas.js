const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const b = require('../../services/financeiro/baixa/banco');
const transferencia = require('../../services/financeiro/transferencia_contas');

/*
 * Financeiro > Movimentação > Efetuar transferência de valores (TRANSFERENCIAS.pas): só a parte HTTP (permissão,
 * contas liberadas, resposta e auditoria). As regras ficam em services/financeiro/transferencia_contas/.
 * Permissão 125.01 (Transferências > Acessar), a mesma do menu do desktop, para todas as rotas.
 */

const PERMISSAO = { codigo: '125.01', funcao: 'Acessar (125.01)' };
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de contas &gt; 125 - Transferências';

const LOG = {
	tabela: 'mv_conta', entidade: 'Lançamento de conta',
	rotulos: { conta: 'Conta', tipo: 'Tipo', valor: 'Valor', data: 'Data', plano: 'Plano financeiro', centro: 'Centro de custo', historico: 'Histórico', conciliado: 'Conciliado' },
};

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para fazer transferências entre contas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSAO.funcao}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof transferencia.ErroTransferencia) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Transferência entre contas: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

/** Embrulha cada rota: confere a permissão e responde o erro padronizado. */
const rota = (contexto, fn) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

const visivelPara = (req) => (c) => contasAcesso.visivel(req, c);
const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;

/** GET /transferencia_contas/opcoes — plano financeiro padrão, data de hoje e limites dos campos. */
module.exports.opcoes = rota('carregar a tela de transferência', async (req, res) => {
	res.json(await transferencia.opcoes());
});

/** GET /transferencia_contas/contas?texto=&offset=&limit= — contas que podem entrar (não caixa, ativas, liberadas). */
module.exports.contas = rota('buscar as contas', async (req, res) => {
	const { texto, offset, limit } = req.query;
	res.json(await transferencia.buscarContas({ texto, offset, limit, condicao: await contasAcesso.condicaoCompleta(req, 'c') }));
});

/** GET /transferencia_contas/contas/:codigo — uma conta com os saldos (404 fora das liberadas). */
module.exports.conta = rota('carregar a conta', async (req, res) => {
	const c = await transferencia.lerConta(codigoDe(req.params.codigo), { visivel: visivelPara(req) });
	if (!c) return res.status(404).json({ message: 'Conta movimento não encontrada ou não liberada para você.' });
	res.json(c);
});

/** GET /transferencia_contas/historicos?texto=&offset=&limit= — históricos padrão. */
module.exports.historicos = rota('buscar os históricos', async (req, res) => {
	const { texto, offset, limit } = req.query;
	res.json(await transferencia.buscarHistoricos({ texto, offset, limit }));
});

/** Os dois lançamentos no formato do log de auditoria. */
function lancamentosParaLog(r) {
	const comum = { valor: b.moeda(r.valor), data: b.dataBr(r.data), plano: `${r.plano.codigo} - ${r.plano.nome}`, centro: r.centro ? `${r.centro.codigo} - ${r.centro.nome}` : '', conciliado: r.conciliado ? 'Sim' : 'Não' };
	return [
		{ id: r.debito, depois: { ...comum, conta: `${r.origem.codigo} - ${r.origem.nome}`, tipo: 'Saída', historico: r.historico.debito }, descricao: `transferência para a conta ${r.destino.codigo} - ${r.destino.nome}` },
		{ id: r.credito, depois: { ...comum, conta: `${r.destino.codigo} - ${r.destino.nome}`, tipo: 'Entrada', historico: r.historico.credito }, descricao: `transferência da conta ${r.origem.codigo} - ${r.origem.nome}` },
	];
}

/**
 * POST /transferencia_contas — { origem, destino, valor, data, plano, centro?, historico?, conciliar? }.
 * 201 { message, debito, credito, origem, destino (com os saldos novos) }; 422 { message, erros }.
 */
module.exports.transferir = rota('fazer a transferência', async (req, res) => {
	const r = await transferencia.transferir(req.body || {}, { visivel: visivelPara(req) });
	for (const l of lancamentosParaLog(r)) {
		await auditoria.registrar(req, { ...LOG, registroId: l.id, acao: 'I', antes: null, depois: l.depois, descricao: l.descricao });
	}
	await auditoria.logDesktop(req, '5', r.log);
	res.status(201).json({
		message: 'Transferência realizada com sucesso!',
		debito: r.debito, credito: r.credito, valor: r.valor, data: r.data, conciliado: r.conciliado,
		origem: r.origem, destino: r.destino,
	});
});

/** GET /transferencia_contas/recibo?debito=&credito= — dados do recibo de uma transferência gravada. */
module.exports.recibo = rota('carregar o recibo', async (req, res) => {
	const debito = codigoDe(req.query.debito);
	const credito = codigoDe(req.query.credito);
	if (!debito || !credito) return res.status(422).json({ message: 'Informe os dois lançamentos da transferência.' });
	res.json(await transferencia.recibo({ debito, credito }, { visivel: visivelPara(req) }));
});
