const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Consultas das Informações p/Guia Recolhimento ICMS-ST: empresas, a lista das notas de compra (entrada) com a
 * situação da guia e a nota com os itens, os valores da guia e os pagamentos gerados (como o LocalizaNota do desktop).
 * `filiais` é a condição das empresas liberadas ao usuário (utils/filiais_usuario.condicao com a coluna da nota).
 */

const SPED = () => bancoEmpresa.banco('sped_efd');

/** Nota de compra (transação de compra e entrada) não cancelada. */
const NOTA_COMPRA = `n.CANCELADA <> 'S' AND tr.TIPO = 'C' AND tr.ENT_SAI = 'E'`;
const NOME = `IF(n.CLI_FOR = 'C', c.NOME, f.RAZAO_SOCIAL)`;
const UF = `IF(n.CLI_FOR = 'C', c.ESTADO, f.ESTADO)`;
const JUNCOES = () => `
	JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = n.FILIAL AND tr.CODIGO = n.TRANSACAO
	LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE
	LEFT JOIN ${b.PUB()}.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
	LEFT JOIN ${b.PUB()}.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR`;

/** Empresas liberadas ao usuário. */
async function opcoes({ filiaisEmpresa }) {
	const empresas = await b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e
		WHERE 1 = 1 ${filiaisEmpresa} ORDER BY e.FILIAL`);
	return { empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}` })), situacoes: t.SITUACOES };
}

/** Resumo da guia por nota (soma dos valores da guia e dos já ligados a título existente). */
const RESUMO_GUIA = () => `
	SELECT st.CHAVE_MVTO_ULT AS nota, SUM(st.VALOR_ICMS_ST) AS valor_guia,
	       SUM(IF(p.CODIGO IS NOT NULL, st.VALOR_ICMS_ST, 0)) AS valor_pagamento, COUNT(DISTINCT p.CODIGO) AS pagamentos
	FROM ${SPED()}.recuperacao_st st
	LEFT JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = st.LIG_ID_PAGAR AND st.LIG_ID_PAGAR <> 0
	WHERE st.GERADO_POR = 'GUIA' GROUP BY st.CHAVE_MVTO_ULT`;

