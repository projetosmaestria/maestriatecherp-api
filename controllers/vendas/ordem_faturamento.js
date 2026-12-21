const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const ordens = require('../../services/vendas/ordem_faturamento');

/*
 * Vendas > Ordem de Faturamento: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As regras
 * ficam em services/vendas/ordem_faturamento/.
 * Permissões do item 330 como no desktop: Acessar (330.01, também nas consultas, como o ConsultaOrdemFatur do desktop),
 * Nova (330.02), Alterar (330.03), Faturar (330.04, também "Faturar os pendentes" e a prévia), Excluir (330.05),
 * Estornar (330.07) e Visualizar/imprimir (330.09). Relatórios (330.06) vale para a exportação da grade, no front.
 * Cancelar (330.08) desde 20/12/2026, nota a nota pelo serviço único services/financeiro/faturamento_cancelamento.js.
 * Faturar/estornar: docs/ordem_faturamento/02_faturar_estornar.md; recebimentos e cancelar: 03_recebimentos_cancelar.md.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Vendas > 330 - Ordens de faturamento
const PERMISSAO = {
	acessar: { codigo: '330.01', funcao: 'Acessar (330.01)', acao: 'consultar as ordens de faturamento' },
	nova: { codigo: '330.02', funcao: 'Nova (330.02)', acao: 'cadastrar ordens de faturamento' },
	alterar: { codigo: '330.03', funcao: 'Alterar (330.03)', acao: 'alterar ordens de faturamento' },
	faturar: { codigo: '330.04', funcao: 'Faturar (330.04)', acao: 'faturar ordens de faturamento' },
	excluir: { codigo: '330.05', funcao: 'Excluir (330.05)', acao: 'excluir ordens de faturamento' },
	estornar: { codigo: '330.07', funcao: 'Estornar (330.07)', acao: 'estornar ordens de faturamento' },
	cancelar: { codigo: '330.08', funcao: 'Cancelar (330.08)', acao: 'cancelar ordens de faturamento' },
	imprimir: { codigo: '330.09', funcao: 'Visualizar/imprimir (330.09)', acao: 'visualizar/imprimir ordens de faturamento' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Vendas &gt; 330 - Ordens de faturamento';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, situacao: 409, sem_tabela: 409, permissao: 403 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'ordens_fatur',
	entidade: 'Ordem de faturamento',
	rotulos: {
		empresa: 'Empresa', transacao: 'Transação', serie: 'Série', plano: 'Plano de contas', venc_contrato: 'Vencimento dos contratos',
		lote: 'Lote de pedidos', agrupar: 'Agrupar mesmo cliente', item_servico: 'Item da lista de serviços', nbs: 'Item da NBS',
		tipo_utilizacao: 'Tipo de utilização', frete: 'Frete', destinatario: 'Destinatário da nota', pedidos: 'Contratos/pedidos',
	},
};
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (o) => ({
	empresa: o.empresa_nome,
	transacao: o.transacao_nome ? `${o.transacao} / ${o.transacao_nome}` : '',
	serie: o.serie_nome,
	plano: o.plano_nome,
	venc_contrato: o.venc_contrato,
	lote: o.lote ? String(o.lote) : '',
	agrupar: simNao(o.agrupar),
	item_servico: o.item_servico ? `${o.item_servico_codigo} - ${o.item_servico_descricao}` : '',
	nbs: o.item_servico_nbs ? `${o.item_servico_nbs_codigo} - ${o.item_servico_nbs_descricao}${o.utilizar_nbs === 'S' ? ' (usar ao faturar)' : ''}` : '',
	tipo_utilizacao: o.tipo_utilizacao_nome,
	frete: `Não faturar: ${simNao(o.nao_faturar_frete)}; considerar no recebimento: ${simNao(o.considerar_frete_recebimento)}`,
	destinatario: o.destinatario === 'RESPONSAVEL' ? 'Responsável financeiro' : 'Cliente',
	pedidos: o.recebimentos
		? o.pedidos.map((p) => `parcela ${p.parcela} (${p.documento})`).join(', ')
		: o.pedidos.map((p) => `${p.codigo}${p.desconto ? ` (desc. ${p.desconto.toFixed(2)})` : ''}`).join(', '),
});

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ordens.ErroOrdem) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Ordem de faturamento: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Rotas de leitura: exigem 330.01 e respondem o que a rotina devolver. */
function leitura(contexto, rotina) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, PERMISSAO.acessar)) return;
			res.json(await rotina(req));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /ordem_faturamento — listagem (texto, situacoes, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = leitura('carregar as ordens de faturamento', (req) => ordens.listar(req.query, req));

/** GET /ordem_faturamento/filtros — catálogo do filtro avançado, com as situações e as empresas. */
module.exports.filtros = leitura('carregar os filtros avançados', async (req) => {
	const opcoes = {
		situacao: ordens.catalogo.OPCOES_SITUACAO,
		empresa: (await ordens.empresas(req)).map((e) => ({ valor: e.codigo, texto: e.nome })),
	};
	const campos = catalogoPublico(ordens.catalogo.campos(), () => true).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
	return { campos, atalhos: ordens.catalogo.ATALHOS };
});

module.exports.opcoes = leitura('carregar as opções do cadastro', (req) => ordens.opcoes(req.query, req));
module.exports.pedidos = leitura('carregar os contratos/pedidos', (req) => ordens.pedidosDisponiveis(req.query, req));
module.exports.lotes = leitura('carregar os lotes de pedidos', (req) => ordens.lotes(req.query));
module.exports.itensServico = leitura('carregar os itens da lista de serviços', (req) => ordens.itensServico(req.query));
module.exports.itensNbs = leitura('carregar os itens da NBS', (req) => ordens.itensNbs(req.query));
module.exports.tributacoes = leitura('carregar os códigos de tributação', (req) => ordens.tributacoes(Number(req.query.item) || 0));
module.exports.read = leitura('carregar a ordem de faturamento', (req) => ordens.ler(ordens.regras.codigoReal(req.params.id), req));

/** GET /ordem_faturamento/:id/relatorio — dados do Visualizar/imprimir (330.09). */
module.exports.relatorio = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.imprimir)) return;
		res.json(await ordens.relatorio(ordens.regras.codigoReal(req.params.id), req.query, req));
	} catch (erro) {
		responderErro(res, erro, 'gerar o relatório da ordem de faturamento');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.nova)) return;
		const { depois, avisos } = await ordens.salvar(null, req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'I', depois: paraLog(depois), descricao: `Ordem ${depois.codigo}` });
		// Mesmo registro do desktop (CadOrdemFaturPed.pas) no log do sistema
		await auditoria.logDesktop(req, '1', `ORDEM DE FATURAMENTO - Cód.: ${depois.codigo_real}`);
		res.status(201).json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a ordem de faturamento');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await ordens.salvar(req.params.id, req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `Ordem ${depois.codigo}` });
		await auditoria.logDesktop(req, '2', `ORDEM DE FATURAMENTO - Cód.: ${depois.codigo_real}`);
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar a ordem de faturamento');
	}
};

