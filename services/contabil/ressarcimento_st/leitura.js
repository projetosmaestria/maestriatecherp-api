const zlib = require('zlib');
const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ler, primeiro, filho, todos, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const { casarItens } = require('../../fiscal/credito_ibscbs/regras');
const regras = require('./regras');

/*
 * Ressarcimento de ICMS ST: leitura das notas (só SELECT). As saídas vêm do espelho fiscal, como o arquivo do SPED. As
 * compras vêm do espelho e, quando a nota não está nele (compra anterior ao uso do espelho), da nota do faturamento.
 * Só linhas de TIPO 'F' (faturamento): as outras linhas do mesmo item repetem a quantidade.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const ANOS_ENTRADAS = 5; // compras mais antigas não entram (prazo do crédito)
const LOTE = 500;
const { n } = regras;
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));
const data = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const semTabela = (e) => /doesn't exist|Unknown database|ER_NO_SUCH_TABLE|ER_BAD_DB_ERROR/i.test(String(e.message));

const VALIDA = "N.CANCELADA <> 'S' AND N.SITUACAO_NFE NOT IN ('C', 'D', 'R') AND IFNULL(N.ERRO_GRAV, '') <> 'S' AND N.NUMERO_NF > 0";

/** Itens de saída do mês no espelho (sem devolução de compra). No ADRC-ST (PR) o mês é o da emissão. */
async function lerSaidas(filial, inicio, fim, transaction, porEmissao = false) {
	const linhas = await b.consultar(`SELECT N.CODIGO id_nota, N.NUMERO_NF numero, ${data('N.DATA_EMISSAO')} data, M.CODIGO id_mvto, M.ITEM item, M.PRODUTO produto, M.CFOP cfop,
			N.CHAVE_NFE chave, N.CLI_FOR cli_for, N.CODIGO_CLI_FOR cod_cli_for, TRIM(N.ESTADO_CLI_FOR) uf_dest, TRIM(M.CST) cst, M.TOTAL total, M.VALOR_DESCONTO desconto,
			M.QUANTIDADE quantidade, T.VALOR_ICMS valor_icms, T.VALOR_SUBST valor_subst, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) modelo
		FROM ${PRI}.cad_nf_espelho N
		JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
		JOIN ${PRI}.mvto_produtos_espelho M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
		LEFT JOIN ${PRI}.mvto_tributos_espelho T ON T.CHAVE_MVTO = M.CHAVE_MVTO AND T.ITEM = M.ITEM AND T.PROD_SERV = 'P'
		WHERE N.FILIAL = :filial AND N.${porEmissao ? 'DATA_EMISSAO' : 'DATA_SAIDA_ENTRADA'} BETWEEN :inicio AND :fim AND ${VALIDA} AND S.GERAR = 'S'
			AND TR.ENT_SAI = 'S' AND TR.TIPO <> 'D' AND M.PRODUTO > 0 AND M.QUANTIDADE > 0
			AND NOT (S.ORIGEM <> 'T' AND TRIM(S.MODELO) = '55' AND N.SITUACAO_NFE = 'N')
		ORDER BY N.DATA_EMISSAO, N.CODIGO, M.ITEM`, { filial, inicio, fim }, transaction);
	const vistos = new Set();
	return linhas.filter((l) => !vistos.has(Number(l.id_mvto)) && vistos.add(Number(l.id_mvto)))
		.map((l) => ({ ...l, id_nota: Number(l.id_nota), id_mvto: Number(l.id_mvto), item: Number(l.item), produto: Number(l.produto), quantidade: n(l.quantidade), icms_destacado: n(l.valor_icms), cfop: String(l.cfop || '').replace(/\D/g, '') }));
}

const sqlCompras = (sufixo, extra) => `SELECT N.CODIGO id_nota, N.NUMERO_NF numero, N.CHAVE_NFE chave, ${data('N.DATA_SAIDA_ENTRADA')} data, ${data('N.DATA_EMISSAO')} emissao, M.CODIGO id_mvto, M.ITEM item, M.PRODUTO produto, TRIM(M.CST) cst, M.CFOP cfop,
		M.QUANTIDADE quantidade, M.TOTAL total, M.VALOR_DESCONTO desconto, T.BASE_ICMS base_icms, T.VALOR_ICMS valor_icms, T.BASE_SUBST base_subst, T.VALOR_SUBST valor_subst, T.VALOR_FCPST valor_fcpst
	FROM ${PRI}.mvto_produtos${sufixo} M
	JOIN ${PRI}.cad_nf${sufixo} N ON N.CODIGO = M.CHAVE_MVTO
	JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
	JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
	LEFT JOIN ${PRI}.mvto_tributos${sufixo} T ON T.CHAVE_MVTO = M.CHAVE_MVTO AND T.ITEM = M.ITEM AND T.PROD_SERV = 'P'
	WHERE M.PRODUTO IN (:produtos) AND M.TIPO = 'F' AND M.QUANTIDADE > 0 AND N.FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :fim
		AND ${VALIDA} AND S.GERAR = 'S' AND TRIM(S.MODELO) IN ('1', '1A', '01', '55') AND TR.ENT_SAI = 'E' AND TR.TIPO = 'C' ${extra}`;

