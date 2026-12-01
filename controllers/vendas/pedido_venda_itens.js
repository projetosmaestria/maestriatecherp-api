const bancoEmpresa = require('../../utils/banco_empresa');
const { PERMISSAO, SITUACOES, TIPOS, consultar, pode, semPermissao, numero, consultaDaTela } = require('./pedido_venda').interno;

/*
 * GET /pedidos_venda/itens — produtos e serviços dos registros da listagem, para a planilha "Produtos do orçamento"
 * (um registro: codigos=N) e "Produtos dos orçamentos da tela" (todos os filtrados), como o botão Excel da consulta do
 * desktop (ORCAMENTOS.pas GerarExcelProdutos 2687: sequência, produto, descrição, unidade, quantidade, separada, fator,
 * unitário, desconto, total e tabela). Os filtros e a visibilidade são os da listagem (consultaDaTela).
 * Permissão da exportação da tela, a mesma do menu Exportar (App\Libraries\ListagemVendas::permissaoExportacao):
 * orçamentos 017.64 Exportação Excel; OS e contratos 017.08; pedidos 019.07.
 */

const P = () => bancoEmpresa.prefixo();
const LIMITE = 100000;
const CAMINHO_017 = PERMISSAO.novo.caminho;
const EXPORTACAO = {
	orcamentos: { codigo: '017.64', nome: 'Exportação Excel', caminho: CAMINHO_017 },
	os: PERMISSAO.relatorios_orcamentos,
	contratos: PERMISSAO.relatorios_orcamentos,
	pedidos: PERMISSAO.relatorios_pedidos,
};
const dataSql = (coluna, nome) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) AS ${nome}`;

module.exports.listar = async function (req, res) {
	try {
		const tela = String(req.query.tela || '');
		const permissao = EXPORTACAO[tela];
		if (permissao && !(await pode(permissao, req))) return semPermissao(res, 'exportar os produtos dos registros de venda', permissao);
		const consulta = await consultaDaTela(req, res);
		if (!consulta) return;
		const { valores, onde, juncoes } = consulta;
		const [{ registros, produtos, servicos }] = await consultar(`
			SELECT COUNT(*) registros,
			       COALESCE(SUM((SELECT COUNT(*) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO)), 0) produtos,
			       COALESCE(SUM((SELECT COUNT(*) FROM ${P()}_principal.ser_orca s WHERE s.ORCAMENTO = c.CODIGO)), 0) servicos
			  FROM ${P()}_principal.cad_orca c ${juncoes} WHERE ${onde}`, valores);
		const total = Number(produtos) + Number(servicos);
		if (req.query.somente_total === '1') return res.json({ total, registros: Number(registros) });
		if (total > LIMITE) return res.status(422).json({ message: `São ${total.toLocaleString('pt-BR')} itens: filtre menos registros (até ${LIMITE.toLocaleString('pt-BR')} itens por planilha).` });

		const cabecalho = `
			c.CODIGO AS codigo, c.TIPO AS tipo, c.SITUACAO AS situacao, c.FILIAL AS filial, ${dataSql('c.DATA_CADASTRO', 'data_cadastro')},
			${dataSql('c.DATA_VALIDADE', 'data_validade')}, ${dataSql('c.PREVISAO_ENTREGA', 'previsao_entrega')},
			c.CLIENTE AS cliente_codigo, TRIM(cl.NOME) AS cliente_nome, TRIM(cl.APELIDO) AS cliente_apelido, TRIM(cl.CPF) AS cliente_documento,
			TRIM(cl.CIDADE) AS cliente_cidade, TRIM(cl.ESTADO) AS cliente_uf,
			c.VENDEDOR AS vendedor_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) AS vendedor_nome, st.DESCRICAO AS status_nome`;
		const comuns = `
			FROM ${P()}_principal.cad_orca c ${juncoes}
			LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0`;
		const [linhasProdutos, linhasServicos] = await Promise.all([
			consultar(`
				SELECT ${cabecalho}, 'P' AS item_tipo, i.SEQUENCIA AS sequencia, i.PRODUTO AS item_codigo, TRIM(pr.DESCRICAO) AS descricao,
				       NULLIF(TRIM(pr.REFERENCIA), '') AS referencia, TRIM(m.DESCRICAO) AS marca, TRIM(i.UNIDADE) AS unidade, i.QUANTIDADE AS quantidade,
				       i.QTDE_SEPARADA AS separada, i.QTDE_FATURADA AS faturada, i.FATOR_QTDE AS fator_qtde, i.UNITARIO AS unitario, i.DESCONTO AS desconto,
				       i.TOTAL_LIQ AS total, i.TABELA AS tabela, TRIM(tb.DESCRICAO) AS tabela_nome, NULLIF(TRIM(i.COMPLEMENTO), '') AS complemento
				  ${comuns}
				  JOIN ${P()}_principal.pro_orca i ON i.ORCAMENTO = c.CODIGO
				  LEFT JOIN ${P()}_publico.cad_prod pr ON pr.CODIGO = i.PRODUTO
				  LEFT JOIN ${P()}_publico.cad_marc m ON m.CODIGO = pr.MARCA AND pr.MARCA > 0
				  LEFT JOIN ${P()}_publico.tab_precos tb ON tb.CODIGO = i.TABELA AND i.TABELA > 0
				 WHERE ${onde}`, valores),
			consultar(`
				SELECT ${cabecalho}, 'S' AS item_tipo, i.SEQUENCIA AS sequencia, i.SERVICO AS item_codigo, TRIM(sv.APLICACAO) AS descricao,
				       NULL AS referencia, NULL AS marca, 'SV' AS unidade, i.QUANTIDADE AS quantidade, 0 AS separada, i.QTDE_FATURADA AS faturada,
				       1 AS fator_qtde, i.UNITARIO AS unitario, i.DESCONTO AS desconto, (i.QUANTIDADE * i.UNITARIO - i.DESCONTO) AS total,
				       0 AS tabela, NULL AS tabela_nome, NULLIF(TRIM(i.COMPLEMENTO), '') AS complemento
				  ${comuns}
				  JOIN ${P()}_principal.ser_orca i ON i.ORCAMENTO = c.CODIGO
				  LEFT JOIN ${P()}_publico.cad_serv sv ON sv.CODIGO = i.SERVICO
				 WHERE ${onde}`, valores),
		]);
		const ordem = (a, b) => (Number(b.codigo) - Number(a.codigo)) || a.item_tipo.localeCompare(b.item_tipo) || (Number(a.sequencia) - Number(b.sequencia));
		const data = [...linhasProdutos, ...linhasServicos].sort(ordem).map((l) => {
			const bruto = numero(l.quantidade) * numero(l.unitario);
			return {
				...l,
				tipo_nome: TIPOS[l.tipo] || l.tipo,
				situacao_nome: SITUACOES[l.situacao] || l.situacao,
				quantidade: numero(l.quantidade), separada: numero(l.separada), faturada: numero(l.faturada), fator_qtde: numero(l.fator_qtde) || 1,
				unitario: numero(l.unitario), desconto: numero(l.desconto), total: Math.round(numero(l.total) * 100) / 100,
				desconto_perc: bruto > 0 ? Math.round((numero(l.desconto) / bruto) * 10000) / 100 : 0,
				item_tipo_nome: l.item_tipo === 'P' ? 'Produto' : 'Serviço',
			};
		});
		res.json({ total: data.length, registros: Number(registros), data });
	} catch (erro) {
		console.error('Erro ao listar itens dos registros de venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar os produtos dos registros.' });
	}
};

module.exports.EXPORTACAO = EXPORTACAO;
