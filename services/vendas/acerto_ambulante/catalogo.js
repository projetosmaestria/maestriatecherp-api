const t = require('./tabelas');
const { deRotulos } = require('../filtro_lista');

/*
 * Colunas da grid do Acerto de Venda Ambulante: as do desktop (código, vendedor, saldo, data de cadastro, data
 * finalizada) mais a situação, o setor, os totais e a data de faturamento.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Acerto', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Acerto', tipo: 'vendedor', padrao: true, fixa: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		setor: { rotulo: 'Setor', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'setor_nome' },
		data: { rotulo: 'Data de cadastro', grupo: 'Acerto', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		situacao: { rotulo: 'Situação', grupo: 'Acerto', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		saldo_final: { rotulo: 'Saldo final (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo_final', ordem: 'saldo_final' },
		finalizado_em: { rotulo: 'Finalizado em', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'finalizado_em', ordem: 'finalizado_em' },
		total_produtos: { rotulo: 'Total de produtos (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos' },
		total_descontos: { rotulo: 'Descontos (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_descontos' },
		total_liquido: { rotulo: 'Total líquido (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_liquido' },
		faturado_em: { rotulo: 'Faturado em', grupo: 'Acerto', tipo: 'texto', dado: 'faturado_em' },
		observacao: { rotulo: 'Observação', grupo: 'Acerto', tipo: 'texto', dado: 'observacao' },
	};
}

/*
 * Campos do filtro avançado. Apelidos da lista (consulta.js): av = acerto_venda_ambulante, v = cad_vend, s = setores.
 */
function campos(bd) {
	const valor = (rotulo, coluna) => ({ rotulo, grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: `av.${coluna}` });
	return {
		codigo: { rotulo: 'Código', grupo: 'Acerto', tipo: 'numero', sql: 'av.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Acerto', tipo: 'lista', valorTexto: true, sql: 'av.SITUACAO' },
		observacao: { rotulo: 'Observação', grupo: 'Acerto', tipo: 'texto', sql: 'av.OBSERVACOES' },
		vendedor_codigo: { rotulo: 'Código do vendedor', grupo: 'Vendedor e setor', tipo: 'numero', sql: 'av.VENDEDOR' },
		vendedor: {
			rotulo: 'Vendedor', grupo: 'Vendedor e setor', tipo: 'texto', sql: 'v.APELIDO',
			algumTexto: (condicao) => `COALESCE((${condicao('v.APELIDO')} OR ${condicao('v.NOME')}), 0)`,
		},
		setor_codigo: { rotulo: 'Código do setor', grupo: 'Vendedor e setor', tipo: 'numero', sql: 'av.SETOR' },
		setor: { rotulo: 'Setor', grupo: 'Vendedor e setor', tipo: 'texto', sql: 's.NOME' },
		data: { rotulo: 'Data do acerto', grupo: 'Datas', tipo: 'data', sql: 'av.DATA_CADASTRO' },
		finalizado_em: { rotulo: 'Finalizado em', grupo: 'Datas', tipo: 'data', sql: 'DATE(av.DATA_FINALIZADA)' },
		faturado_em: { rotulo: 'Faturado em', grupo: 'Datas', tipo: 'data', sql: 'DATE(av.DATA_FATURADA)' },
		total_produtos: valor('Total de produtos', 'TOTAL_PRODUTOS'),
		total_descontos: valor('Descontos', 'TOTAL_DESCONTOS'),
		total_liquido: valor('Total líquido', 'TOTAL_LIQUIDO'),
		saldo_final: valor('Saldo final', 'SALDO_FINAL'),
		produto: {
			rotulo: 'Produto do acerto', grupo: 'Produtos e despesas', tipo: 'texto', sql: 'NULL',
			algumTexto: (condicao) => `EXISTS (SELECT 1 FROM ${bd.PRI}.prod_acerto_venda_ambulante pa INNER JOIN ${bd.PUB}.cad_prod cp ON cp.CODIGO = pa.COD_PRODUTO
				WHERE pa.CODIGO_ACERTO = av.CODIGO AND (${condicao('cp.DESCRICAO')} OR ${condicao('cp.NUM_FABRICANTE')}))`,
			semValor: `(NOT EXISTS (SELECT 1 FROM ${bd.PRI}.prod_acerto_venda_ambulante pa WHERE pa.CODIGO_ACERTO = av.CODIGO))`,
		},
		com_despesas: {
			rotulo: 'Com despesas ou créditos', grupo: 'Produtos e despesas', tipo: 'sn',
			sql: `IF(EXISTS (SELECT 1 FROM ${bd.PRI}.comp_acerto_venda_ambulante d WHERE d.CODIGO_ACERTO = av.CODIGO AND d.VALOR_DESPESA <> 0), 'S', 'N')`,
		},
	};
}

/** Opções das listas do filtro avançado. */
const opcoes = () => ({ situacao: deRotulos(t.SITUACOES) });

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Saldo final negativo', definicao: { op: 'E', itens: [{ campo: 'saldo_final', operador: 'menor', valor: 0 }] } },
	{ nome: 'Com desconto', definicao: { op: 'E', itens: [{ campo: 'total_descontos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Abertos há mais de 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'data', operador: 'mais_de_dias', valor: 30 }] } },
];

module.exports = { colunas, campos, opcoes, ATALHOS };
