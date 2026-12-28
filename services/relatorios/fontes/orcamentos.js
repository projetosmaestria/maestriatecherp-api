const { catalogoPublico } = require('../../../utils/filtro_avancado');
const filtrosVenda = require('../../../controllers/vendas/pedido_venda_filtros');
const pedidos = require('./pedidos');
const c = require('./comum');

/*
 * Fonte "Orçamentos de venda" do gerador de relatórios: um orçamento por linha (principal.cad_orca "c", tipos 1 e 2 na fase
 * da tela Vendas > Orçamentos: em aberto, reprovado e cancelado antes de virar pedido). O acesso é o da tela (filtrosDaTela
 * de pedido_venda.js): 017.03, 017.13 para ver os de outros vendedores, empresas liberadas e setor. Ordens de serviço e
 * contratos têm permissões próprias e ficam de fora. Os que viraram pedido estão em Conversão de orçamentos.
 */

const tela = () => require('../../../controllers/vendas/pedido_venda');

const DATAS = {
	data_cadastro: { rotulo: 'Data de cadastro', sql: 'c.DATA_CADASTRO' },
	data_validade: { rotulo: 'Validade', sql: 'c.DATA_VALIDADE' },
	previsao_entrega: { rotulo: 'Previsão de entrega', sql: 'c.PREVISAO_ENTREGA' },
};
const g = 'Orçamento';
const VENCIDO = "(c.SITUACAO = 'EA' AND c.DATA_VALIDADE > '1900-01-01' AND c.DATA_VALIDADE < CURDATE())";

/** O último motivo da reprovação (obs_orc). Só o da web tem o prefixo "Motivo da reprovação :"; o do desktop é uma observação comum, sem como separar das outras. */
const motivoReprovacao = () => `IF(c.SITUACAO = 'RE', (SELECT ${c.limpo("SUBSTRING(o.OBSERVACAO, LOCATE(':', o.OBSERVACAO) + 1)")} FROM ${c.PRI()}.obs_orc o
	WHERE o.ORCAMENTO = c.CODIGO AND o.TIPO = 'VENDAS' AND o.OBSERVACAO LIKE 'Motivo da reprova%' ORDER BY o.CODIGO DESC LIMIT 1), NULL)`;

/** Campos do orçamento que também valem nas fontes dos itens e da conversão (mesmos apelidos c, cl e v). */
function camposDoOrcamento() {
	const { pedido, origem, data_pedido, ...doPedido } = pedidos.camposDoPedido();
	const t = filtrosVenda.colunas('orcamentos');
	const daTela = (chave, extra) => c.texto(t[chave].rotulo, t[chave].grupo === 'Identificação' ? g : t[chave].grupo, t[chave].sql, extra);
	const comuns = Object.fromEntries(Object.entries(doPedido).map(([k, x]) => [k, x.grupo === 'Pedido' ? { ...x, grupo: g } : x]));
	return {
		orcamento: { ...pedido, rotulo: 'Número do orçamento', grupo: g, distintos: 'Orçamentos' },
		...comuns,
		gerado: daTela('gerado'),
		oportunidade: daTela('oportunidade', { chave: 'NULLIF(c.CRM, 0)', vazio: 'Sem oportunidade' }),
		contato: daTela('contato', { vazio: 'Sem contato' }),
		midia: daTela('cliente_midia', { vazio: 'Sem mídia' }),
		campanha: daTela('cliente_campanha', { vazio: 'Sem campanha' }),
		data_validade: c.data('Validade', 'c.DATA_VALIDADE'),
	};
}

/** Situação da negociação: só para o orçamento que ainda está nesta fase. */
function camposDaNegociacao() {
	return {
		vencido: c.sn('Vencido', g, `IF(${VENCIDO}, 'S', 'N')`),
		aprovado_cliente: c.data('Aprovado pelo cliente em', "IF(c.SITUACAO = 'EA', c.DATA_APROV, NULL)"),
		aguardando_aprovacao: c.sn('Aguardando aprovação', g, `IF(${filtrosVenda.aguardandoAprovacaoSql()}, 'S', 'N')`),
		motivo_reprovacao: c.texto('Motivo da reprovação', g, motivoReprovacao(), { vazio: 'Sem motivo', ajuda: 'O motivo informado ao reprovar pelo MaestriaTech.' }),
		dias_em_aberto: c.quantidade('Dias em aberto', g, "IF(c.SITUACAO = 'EA' AND c.DATA_CADASTRO > '1900-01-01', DATEDIFF(CURDATE(), c.DATA_CADASTRO), NULL)", { somar: false, ajuda: 'Do cadastro até hoje, só dos orçamentos em aberto.' }),
	};
}