/** DELETE /ordem_faturamento/:id — só a ordem sem faturamentos ligados (409 com a lista das notas). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const ordem = await ordens.excluir(req.params.id, req);
		await auditoria.registrar(req, { ...LOG, registroId: ordem.codigo, acao: 'E', antes: paraLog(ordem), descricao: `Ordem ${ordem.codigo}` });
		await auditoria.logDesktop(req, '3', `ORDEM DE FATURAMENTO - Empresa: ${ordem.empresa_nome}; Transação: ${ordem.transacao} / ${ordem.transacao_nome}; Data de cadastro: ${String(ordem.data_cadastro || '').split('-').reverse().join('/')}`);
		res.json({ message: `Ordem de faturamento ${ordem.codigo} excluída.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a ordem de faturamento');
	}
};

/** Rotas do faturar/estornar: exigem a permissão da ação (403 com o caminho) e respondem com o status informado. */
function acao(permissao, contexto, rotina, status = 200) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, permissao)) return;
			res.status(status).json(await rotina(req));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /ordem_faturamento/:id/faturar — prévia do faturamento (330.04). */
module.exports.previaFaturar = acao(PERMISSAO.faturar, 'montar a prévia do faturamento', (req) => ordens.previaFaturar(req.params.id, req));

/** POST /ordem_faturamento/:id/faturar — fatura (ou fatura os pendentes) em segundo plano (330.04); 202. */
module.exports.faturar = acao(PERMISSAO.faturar, 'faturar a ordem de faturamento', (req) => ordens.faturar(req.params.id, req.body || {}, req), 202);

/** POST /ordem_faturamento/:id/estornar — exclui as notas da ordem em segundo plano (330.07); 202. */
module.exports.estornar = acao(PERMISSAO.estornar, 'estornar a ordem de faturamento', (req) => ordens.estornar(req.params.id, req.body || {}, req), 202);

/** GET /ordem_faturamento/:id/cancelar — prévia do cancelamento: o que acontece com cada nota (330.08). */
module.exports.previaCancelar = acao(PERMISSAO.cancelar, 'montar a prévia do cancelamento', (req) => ordens.previaCancelar(req.params.id, req));

/** POST /ordem_faturamento/:id/cancelar — cancela as notas da ordem em segundo plano, com a justificativa (330.08); 202. */
module.exports.cancelar = acao(PERMISSAO.cancelar, 'cancelar a ordem de faturamento', (req) => ordens.cancelar(req.params.id, req.body || {}, req), 202);

/** GET /ordem_faturamento/:id/andamento — andamento da última execução (faturar/estornar/cancelar) da ordem (330.01). */
module.exports.andamento = leitura('consultar o andamento da ordem de faturamento', (req) => ordens.andamento(req.params.id, req));