/** Compras dos produtos (com e sem ST), da própria empresa, até o fim do mês. */
async function lerCompras(filial, produtos, fim, transaction) {
	const de = `${Number(fim.slice(0, 4)) - ANOS_ENTRADAS}${fim.slice(4, 7)}-01`;
	const mapa = new Map();
	for (const lote of lotes(produtos)) {
		const repl = { produtos: lote, filial, de, fim };
		const espelho = await b.consultar(sqlCompras('_espelho', ''), repl, transaction);
		const notas = await b.consultar(sqlCompras('', `AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`), repl, transaction);
		for (const l of [...espelho, ...notas]) if (!mapa.has(Number(l.id_mvto))) mapa.set(Number(l.id_mvto), { ...l, id_nota: Number(l.id_nota), id_mvto: Number(l.id_mvto), item: Number(l.item), produto: Number(l.produto), quantidade: n(l.quantidade) });
	}
	return [...mapa.values()];
}

/** Grupo do ICMS de cada item do XML da NF-e. */
function gruposIcms(xml) {
	const inf = primeiro(ler(xml), 'infNFe');
	const dest = filho(inf, 'dest');
	const destinatario = { doc_dest: String(valor(dest, 'CNPJ') || valor(dest, 'CPF') || ''), uf_dest: String(valor(filho(dest, 'enderDest'), 'UF') || '') };
	return todos(inf, 'det').map((det, i) => {
		const prod = filho(det, 'prod');
		const icms = filho(filho(det, 'imposto'), 'ICMS');
		const g = icms && icms.filhos[0];
		const v = (campo) => n(valor(g, campo));
		const base = v('vBCSTRet');
		const fcp = v('pFCPSTRet');
		// pST já soma o FCP; sem pST, a alíquota sai do ICMS do substituto mais o retido
		let aliquota = v('pST') > 0 ? v('pST') - fcp : 0;
		if (!aliquota && base > 0 && v('vICMSSubstituto') > 0 && v('vICMSSTRet') > 0) aliquota = ((v('vICMSSubstituto') + v('vICMSSTRet')) * 100) / base;
		return {
			item: Number(det.atributos.nItem) || i + 1, cst: String(valor(g, 'CST') || valor(g, 'CSOSN') || '').slice(0, 3), valor: n(valor(prod, 'vProd')), desconto: n(valor(prod, 'vDesc')),
			base_retida: base, aliquota_retida: regras.r2(aliquota), fcp_retido: v('vFCPSTRet'), aliquota_interna: v('pICMSST'), cfop: String(valor(prod, 'CFOP') || ''), ...destinatario,
		};
	});
}

