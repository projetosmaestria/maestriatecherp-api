const helper = require('../../../utils/helper.util');
const filtrosVenda = require('../../../controllers/vendas/pedido_venda_filtros');
const orcamentos = require('./orcamentos');
const c = require('./comum');

/*
 * Fonte "Conversão de orçamentos" do gerador de relatórios: todos os orçamentos cadastrados no período (principal.cad_orca
 * "c", tipos 1 e 2, nas duas fases) e no que cada um deu. Orçamento e pedido são o mesmo registro, então o valor é sempre o
 * atual. Exige as duas consultas (017.03 e 019.03); cada fase segue a regra da própria tela, inclusive "ver de outros
 * vendedores" (017.13 e 019.09).
 *
 * Venda direta: o banco não guarda se o pedido passou por negociação. Sem a opção, ficam de fora os finalizados até o dia
 * do cadastro ou sem data do pedido (decisão de 24/12/2026).
 */

const PEDIDO = "c.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM')";
const PEDIDO_CANCELADO = "(c.SITUACAO = 'CA' AND c.DATA_PEDIDO > '1900-01-01')";
const DIRETA = `((${PEDIDO} OR ${PEDIDO_CANCELADO}) AND c.DATA_PEDIDO <= c.DATA_CADASTRO)`;
const RESULTADOS = { ABERTO: 'Em aberto', PEDIDO: 'Virou pedido', REPROVADO: 'Reprovado', CANCELADO: 'Orçamento cancelado', PEDIDO_CANCELADO: 'Pedido cancelado' };
const RESULTADO = `CASE WHEN ${PEDIDO} THEN 'PEDIDO' WHEN ${PEDIDO_CANCELADO} THEN 'PEDIDO_CANCELADO' WHEN c.SITUACAO = 'EA' THEN 'ABERTO' WHEN c.SITUACAO = 'RE' THEN 'REPROVADO' ELSE 'CANCELADO' END`;
const DIAS = `IF(${PEDIDO} AND c.DATA_PEDIDO > '1900-01-01' AND c.DATA_CADASTRO > '1900-01-01', DATEDIFF(c.DATA_PEDIDO, c.DATA_CADASTRO), NULL)`;

function campos() {
	const k = 'Conversão';
	const taxa = (rotulo, parte, total, ajuda) => ({ rotulo, grupo: k, tipo: 'percentual', agrupa: false, ajuda, sql: `IF(${total} > 0, ${parte} / ${total} * 100, NULL)`, razao: { parte, total, vezes: 100 } });
	const convertido = `IF(${PEDIDO}, 1, 0)`;
	const valor = `IF(${PEDIDO}, c.TOTAL_GERAL, 0)`;
	return {
		...orcamentos.camposDoOrcamento(),
		resultado: c.texto('Resultado', k, c.casos(`(${RESULTADO})`, RESULTADOS), { chave: `(${RESULTADO})` }),
		convertidos: c.quantidade('Viraram pedido', k, convertido, { ajuda: 'Quantos orçamentos viraram pedido e não foram cancelados depois.' }),
		valor_convertido: c.moeda('Valor convertido', k, valor, { ajuda: 'Total dos que viraram pedido, pelo valor atual do pedido.' }),
		taxa_quantidade: taxa('% de conversão (quantidade)', convertido, '1', 'Viraram pedido ÷ todos os orçamentos, inclusive os reprovados, os cancelados e os ainda em aberto.'),
		taxa_valor: taxa('% de conversão (valor)', valor, 'c.TOTAL_GERAL', 'Valor convertido ÷ valor de todos os orçamentos.'),
		dias_ate_pedido: c.quantidade('Dias até virar pedido', k, DIAS, { somar: false, ajuda: 'Do cadastro do orçamento até a data do pedido.' }),
		data_pedido: c.data('Data do pedido', 'c.DATA_PEDIDO'),
		...orcamentos.camposDeValor(),
	};
}

/** Os filtros da tela de Orçamentos que valem nas duas fases, com o resultado no lugar da situação. */
function filtros() {
	const { situacao, aprovado_cliente, aguardando_aprovacao, solicitacao_aprovacao, data_cancelamento, ...lista } = filtrosVenda.campos('orcamentos');
	return {
		resultado: { rotulo: 'Resultado', grupo: 'Conversão', tipo: 'lista', valorTexto: true, sql: `(${RESULTADO})` },
		dias_ate_pedido: { rotulo: 'Dias até virar pedido', grupo: 'Conversão', tipo: 'numero', sql: DIAS },
		...lista,
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_PEDIDO' },
	};
}

async function acesso(req) {
	const { consultar_pedidos_orcamento: p } = require('../../../controllers/vendas/pedido_venda').interno.PERMISSAO;
	const abertos = await orcamentos.acesso(req);
	if (abertos.negado) return abertos;
	if (!(await helper.verificarPermissao(p.codigo, req.userId))) return c.negado('ver a conversão de orçamentos em pedidos', p.caminho, p.nome, p.codigo);
	const convertidos = await orcamentos.acessoDaTela(req, 'pedidos', { origem: 'orcamento' });
	const juntar = (r) => `(${r.onde.join(' AND ')})`;
	return { onde: [`${juntar(abertos)} OR ${juntar(convertidos)}`], aviso: abertos.aviso };
}

module.exports = {
	chave: 'orcamentos_conversao', nome: 'Conversão de orçamentos', modulo: 'Vendas', nivel: 'orçamento',
	descricao: 'Quantos orçamentos viraram pedido, em quantidade, valor e dias.',
	registro: ['c.CODIGO'],
	inicial: { colunas: ['orcamento', 'data_cadastro', 'cliente', 'vendedor', 'resultado', 'dias_ate_pedido', 'total_geral'], totais: [{ campo: 'taxa_quantidade', funcao: 'razao' }, { campo: 'taxa_valor', funcao: 'razao' }] },
	datas: { data_cadastro: { rotulo: 'Data de cadastro do orçamento', sql: 'c.DATA_CADASTRO' } },
	opcoes: { incluir_vendas_diretas: { rotulo: 'Incluir vendas diretas', ajuda: 'Pedidos finalizados no mesmo dia do cadastro. Sem marcar, ficam fora da conversão.' } },
	condicoes: (opcoes = {}) => (opcoes.incluir_vendas_diretas === 'S' ? [] : [`NOT ${DIRETA}`]),
	campos, filtros, acesso,
	listas: (req) => orcamentos.listasDe(req, filtros(), { resultado: Object.entries(RESULTADOS).map(([valor, texto]) => ({ valor, texto })) }),
	de: orcamentos.de,
};
