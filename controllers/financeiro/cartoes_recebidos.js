const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const b = require('../../services/financeiro/baixa/banco');
const cartoes = require('../../services/financeiro/cartoes_recebidos');
const logAlteracao = require('../geral/log_alteracao');

/*
 * Financeiro > Cartões recebidos > Movimento (159) e Conciliação (158) — Cartoes.pas do desktop. Só a parte HTTP
 * (permissões, contas liberadas, respostas, auditoria e logs do desktop); as regras ficam em
 * services/financeiro/cartoes_recebidos/ e as gravações passam pelo serviço único de baixa.
 *
 *   GET    /cartoes_recebidos/opcoes             contas com cartão, cartões, empresas, hoje e parâmetros
 *   GET    /cartoes_recebidos/filtros            catálogo do filtro avançado
 *   GET    /cartoes_recebidos/                   listagem com totais (filtros do desktop + avançado)
 *   GET    /cartoes_recebidos/:codigo            um lançamento com os títulos de origem e as ações
 *   GET    /cartoes_recebidos/:codigo/historico  alterações do lançamento, dos vínculos e dos lotes da XKEY Conciliação
 *   POST   /cartoes_recebidos/conciliar          concilia os selecionados (158.02)
 *   POST   /cartoes_recebidos/:codigo/estornar   estorna a conciliação (158.03)
 *   PUT    /cartoes_recebidos/:codigo/nsu        altera o NSU (158.08)
 *   PUT    /cartoes_recebidos/:codigo/autorizacao  altera o código de autorização (158.09)
 *   PUT    /cartoes_recebidos/:codigo/cartao     troca a conta/cartão (158.06)
 *   POST   /cartoes_recebidos/                   lançamento feito à mão (158.05)
 *   DELETE /cartoes_recebidos/:codigo            exclui o lançamento feito à mão (158.07)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de cartões';
const PERMISSOES = {
	movimento: { codigo: '159.01', grupo: '159 - Movimento', funcao: 'Acessar (159.01)', acao: 'consultar o movimento de cartões' },
	consultar: { codigo: '158.01', grupo: '158 - Conciliar', funcao: 'Consultar (158.01)', acao: 'consultar os cartões recebidos' },
	conciliar: { codigo: '158.02', grupo: '158 - Conciliar', funcao: 'Conciliar (158.02)', acao: 'conciliar cartões' },
	estornar: { codigo: '158.03', grupo: '158 - Conciliar', funcao: 'Estornar (158.03)', acao: 'estornar conciliações de cartão' },
	novo: { codigo: '158.05', grupo: '158 - Conciliar', funcao: 'Novo (158.05)', acao: 'lançar cartões à mão' },
	alterar: { codigo: '158.06', grupo: '158 - Conciliar', funcao: 'Alterar (158.06)', acao: 'alterar o cartão/bandeira dos lançamentos' },
	excluir: { codigo: '158.07', grupo: '158 - Conciliar', funcao: 'Excluir (158.07)', acao: 'excluir lançamentos de cartão' },
	nsu: { codigo: '158.08', grupo: '158 - Conciliar', funcao: 'Alterar NSU (158.08)', acao: 'alterar o NSU dos lançamentos de cartão' },
	autorizacao: { codigo: '158.09', grupo: '158 - Conciliar', funcao: 'Alterar código de autorização (158.09)', acao: 'alterar o código de autorização dos lançamentos de cartão' },
};

const LOG = {
	tabela: 'cartao_mvtos', entidade: 'Cartão recebido',
	rotulos: {
		conta: 'Conta', cartao: 'Cartão', bruto: 'Valor bruto', taxa: 'Taxa (%)', liquido: 'Valor líquido', credito: 'Data de crédito', situacao: 'Situação',
		conciliacao: 'Data da conciliação', nsu: 'NSU', autorizacao: 'Código de autorização', mv_conta: 'Lançamento na conta', ct_pagar: 'Título da taxa',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.grupo} &gt; Marcar ${p.funcao}</small>`,
	permissao: p.codigo,
});

/** Confere uma das permissões (a primeira da lista é a da mensagem); 403 com o caminho quando nenhuma. */
async function barrar(req, res, chaves) {
	for (const k of chaves) if (await helper.verificarPermissao(PERMISSOES[k].codigo, req.userId)) return false;
	res.status(403).json(recusa(PERMISSOES[chaves[0]]));
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof b.ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Cartões recebidos: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

/** Rota protegida: confere as permissões (qualquer uma das chaves) e padroniza o erro. */
const rota = (chaves, contexto, fn) => async (req, res) => {
	try {
		if (await barrar(req, res, chaves)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** Contas (apelido "ct") e empresas (apelido "E") que o usuário vê. */
const acessoDe = async (req) => ({ contas: await contasAcesso.condicaoCompleta(req, 'ct'), empresas: await filiais.condicao(req, 'E.FILIAL') });
const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;
const CONSULTA = ['consultar', 'movimento'];

/** Os logs do desktop (gravados depois do commit, como a conciliadora). */
async function gravarLogs(req, logs) {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, texto);
}

const paraLog = (r) => (r ? {
	conta: `${r.conta} - ${r.conta_nome || ''}`, cartao: r.cartao_nome || r.cartao, bruto: b.moeda(r.bruto), taxa: b.moeda(r.taxa ?? r.percentual),
	liquido: b.moeda(r.liquido), credito: b.dataBr(r.credito), situacao: r.baixado === 'S' ? 'Conciliado' : 'Em aberto',
	conciliacao: b.dataBr(r.conciliacao), nsu: r.nsu, autorizacao: r.autorizacao,
} : null);

module.exports.opcoes = rota(CONSULTA, 'carregar a tela de cartões recebidos', async (req, res) => {
	res.json(await cartoes.opcoes(await acessoDe(req)));
});

module.exports.filtros = rota(CONSULTA, 'carregar os filtros avançados', async (req, res) => {
	const c = cartoes.catalogo;
	const campos = catalogoPublico(c.campos()).map((campo) => (c.OPCOES[campo.campo] ? { ...campo, opcoes: c.OPCOES[campo.campo] } : campo));
	res.json({ campos, atalhos: c.ATALHOS });
});

module.exports.index = rota(CONSULTA, 'carregar os cartões recebidos', async (req, res) => {
	res.json(await cartoes.listar(req.query, await acessoDe(req)));
});

module.exports.ver = rota(CONSULTA, 'carregar o lançamento de cartão', async (req, res) => {
	const rec = await cartoes.ler(codigoDe(req.params.codigo), await acessoDe(req));
	if (!rec) return res.status(404).json({ message: 'Lançamento de cartão não encontrado ou de uma conta não liberada para você.' });
	res.json(rec);
});

// Segue também a permissão do Log de usuário (065.01), conferida em historicoAgrupado
module.exports.historico = rota(CONSULTA, 'carregar o histórico do lançamento de cartão', async (req, res) => {
	const rec = await cartoes.ler(codigoDe(req.params.codigo), await acessoDe(req));
	if (!rec) return res.status(404).json({ message: 'Lançamento de cartão não encontrado ou de uma conta não liberada para você.' });
	const x = await cartoes.rastroXkey(rec.codigo);
	await logAlteracao.historicoAgrupado(req, res, [
		{ tabela: LOG.tabela, parte: 'Cartão recebido', ids: [rec.codigo] },
		{ tabela: 'conciliacao_manual_conciliadora', parte: 'Vínculo manual', ids: x.vinculos, resumos: x.pagamentos.map((p) => `(pagamento ${p})`) },
		{ tabela: 'conciliacao_conciliadora', parte: 'Lote da MaestriaTech Conciliação', comCodigo: true, ids: x.lotes },
	]);
});

module.exports.conciliar = rota(['conciliar'], 'conciliar os cartões', async (req, res) => {
	const r = await cartoes.conciliar(req.body || {}, await acessoDe(req));
	for (const i of r.itens) {
		await auditoria.registrar(req, {
			...LOG, registroId: i.codigo, acao: 'A', descricao: `conciliação do cartão ${i.codigo}`,
			antes: { situacao: 'Em aberto', taxa: b.moeda(i.taxa_antes) },
			depois: { situacao: 'Conciliado', taxa: b.moeda(i.percentual), liquido: b.moeda(i.liquido), conciliacao: b.dataBr(r.data), mv_conta: i.mv_conta, ct_pagar: i.ct_pagar || '' },
		});
	}
	await gravarLogs(req, r.logs);
	const { logs, ...resposta } = r;
	res.status(201).json({ message: `${r.itens.length === 1 ? 'Cartão conciliado' : `${r.itens.length} cartões conciliados`} com sucesso!`, ...resposta });
});

module.exports.estornar = rota(['estornar'], 'estornar a conciliação do cartão', async (req, res) => {
	const r = await cartoes.estornar(codigoDe(req.params.codigo), await acessoDe(req));
	await auditoria.registrar(req, {
		...LOG, registroId: r.antes.codigo, acao: 'A', descricao: `estorno da conciliação do cartão ${r.antes.codigo}`,
		antes: { situacao: 'Conciliado', conciliacao: b.dataBr(r.antes.conciliacao), mv_conta: r.antes.mvto_din, ct_pagar: r.antes.mvto_jur || '' },
		depois: { situacao: 'Em aberto', conciliacao: '', mv_conta: '', ct_pagar: '' },
	});
	await gravarLogs(req, r.logs);
	res.json({ message: 'Conciliação do cartão estornada com sucesso!', codigo: r.antes.codigo });
});

const alterarIdentificacao = (campo) => async (req, res) => {
	const r = await cartoes.alterarIdentificacao(codigoDe(req.params.codigo), campo, (req.body || {})[campo], await acessoDe(req));
	const codigo = codigoDe(req.params.codigo);
	await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { [campo]: r.antes }, depois: { [campo]: r.depois } });
	await gravarLogs(req, r.logs);
	res.json({ message: `${campo === 'nsu' ? 'NSU alterado' : 'Código de autorização alterado'} com sucesso!`, codigo, [campo]: r.depois });
};
module.exports.alterarNsu = rota(['nsu'], 'alterar o NSU', alterarIdentificacao('nsu'));
module.exports.alterarAutorizacao = rota(['autorizacao'], 'alterar o código de autorização', alterarIdentificacao('autorizacao'));

module.exports.trocarCartao = rota(['alterar'], 'alterar o cartão do lançamento', async (req, res) => {
	const r = await cartoes.trocarCartao(codigoDe(req.params.codigo), (req.body || {}).cartao, await acessoDe(req));
	for (const c of r.codigos) {
		await auditoria.registrar(req, {
			...LOG, registroId: c, acao: 'A', descricao: c === r.antes.codigo ? '' : `parcela do lançamento ${r.antes.codigo}`,
			antes: { conta: `${r.antes.conta} - ${r.antes.conta_nome}`, cartao: r.antes.cartao_nome },
			depois: { conta: `${r.cartao.conta} - ${r.cartao.conta_nome}`, cartao: r.cartao.nome, taxa: b.moeda(r.cartao.taxa) },
		});
	}
	await gravarLogs(req, r.logs);
	res.json({ message: r.codigos.length > 1 ? `Cartão alterado no lançamento e nas parcelas (${r.codigos.length} lançamentos).` : 'Cartão alterado com sucesso!', codigos: r.codigos });
});

module.exports.novo = rota(['novo'], 'gravar o lançamento de cartão', async (req, res) => {
	const r = await cartoes.novo(req.body || {}, await acessoDe(req));
	for (const [i, codigo] of r.codigos.entries()) {
		const p = r.parcelas[i];
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'I', descricao: 'lançamento feito à mão',
			depois: { conta: `${r.cartao.conta} - ${r.cartao.conta_nome}`, cartao: r.cartao.nome, bruto: b.moeda(p.bruto), taxa: b.moeda(p.taxa), liquido: b.moeda(p.liquido), credito: b.dataBr(p.vencimento) },
		});
	}
	await gravarLogs(req, r.logs);
	res.status(201).json({ message: r.codigos.length > 1 ? `${r.codigos.length} parcelas lançadas com sucesso!` : 'Lançamento de cartão gravado com sucesso!', codigos: r.codigos });
});

module.exports.excluir = rota(['excluir'], 'excluir o lançamento de cartão', async (req, res) => {
	const r = await cartoes.excluir(codigoDe(req.params.codigo), await acessoDe(req));
	await auditoria.registrar(req, { ...LOG, registroId: r.antes.codigo, acao: 'E', antes: paraLog(r.antes) });
	await gravarLogs(req, r.logs);
	res.json({ message: 'Lançamento de cartão excluído com sucesso!', codigo: r.antes.codigo });
});

module.exports.PERMISSOES = PERMISSOES;