/** XML das notas (o da nota lançada e, sem ele, o recebido pela manifestação): Map id_mvto → grupo do ICMS, ou o que `extrair` ler de cada item. */
async function lerXml(compras, transaction, extrair = gruposIcms) {
	const mapa = new Map();
	const notas = [...new Map(compras.map((c) => [c.id_nota, c.chave])).entries()];
	for (const lote of lotes(notas)) {
		const codigos = lote.map(([c]) => c);
		const xmls = new Map();
		for (const l of await b.consultar(`SELECT FATUR nota, XML_NFE xml FROM ${PRI}.xml_fatur WHERE FATUR IN (:codigos) AND LENGTH(XML_NFE) > 100`, { codigos }, transaction)) xmls.set(Number(l.nota), l.xml);
		const faltam = lote.filter(([c, chave]) => !xmls.has(c) && String(chave || '').length === 44);
		if (faltam.length) {
			try {
				const recebidos = await b.consultar(`SELECT D.CHAVE_NFE chave, X.XML_GZ gz FROM ${PRI}.nfe_destinadas D JOIN ${PRI}.dfe_documento_xml X ON X.NFE_DESTINADAS_ID = D.ID AND X.TIPO = 'COMPLETO'
					WHERE D.CHAVE_NFE IN (:chaves)`, { chaves: faltam.map(([, chave]) => chave) }, transaction);
				for (const r of recebidos) for (const [c, chave] of faltam) if (chave === r.chave) { try { xmls.set(c, zlib.gunzipSync(Buffer.from(r.gz)).toString('utf8')); } catch (e) { /* gravado pela metade: fica sem XML */ } }
			} catch (e) { if (!semTabela(e)) throw e; }
		}
		if (!xmls.size) continue;
		// Casa com todos os itens da nota (não só os dos produtos lidos), para não confundir itens de mesmo valor
		const itens = await b.consultar(`SELECT CHAVE_MVTO nota, CODIGO id_mvto, TOTAL total FROM ${PRI}.mvto_produtos WHERE CHAVE_MVTO IN (:notas) AND TIPO = 'F' ORDER BY CHAVE_MVTO, ITEM`, { notas: [...xmls.keys()] }, transaction);
		for (const [nota, xml] of xmls) {
			let grupos;
			try { grupos = extrair(xml); } catch (e) { continue; }
			const casados = casarItens(grupos, itens.filter((i) => Number(i.nota) === nota).map((i) => ({ produto: Number(i.id_mvto), total: n(i.total) })));
			for (const g of grupos) if (casados.has(g.item)) mapa.set(casados.get(g.item), g);
		}
	}
	return mapa;
}

/** Saldo do SAX desktop (sped_efd.recuperacao_st): Map 'nota|item|produto' → { usada, guia }. Base sem a tabela: vazio. */
async function lerDesktop(notas, transaction) {
	const mapa = new Map();
	try {
		for (const lote of lotes(notas)) {
			// As linhas repetidas da mesma nota e item são de outros tipos de movimento: vale a maior, não a soma
			const linhas = await b.consultar(`SELECT CHAVE_MVTO_ULT nota, ITEM item, PRODUTO produto, MAX(QTDE_UTILIZADA) usada, MAX(IF(GERADO_POR = 'GUIA', VALOR_ICMS_ST, 0)) valor, MAX(ALIQ_ST_ULT_E) aliquota
				FROM ${SPED}.recuperacao_st WHERE CHAVE_MVTO_ULT IN (:lote) GROUP BY CHAVE_MVTO_ULT, ITEM, PRODUTO`, { lote }, transaction);
			for (const l of linhas) mapa.set(`${l.nota}|${l.item}|${l.produto}`, { usada: n(l.usada), guia: { valor: n(l.valor), aliquota: n(l.aliquota) } });
		}
	} catch (e) { if (!semTabela(e)) throw e; }
	return mapa;
}

/** O que pode mudar o resultado e precisa de conferência: notas fora do espelho e devoluções de clientes. */
async function lerConferencias(filial, inicio, fim, produtos, transaction, porEmissao = false) {
	const [fora] = await b.consultar(`SELECT COUNT(*) n FROM ${PRI}.cad_nf N JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		WHERE N.FILIAL = :filial AND N.${porEmissao ? 'DATA_EMISSAO' : 'DATA_SAIDA_ENTRADA'} BETWEEN :inicio AND :fim AND ${VALIDA} AND S.GERAR = 'S'
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`, { filial, inicio, fim }, transaction);
	const devolucoes = produtos.length && !porEmissao ? await b.consultar(`SELECT DISTINCT N.NUMERO_NF numero FROM ${PRI}.cad_nf_espelho N
		JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
		JOIN ${PRI}.mvto_produtos_espelho M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
		WHERE N.FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim AND ${VALIDA} AND TR.ENT_SAI = 'E' AND TR.TIPO = 'D' AND M.PRODUTO IN (:produtos)
		ORDER BY N.NUMERO_NF LIMIT 50`, { filial, inicio, fim, produtos }, transaction) : [];
	return { foraDoEspelho: n(fora && fora.n), devolucoes: devolucoes.map((d) => n(d.numero)) };
}

/**
 * Devoluções dos produtos emitidas no período, com as notas que cada uma referencia (item, cabeçalho e notas referidas).
 * entSai = 'E' devolução do cliente | 'S' devolução ao fornecedor.
 */
