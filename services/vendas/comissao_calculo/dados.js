/*
 * Leitura do que o cálculo da comissão precisa (as mesmas tabelas que o desktop lê). SQL fixo: só códigos numéricos
 * entram como parâmetro (:nome) e os nomes dos bancos vêm de `bancos` ({ pri, pub, fin }), nunca da tela.
 *
 * `consultar(sql, parametros)` devolve as linhas: na API é b.consultar com a transação; no script de comparação, uma
 * conexão só de leitura. Assim o mesmo código serve aos dois.
 */

const N = (v) => Number(v) || 0;
const S = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();

const PARAMETROS = ['BASE_COMIS', 'COMISSAO_VALOR_BRUTO_ITEM', 'TIPO_PGTO_COMIS', 'COMISSAO_POR_FAIXA_DE_VALOR', 'PERIODO_COMISSAO_FAIXA_VALORES',
	'BASE_COMPART', 'BASE_PEDIDO_COMPART', 'LIMIT_COMIS', 'COMIS_ORC'];
const PADRAO = { BASE_COMIS: 'V', COMISSAO_VALOR_BRUTO_ITEM: 'N', TIPO_PGTO_COMIS: 'F', COMISSAO_POR_FAIXA_DE_VALOR: 'N', PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_LANCAMENTO', BASE_COMPART: 'D', BASE_PEDIDO_COMPART: 'D', LIMIT_COMIS: 'S', COMIS_ORC: 'N' };
// Data da comissão a pagar que define o mês da faixa (uComissaoUtils.pas 1020-1025)
const CAMPO_PERIODO = { DATA_LANCAMENTO: 'DATA_CADASTRO', DATA_LIBERACAO: 'DATA_LIB', DATA_PAGAMENTO: 'DATA_PGTO', DATA_VENCIMENTO: 'VENCIMENTO' };

function criar(consultar, bancos) {
	const { pri, pub, fin } = bancos;

	async function parametros() {
		const [linha] = await consultar(`SELECT * FROM ${pri}.parametros LIMIT 1`, {});
		const p = {};
		for (const c of PARAMETROS) p[c] = linha && linha[c] !== undefined && linha[c] !== null && String(linha[c]).trim() !== '' ? S(linha[c]) : PADRAO[c];
		return p;
	}

	async function regras() {
		const lista = await consultar(`SELECT * FROM ${pri}.regras_comis ORDER BY CODIGO`, {});
		const itens = await consultar(`SELECT TIPO, COD_ITEM, AUX, REGRA FROM ${pri}.itens_regra_comis`, {});
		let faixas = [];
		try {
			faixas = await consultar(`SELECT REGRA_COMISSAO_ID, VALOR_ATE, PERCENTUAL_COMISSAO FROM ${pri}.faixa_valores_regra_comissao ORDER BY VALOR_ATE`, {});
		} catch (e) { faixas = []; }
		const porRegra = new Map(lista.map((r) => [N(r.CODIGO), Object.assign(r, { itens: [], faixas: [] })]));
		for (const i of itens) { const r = porRegra.get(N(i.REGRA)); if (r) r.itens.push(i); }
		for (const f of faixas) { const r = porRegra.get(N(f.REGRA_COMISSAO_ID)); if (r) r.faixas.push(f); }
		return lista;
	}

	async function cliente(codigo) {
		const linhas = await consultar(`SELECT C.CODIGO, C.ESTADO, C.FIS_JUR, C.CONSUMIDOR_FINAL, C.ATIV_EMPR, CS.SUBREGIAO, SR.REGIAO
			FROM ${pub}.cad_clie C
			LEFT JOIN ${pub}.clientes_subregiao CS ON CS.CLIENTE = C.CODIGO
			LEFT JOIN ${pub}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO
			WHERE C.CODIGO = :codigo ORDER BY CS.CODIGO LIMIT 1`, { codigo: N(codigo) });
		const c = linhas[0];
		if (!c) return { existe: false, estado: '', regiao: 0, subregiao: 0 };
		return { existe: true, estado: c.ESTADO, fis_jur: c.FIS_JUR, consumidor_final: c.CONSUMIDOR_FINAL, ativ_empr: c.ATIV_EMPR, regiao: N(c.REGIAO), subregiao: N(c.SUBREGIAO) };
	}

	async function empresaEstado(filial) {
		const [e] = await consultar(`SELECT ESTADO FROM ${pri}.empresas WHERE FILIAL = :filial LIMIT 1`, { filial: N(filial) });
		return e ? e.ESTADO : '';
	}

	async function cadastroProdutos(linhas) {
		const codigos = [...new Set(linhas.map((l) => N(l.PRODUTO)).filter(Boolean))];
		const forn = codigos.length ? await consultar(`SELECT PRODUTO, FORNECEDOR FROM ${pri}.for_prod WHERE PRODUTO IN (:codigos)`, { codigos }) : [];
		for (const l of linhas) {
			l.cadastro = {
				grupo: N(l.GRUPO), subgrupo: N(l.SUBGRUPO), marca: N(l.MARCA), class_fiscal: N(l.CLASS_FISCAL), tipo: N(l.TIPO_PROD),
				fornecedores: forn.filter((f) => N(f.PRODUTO) === N(l.PRODUTO)).map((f) => N(f.FORNECEDOR)),
			};
		}
		return linhas;
	}

	/** Tudo o que o cálculo de uma nota precisa (ver nota.js). */
	async function nota(codigo, { regrasCarregadas, parametrosCarregados, vendedor = 0 } = {}) {
		const [n] = await consultar(`SELECT N.CODIGO, N.FILIAL, N.CODIGO_CLI_FOR, N.CLI_FOR, N.DEPART, N.TRANSACAO, N.SERIE AS COD_SERIE, N.FORMA_PAGAMENTO,
				N.PRAZO_MEDIO, N.BASE_ICMS, N.VALOR_ICMS, N.TOTAL_PRODUTOS, N.TOTAL_SERVICOS, N.DESC_PROD, N.DESC_SERV, N.NF_DEVOLVIDA,
				N.CANCELADA, N.SITUACAO_NFE, N.NUMERO_NF, N.DATA_SAIDA_ENTRADA, N.DATA_EMISSAO,
				T.TIPO, T.ENT_SAI, T.REFERENCIAR, T.COMISSAO, T.CONSIDERAR_ORIGEM, T.COMIS_CORTESIA_PROD, T.COMIS_GARANTIA_PROD, T.COMIS_REPASSE_PROD,
				T.COMIS_CORTESIA_SERV, T.COMIS_GARANTIA_SERV, T.COMIS_REPASSE_SERV, D.COMISSAO AS COMISSAO_DEVOLVIDA,
				C.PERC_ACRESC AS JUROS_CLI, F.ACRESCIMO AS JUROS_PGTO
			FROM ${pri}.cad_nf N
			LEFT JOIN ${pri}.cad_nf ND ON ND.CODIGO = N.NF_DEVOLVIDA
			LEFT JOIN ${pri}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			LEFT JOIN ${pri}.transacoes D ON D.FILIAL = ND.FILIAL AND D.CODIGO = ND.TRANSACAO
			LEFT JOIN ${pub}.cad_fpgt F ON T.TIPO <> 'D' AND F.CODIGO = N.FORMA_PAGAMENTO
			LEFT JOIN ${pub}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
			WHERE N.CODIGO = :codigo`, { codigo: N(codigo) });
		if (!n) return null;
		const produtos = await cadastroProdutos(await consultar(`SELECT PD.ITEM, PD.PRODUTO, PD.STATUS, PD.VALOR_UNITARIO AS UNITARIO, PD.QUANTIDADE,
				PD.VALOR_DESCONTO AS DESCONTO, PD.COD_TABELA, PD.PRECO_TABELA, PD.CUSTO_MEDIO, PD.ULT_CUSTO,
				CP.GRUPO, CP.SUBGRUPO, CP.MARCA, CP.CLASS_FISCAL, CP.TIPO AS TIPO_PROD, TRIM(CP.DESCRICAO) AS DESCRICAO
			FROM ${pri}.mvto_produtos PD LEFT JOIN ${pub}.cad_prod CP ON CP.CODIGO = PD.PRODUTO
			WHERE PD.TIPO = 'F' AND PD.CHAVE_MVTO = :codigo ORDER BY PD.ITEM`, { codigo: N(codigo) }));
		const servicos = await consultar(`SELECT PD.ITEM, PD.SERVICO, PD.STATUS, PD.VALOR_UNITARIO AS UNITARIO, PD.QUANTIDADE, PD.VALOR_DESCONTO AS DESCONTO,
				PD.PRECO_TABELA, PD.CUSTO_MEDIO, PD.ULT_CUSTO, CS.GRUPO, TRIM(CS.APLICACAO) AS DESCRICAO
			FROM ${pri}.mvto_servicos PD LEFT JOIN ${pub}.cad_serv CS ON CS.CODIGO = PD.SERVICO
			WHERE PD.CHAVE_MVTO = :codigo ORDER BY PD.ITEM`, { codigo: N(codigo) });
		for (const s of servicos) s.cadastro = { grupo: N(s.GRUPO) };
		const vendedores = await consultar(`SELECT VO.CODIGO, VO.VENDEDOR, VO.SEQ, VO.COMISSIONADO, V.COMISSIONADO AS COMISSIONADO_ATUAL, V.TIPO, V.CLIENTE_ID
			FROM ${pri}.vend_nf VO LEFT JOIN ${pub}.cad_vend V ON V.CODIGO = VO.VENDEDOR
			WHERE VO.COD_NF = :codigo ORDER BY VO.SEQ, VO.CODIGO`, { codigo: N(codigo) });
		// Títulos: os da nota; na devolução que referencia outra nota, os da nota devolvida
		const devolveReferencia = S(n.TIPO) === 'D' && S(n.REFERENCIAR) === 'S';
		const notaTitulos = devolveReferencia ? N(n.NF_DEVOLVIDA) : N(codigo);
		const titulos = notaTitulos ? await consultar(`SELECT CODIGO, PARCELA, TIPO_RECEBIMENTO, VALOR, VALOR_PAGO, PARCIAL
			FROM ${fin}.ct_receb WHERE CHAVE_MVTO = :nota ORDER BY CODIGO`, { nota: notaTitulos }) : [];
		let devolvida = null;
		if (N(n.NF_DEVOLVIDA) > 0) {
			const itens = await consultar(`SELECT VEND, CHAVE, TIPO, BASE, COMISSAO FROM ${pri}.comis_ger WHERE COD_NF = :dev AND TIPO = 'P'`, { dev: N(n.NF_DEVOLVIDA) });
			const cred = await consultar(`SELECT 1 AS x FROM ${fin}.cred_clie WHERE NOTA_ID = :dev LIMIT 1`, { dev: N(n.NF_DEVOLVIDA) });
			devolvida = { itens, tem_credito: cred.length > 0 };
		}
		const p = parametrosCarregados || await parametros();
		const dados = {
			parametros: p, nota: n, empresa_estado: await empresaEstado(n.FILIAL), cliente: await cliente(n.CODIGO_CLI_FOR),
			produtos, servicos, vendedores, titulos, regras: regrasCarregadas || await regras(), devolvida,
		};
		if (p.COMISSAO_POR_FAIXA_DE_VALOR === 'S') dados.base_periodo = await basePeriodo(codigo, p, vendedor);
		return dados;
	}

	/**
	 * Total da base no mês (faixa de valores), como a segunda passada do gerador (uComissaoUtils.pas 1018-1107): para
	 * cada comissão a pagar da nota, a soma da base de todas as comissões do mesmo mês (do vendedor, se o gerador foi
	 * filtrado por vendedor). Devolve { [COD_REC]: total }.
	 */
	async function basePeriodo(codigo, p, vendedor = 0) {
		const campo = CAMPO_PERIODO[p.PERIODO_COMISSAO_FAIXA_VALORES] || 'DATA_CADASTRO';
		const recs = await consultar(`SELECT DISTINCT IFNULL(COD_REC, 0) AS rec, DATE_FORMAT(${campo}, '%Y%m') AS periodo FROM ${pri}.comis_pgto WHERE COD_NF = :codigo`, { codigo: N(codigo) });
		const r = {};
		for (const x of recs) {
			if (r[N(x.rec)] !== undefined) continue;
			const [s] = await consultar(`SELECT SUM(BASE) AS base FROM ${pri}.comis_pgto WHERE DATE_FORMAT(${campo}, '%Y%m') = :periodo ${N(vendedor) ? 'AND VEND = :vendedor' : ''}`,
				{ periodo: x.periodo, vendedor: N(vendedor) });
			r[N(x.rec)] = N(s && s.base);
		}
		return r;
	}

	/** Tudo o que o cálculo de um orçamento/pedido precisa (ver pedido.js). */
	async function pedido(codigo, { regrasCarregadas, parametrosCarregados } = {}) {
		const [o] = await consultar(`SELECT CO.CODIGO, CO.CLIENTE, CO.DEPART, CO.FILIAL, CO.FORMA_PAGAMENTO, CO.PRAZO_MEDIO,
				CO.TOTAL_PRODUTOS, CO.TOTAL_SERVICOS, CO.DESC_PROD, CO.DESC_SERV, C.PERC_ACRESC AS JUROS_CLI, F.ACRESCIMO AS JUROS_PGTO
			FROM ${pri}.cad_orca CO
			LEFT JOIN ${pub}.cad_fpgt F ON F.CODIGO = CO.FORMA_PAGAMENTO
			LEFT JOIN ${pub}.cad_clie C ON C.CODIGO = CO.CLIENTE
			WHERE CO.CODIGO = :codigo`, { codigo: N(codigo) });
		if (!o) return null;
		const produtos = await cadastroProdutos(await consultar(`SELECT PO.SEQUENCIA, PO.PRODUTO, PO.APROVADO, PO.UNITARIO, PO.QUANTIDADE, PO.DESCONTO, PO.TABELA,
				PO.PRECO_TABELA, PO.CUSTO_MEDIO, PO.ULT_CUSTO, PO.VALOR_ICMS, CP.GRUPO, CP.SUBGRUPO, CP.MARCA, CP.CLASS_FISCAL, CP.TIPO AS TIPO_PROD,
				TRIM(CP.DESCRICAO) AS DESCRICAO
			FROM ${pri}.pro_orca PO LEFT JOIN ${pub}.cad_prod CP ON CP.CODIGO = PO.PRODUTO
			WHERE PO.ORCAMENTO = :codigo ORDER BY PO.SEQUENCIA`, { codigo: N(codigo) }));
		const servicos = await consultar(`SELECT SO.SEQUENCIA, SO.SERVICO, SO.APROVADO, SO.UNITARIO, SO.QUANTIDADE, SO.DESCONTO, SO.PRECO_TABELA, SO.CUSTO_MEDIO,
				SO.ULT_CUSTO, CS.GRUPO, TRIM(CS.APLICACAO) AS DESCRICAO
			FROM ${pri}.ser_orca SO LEFT JOIN ${pub}.cad_serv CS ON CS.CODIGO = SO.SERVICO
			WHERE SO.ORCAMENTO = :codigo ORDER BY SO.SEQUENCIA`, { codigo: N(codigo) });
		for (const s of servicos) s.cadastro = { grupo: N(s.GRUPO) };
		const vendedores = await consultar(`SELECT VO.CODIGO, VO.VENDEDOR, VO.SEQ, VO.COMISSIONADO, V.COMISSIONADO AS COMISSIONADO_ATUAL, V.TIPO, V.CLIENTE_ID
			FROM ${pri}.vend_orca VO LEFT JOIN ${pub}.cad_vend V ON V.CODIGO = VO.VENDEDOR
			WHERE VO.ORCAMENTO = :codigo ORDER BY VO.SEQ, VO.CODIGO`, { codigo: N(codigo) });
		const parcelas = await consultar(`SELECT CODIGO, PARCELA, VALOR, TIPO_RECEB FROM ${pri}.par_orca WHERE ORCAMENTO = :codigo ORDER BY CODIGO`, { codigo: N(codigo) });
		return {
			parametros: parametrosCarregados || await parametros(), orcamento: o, empresa_estado: await empresaEstado(o.FILIAL), cliente: await cliente(o.CLIENTE),
			produtos, servicos, vendedores, parcelas, regras: regrasCarregadas || await regras(),
		};
	}

	return { parametros, regras, nota, pedido, cliente, basePeriodo };
}

module.exports = { criar, CAMPO_PERIODO, PARAMETROS };