/** Lista das notas de compra com a situação da guia. */
async function listar(q, { filiais }) {
	const f = regras.normalizarFiltros(q);
	const cond = [NOTA_COMPRA];
	const params = {};
	if (f.empresa) { cond.push('n.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.de) { cond.push('n.DATA_EMISSAO >= :de'); params.de = f.de; }
	if (f.ate) { cond.push('n.DATA_EMISSAO <= :ate'); params.ate = f.ate; }
	if (f.fornecedor) { cond.push(`n.CLI_FOR = 'F' AND n.CODIGO_CLI_FOR = :fornecedor`); params.fornecedor = f.fornecedor; }
	if (f.texto) {
		// Número (nota, código interno ou chave de 44 dígitos) pelos índices; texto no nome do fornecedor
		const so = f.texto.replace(/\D/g, '');
		if (/^\d+$/.test(f.texto)) {
			cond.push(so.length === 44 ? 'n.CHAVE_NFE = :chave' : '(n.NUMERO_NF = :numero OR n.CODIGO = :numero)');
			Object.assign(params, so.length === 44 ? { chave: so } : { numero: Number(so.slice(0, 15)) });
		} else {
			cond.push(`${NOME} LIKE :texto`);
			params.texto = `%${f.texto}%`;
		}
	}
	// "Com valores" e "com pagamento" partem das linhas da guia (poucas); "sem guia" e a ordem pela guia juntam o resumo
	const soComGuia = f.situacao === 'com_valores' || f.situacao === 'com_pagamento';
	if (f.situacao === 'sem_guia') cond.push('IFNULL(g.valor_guia, 0) = 0');
	if (f.situacao === 'com_valores') cond.push('g.valor_guia > g.valor_pagamento');
	if (f.situacao === 'com_pagamento') cond.push('g.pagamentos > 0');
	const comGuia = f.situacao !== 'todas' || f.ordem.campo === 'guia';
	// Com período, pelo índice da emissão (EMISSAO existe em todas as bases): sem isso o MySQL percorre todas as notas
	// das transações de compra e só depois filtra a data (2 s contra 0,1 s nas bases grandes)
	const indice = (f.de || f.ate) && !soComGuia && !params.numero && !params.chave ? ' FORCE INDEX (EMISSAO)' : '';
	const guia = comGuia ? `${soComGuia ? 'JOIN' : 'LEFT JOIN'} (${RESUMO_GUIA()}) g ON g.nota = n.CODIGO` : '';
	const de = `FROM ${b.PRI()}.cad_nf n${indice} ${JUNCOES()} ${guia}
		WHERE ${cond.join(' AND ')} ${filiais}`;
	const [cont] = await b.consultar(`SELECT COUNT(*) AS total ${de}`, params);
	const ordem = `${regras.ORDENACOES[f.ordem.campo]} ${f.ordem.direcao === 'asc' ? 'ASC' : 'DESC'}, n.CODIGO DESC`;
	const pagina = f.limit === -1 ? `LIMIT ${t.MAX_NOTAS}` : `LIMIT ${f.limit} OFFSET ${f.offset}`;
	const linhas = await b.consultar(`
		SELECT n.CODIGO AS codigo, n.FILIAL AS empresa, DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao,
		       DATE_FORMAT(IF(n.DATA_SAIDA_ENTRADA > '1900-01-01', n.DATA_SAIDA_ENTRADA, NULL), '%Y-%m-%d') AS entrada,
		       TRIM(s.NOME) AS serie, n.NUMERO_NF AS numero_nf, n.TOTAL_NF AS total, n.CODIGO_CLI_FOR AS fornecedor, TRIM(${NOME}) AS nome, ${UF} AS uf,
		       ${comGuia ? 'IFNULL(g.valor_guia, 0) AS valor_guia, IFNULL(g.valor_pagamento, 0) AS valor_pagamento, IFNULL(g.pagamentos, 0) AS pagamentos' : '0 AS valor_guia, 0 AS valor_pagamento, 0 AS pagamentos'}
		${de} ORDER BY ${ordem} ${pagina}`, params);
	const guias = comGuia ? null : await resumoDasNotas(linhas.map((l) => Number(l.codigo)));
	return {
		total: Number(cont.total) || 0,
		data: linhas.map((l) => {
			const g = guias ? guias.get(Number(l.codigo)) : null;
			const r = g || l;
			return { ...l, codigo: Number(l.codigo), total: b.r2(l.total), valor_guia: b.r2(r.valor_guia), valor_pagamento: b.r2(r.valor_pagamento), pagamentos: Number(r.pagamentos) || 0 };
		}),
	};
}

/** Resumo da guia só das notas da página (sem varrer a recuperação inteira). */
async function resumoDasNotas(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await b.consultar(`
		SELECT st.CHAVE_MVTO_ULT AS nota, SUM(st.VALOR_ICMS_ST) AS valor_guia, SUM(IF(p.CODIGO IS NOT NULL, st.VALOR_ICMS_ST, 0)) AS valor_pagamento,
		       COUNT(DISTINCT p.CODIGO) AS pagamentos
		FROM ${SPED()}.recuperacao_st st LEFT JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = st.LIG_ID_PAGAR AND st.LIG_ID_PAGAR <> 0
		WHERE st.GERADO_POR = 'GUIA' AND st.CHAVE_MVTO_ULT IN (:codigos) GROUP BY st.CHAVE_MVTO_ULT`, { codigos });
	linhas.forEach((l) => mapa.set(Number(l.nota), { valor_guia: Number(l.valor_guia) || 0, valor_pagamento: Number(l.valor_pagamento) || 0, pagamentos: Number(l.pagamentos) || 0 }));
	return mapa;
}

/** Cabeçalho da nota de compra (404 quando não é nota de compra válida ou de empresa não liberada). */
async function lerNota(codigo, { filiais }, tr) {
	const [n] = await b.consultar(`
		SELECT n.CODIGO AS codigo, n.FILIAL AS empresa, DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao, TRIM(s.NOME) AS serie, s.MODELO AS modelo,
		       n.NUMERO_NF AS numero_nf, n.TOTAL_NF AS total, n.CLI_FOR AS cli_for, n.CODIGO_CLI_FOR AS codigo_cli_for, TRIM(${NOME}) AS nome, ${UF} AS uf, n.CHAVE_NFE AS chave
		FROM ${b.PRI()}.cad_nf n ${JUNCOES()} WHERE n.CODIGO = :codigo AND ${NOTA_COMPRA} ${filiais}`, { codigo: Number(codigo) || 0 }, tr);
	if (!n) throw new ErroBaixa(404, 'Nota de compra não encontrada (cancelada, de outra transação ou de uma empresa não liberada para você).');
	return { ...n, codigo: Number(n.codigo), empresa: Number(n.empresa), total: b.r2(n.total), rotulo: regras.rotuloNota(n) };
}

/** Itens da nota com a recuperação de ST e o título ligado (a consulta do desktop, com o produto no vínculo). */
async function lerItens(codigo, tr, { travar = false } = {}) {
	if (travar) await b.consultar(`SELECT ID FROM ${SPED()}.recuperacao_st WHERE CHAVE_MVTO_ULT = :c FOR UPDATE`, { c: codigo }, tr);
	const linhas = await b.consultar(`
		SELECT mv.ITEM AS item, mv.PRODUTO AS produto, mv.QUANTIDADE AS quantidade, mv.VALOR_UNITARIO AS valor_unitario, mv.TOTAL AS total,
		       mv.UNIDADE AS unidade, mv.FATOR_QTDE AS fator_qtde, mv.FATOR_VAL AS fator_val, mv.ALIQ_ICMS AS aliq_icms, mv.ALIQ_SUBST AS aliq_subst,
		       mt.VALOR_ICMS AS valor_icms, mt.VALOR_SUBST AS valor_subst, st.ID AS st_id, st.QTDE_UTILIZADA AS qtde_utilizada,
		       st.VALOR_ICMS_ST AS valor_icms_st, st.GERADO_POR AS gerado_por, st.LIG_ID_PAGAR AS lig_id_pagar, st.ALIQ_ST_ULT_E AS aliq_st_ult_e,
		       TRIM(p.DESCRICAO) AS descricao, pg.CODIGO AS titulo_codigo, TRIM(pg.DOCUMENTO) AS titulo_documento
		FROM ${b.PRI()}.mvto_produtos mv
		LEFT JOIN ${b.PRI()}.mvto_tributos mt ON mt.CHAVE_MVTO = mv.CHAVE_MVTO AND mt.ITEM = mv.ITEM AND mt.PROD_SERV = 'P'
		LEFT JOIN ${SPED()}.recuperacao_st st ON st.CHAVE_MVTO_ULT = mv.CHAVE_MVTO AND st.ITEM = mv.ITEM AND st.PRODUTO = mv.PRODUTO
		LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = mv.PRODUTO
		LEFT JOIN ${b.FIN()}.ct_pagar pg ON pg.CODIGO = st.LIG_ID_PAGAR AND st.LIG_ID_PAGAR <> 0
		WHERE mv.CHAVE_MVTO = :c AND mv.TIPO = 'F' ORDER BY mv.ITEM LIMIT ${t.MAX_ITENS}`, { c: codigo }, tr);
	return regras.montarItens(linhas);
}

/** Pagamentos (títulos) gerados para a nota, com o que é preciso para mostrar e excluir. */
async function lerPagamentos(codigo, tr) {
	const linhas = await b.consultar(`
		SELECT p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento, p.FILIAL AS empresa, p.VALOR AS valor, p.VALOR_PAGO AS valor_pago,
		       DATE_FORMAT(IF(p.DATA_PGTO > '1900-01-01', p.DATA_PGTO, NULL), '%Y-%m-%d') AS data_pagamento,
		       DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(p.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento, p.COMPETENCIA AS competencia,
		       p.FORNECEDOR AS fornecedor, TRIM(f.RAZAO_SOCIAL) AS fornecedor_nome, p.TIPO_PAGAMENTO AS tipo_pagamento, TRIM(tp.NOME) AS tipo_pagamento_nome,
		       p.CENTRO_CUSTO AS plano, TRIM(pf.NOME) AS plano_nome, p.DEPART AS centro, TRIM(cc.NOME) AS centro_nome
		FROM ${b.FIN()}.ct_pagar p
		LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		LEFT JOIN ${b.FIN()}.tip_rece tp ON tp.CODIGO = p.TIPO_PAGAMENTO
		LEFT JOIN ${b.PRI()}.plano_financeiro pf ON pf.CODIGO = p.CENTRO_CUSTO
		LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = p.DEPART
		WHERE p.CODIGO IN (SELECT DISTINCT LIG_ID_PAGAR FROM ${SPED()}.recuperacao_st WHERE CHAVE_MVTO_ULT = :c AND LIG_ID_PAGAR <> 0)
		ORDER BY p.CODIGO`, { c: codigo }, tr);
	return linhas.map((l) => ({ ...l, codigo: Number(l.codigo), valor: b.r2(l.valor), valor_pago: b.r2(l.valor_pago), pago: Number(l.valor_pago) > 0 || Boolean(l.data_pagamento) }));
}

/**
 * A nota para a tela: cabeçalho, itens, totais, pagamentos e a sugestão do pagamento novo (os dados do último
 * pagamento da nota, como o desktop, ou a empresa da nota e o fornecedor vazio).
 */
async function detalhe(codigo, ctx) {
	const nota = await lerNota(codigo, ctx);
	const [itens, pagamentos] = await Promise.all([lerItens(nota.codigo), lerPagamentos(nota.codigo)]);
	const ultimo = pagamentos[pagamentos.length - 1];
	const sugestao = ultimo
		? { empresa: Number(ultimo.empresa) || nota.empresa, fornecedor: ultimo.fornecedor, fornecedor_nome: ultimo.fornecedor_nome, tipo_pagamento: ultimo.tipo_pagamento,
			tipo_pagamento_nome: ultimo.tipo_pagamento_nome, plano: ultimo.plano, plano_nome: ultimo.plano_nome, centro: ultimo.centro, centro_nome: ultimo.centro_nome }
		: { empresa: nota.empresa };
	return { nota, itens, totais: regras.totais(itens), pagamentos, sugestao, orfaos: itens.filter((i) => i.vinculo_orfao).length };
}

module.exports = { opcoes, listar, lerNota, lerItens, lerPagamentos, detalhe, SPED };