async function lerDevolucoes(filial, entSai, produtos, inicio, fim, transaction) {
	const mapa = new Map();
	for (const lote of lotes(produtos)) {
		const linhas = await b.consultar(`SELECT N.NUMERO_NF numero, ${data('N.DATA_EMISSAO')} data, M.CODIGO id_mvto, M.PRODUTO produto, M.QUANTIDADE quantidade,
				N.CODIGO id_nota, N.CHAVE_NFE chave, N.CLI_FOR cli_for, N.CODIGO_CLI_FOR cod_cli_for, TRIM(N.ESTADO_CLI_FOR) uf_dest, M.ITEM item, M.CFOP cfop, TRIM(M.CST) cst, M.TOTAL total, M.VALOR_DESCONTO desconto, M.CODIGO_NF_REFERENCIADA nota_item, N.NF_DEVOLVIDA nota_cabecalho,
				(SELECT GROUP_CONCAT(DISTINCT R.REFERENCIADO) FROM ${PRI}.fatur_refer R WHERE R.REFERENCIADOR = N.CODIGO) referidas
			FROM ${PRI}.mvto_produtos M
			JOIN ${PRI}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
			JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
			JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
			WHERE M.PRODUTO IN (:lote) AND M.TIPO = 'F' AND M.QUANTIDADE > 0 AND N.FILIAL = :filial AND N.DATA_EMISSAO BETWEEN :inicio AND :fim AND ${VALIDA} AND S.GERAR = 'S'
				AND TR.ENT_SAI = :entSai AND TR.TIPO = 'D' AND NOT (S.ORIGEM <> 'T' AND TRIM(S.MODELO) = '55' AND N.SITUACAO_NFE = 'N')
			ORDER BY N.DATA_EMISSAO, M.CODIGO`, { lote, filial, entSai, inicio, fim }, transaction);
		for (const l of linhas) mapa.set(Number(l.id_mvto), { ...l, id_mvto: Number(l.id_mvto), id_nota: Number(l.id_nota), item: Number(l.item), numero: Number(l.numero), produto: Number(l.produto), quantidade: n(l.quantidade), notas_referidas: String(l.referidas || '').split(',').filter(Boolean) });
	}
	return [...mapa.values()];
}

/**
 * O que o ADRC-ST do mês pede e o SAX Web ainda não gera: notas de venda interna de produto com ST retido, para consumidor
 * final e para o Simples Nacional, e notas de entrada por transferência dos produtos.
 */
async function lerForaDoAdrc(filial, inicio, fim, produtos, transaction) {
	const consumidor = "(N.PARA_CONSUMO = 'S' OR IFNULL(C.FIS_JUR, '') = 'F')";
	const [v] = await b.consultar(`SELECT COUNT(DISTINCT IF(${consumidor}, N.CODIGO, NULL)) consumidor, COUNT(DISTINCT IF(NOT ${consumidor} AND C.REGIME_TRIBUT IN ('S', 'SE'), N.CODIGO, NULL)) simples
		FROM ${PRI}.cad_nf_espelho N
		JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
		JOIN ${PRI}.mvto_produtos_espelho M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
		LEFT JOIN ${PUB}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
		WHERE N.FILIAL = :filial AND N.DATA_EMISSAO BETWEEN :inicio AND :fim AND ${VALIDA} AND S.GERAR = 'S' AND TR.ENT_SAI = 'S' AND TR.TIPO <> 'D' AND M.CFOP LIKE '5%'
			AND (TRIM(M.CST) = '60' OR TRIM(M.CST) REGEXP '^([0-9]60|[0-9]?500)$')`, { filial, inicio, fim }, transaction);
	const [t] = produtos.length ? await b.consultar(`SELECT COUNT(DISTINCT N.CODIGO) notas FROM ${PRI}.cad_nf N JOIN ${PRI}.mvto_produtos M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
		WHERE N.FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim AND ${VALIDA} AND M.PRODUTO IN (:produtos) AND REPLACE(M.CFOP, '.', '') IN ('1151', '1152', '1408', '1409', '1658', '1659')`, { filial, inicio, fim, produtos }, transaction) : [];
	return { consumidor: n(v && v.consumidor), simples: n(v && v.simples), transferencias: n(t && t.notas) };
}

async function lerEmpresa(filial, transaction) {
	const [e] = await b.consultar(`SELECT E.FILIAL filial, UPPER(TRIM(E.ESTADO)) uf, E.REGIME_TRIBUT regime, IFNULL(P.ressarcimento_st_ajuste_rs, 'N') ajuste_rs
		FROM ${PRI}.empresas E LEFT JOIN ${PRI}.empresa_parametros P ON P.empresa_id = E.FILIAL WHERE E.FILIAL = :filial LIMIT 1`, { filial }, transaction);
	return e || null;
}

module.exports = { PRI, PUB, lotes, lerSaidas, lerCompras, gruposIcms, lerXml, lerDesktop, lerConferencias, lerDevolucoes, lerForaDoAdrc, lerEmpresa };