function camposDeValor() {
	const contagem = (rotulo, tabela) => c.quantidade(rotulo, 'Valores', `(SELECT COUNT(*) FROM ${c.PRI()}.${tabela} i WHERE i.ORCAMENTO = c.CODIGO)`);
	return {
		total_geral: c.moeda('Total', 'Valores', 'c.TOTAL_GERAL'),
		total_produtos: c.moeda('Total dos produtos', 'Valores', 'c.TOTAL_PRODUTOS'),
		total_servicos: c.moeda('Total dos serviços', 'Valores', 'c.TOTAL_SERVICOS'),
		desconto: c.moeda('Desconto', 'Valores', '(c.DESC_PROD + c.DESC_SERV)'),
		valor_frete: c.moeda('Frete', 'Valores', 'c.VALOR_FRETE'),
		itens: contagem('Itens de produto', 'pro_orca'),
		servicos: contagem('Itens de serviço', 'ser_orca'),
	};
}

function campos() {
	const t = filtrosVenda.colunas('orcamentos');
	const daTela = (chave, grupo, extra) => c.texto(t[chave].rotulo, grupo, t[chave].sql, extra);
	return {
		...camposDoOrcamento(), ...camposDaNegociacao(),
		prioridade: daTela('prioridade', g),
		frete_modalidade: daTela('frete', t.frete.grupo, { vazio: 'Sem modalidade' }),
		observacoes: daTela('observacoes', t.observacoes.grupo, { agrupa: false }),
		...camposDeValor(),
	};
}

/** Listas de um catálogo de filtros com as opções da tela de Orçamentos e só as empresas liberadas. */
async function listasDe(req, catalogo, extras = {}) {
	const opcoes = { ...(await filtrosVenda.opcoes('orcamentos')), ...extras };
	const r = c.doCatalogo(catalogoPublico(catalogo, () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
	r.listas.filial = await c.soLiberadas(req, r.listas.filial);
	return r;
}

/** Registros que o usuário vê numa tela de vendas, pela mesma função da tela, com os valores já no SQL. */
async function acessoDaTela(req, nome, query = {}) {
	const base = await tela().interno.filtrosDaTela(Object.create(req, { query: { value: query } }), nome);
	if (!base.erro) return { onde: base.filtros.map((f) => c.comValores(f, base.valores)) };
	if (!base.erro.negado) throw new Error(base.erro.message);
	const [oque, p] = base.erro.negado;
	return c.negado(oque, p.caminho, p.nome, p.codigo);
}

async function acesso(req) {
	const r = await acessoDaTela(req, 'orcamentos');
	return r.negado ? r : { ...r, aviso: await c.avisoEmpresas(req) };
}

const filtros = () => filtrosVenda.campos('orcamentos');
const OPCOES = { incluir_cancelados: { rotulo: 'Incluir orçamentos cancelados' } };
const condicoes = (opcoes = {}) => (opcoes.incluir_cancelados === 'S' ? [] : ["c.SITUACAO <> 'CA'"]);

module.exports = {
	chave: 'orcamentos', nome: 'Orçamentos de venda', modulo: 'Vendas', nivel: 'orçamento',
	descricao: 'Orçamentos em aberto e reprovados, com cliente, vendedor, validade, dias em aberto e totais.',
	registro: ['c.CODIGO'],
	inicial: { colunas: ['orcamento', 'data_cadastro', 'cliente', 'vendedor', 'situacao', 'dias_em_aberto', 'total_geral'], totais: [{ campo: 'total_geral', funcao: 'soma' }] },
	datas: DATAS, opcoes: OPCOES, condicoes, campos, filtros, acesso,
	listas: (req) => listasDe(req, filtros()),
	de: () => `${c.PRI()}.cad_orca c${pedidos.JUNCOES()}`,
	camposDoOrcamento, camposDeValor, listasDe, acessoDaTela, JUNCOES: pedidos.JUNCOES,
};
