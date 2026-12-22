const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Vínculo do retrabalho em compras e contas a pagar (docs/retrabalhos/vinculos.md): coluna RETRABALHO_ID em
 * principal.cad_comp (orçamentos/pedidos de compra), principal.solic_compra, solic_servico e solic_compra_sem_cadastro
 * (solicitações de produto, de serviço e de produto sem cadastro) e financeiro.ct_pagar (contas a pagar). NULL = sem retrabalho. Sem chave estrangeira: a gravação confere aqui (422) e o retrabalho
 * vinculado não é excluído (409, services/ppcp/retrabalho.js bloqueioExclusao).
 * Custo: os títulos a pagar vinculados somam no retrabalho como "Outros gastos vinculados", fora os títulos gerados
 * pelas despesas do próprio retrabalho (retrabalho_despesa.TITULO), que já entram em "Despesas". Orçamentos e
 * solicitações só aparecem para consulta. Os títulos das despesas NÃO recebem RETRABALHO_ID (o vínculo é o TITULO da
 * despesa): numa baixa parcial o título do restante copia as colunas e seria somado de novo.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => `${P()}_financeiro`;
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const SITUACOES = { A: 'Aberto', P: 'Em produção', E: 'Enviado', R: 'Resolvido' };
const ROTULO = 'Retrabalho';

const inteiro = (v) => { const n = parseInt(String(v === undefined || v === null ? '' : v).trim(), 10); return Number.isInteger(n) && n > 0 ? n : 0; };
const dinheiro = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Expressões SQL (`a` = apelido da tabela que tem RETRABALHO_ID). */
const SQL = {
	/** Texto do retrabalho para grid e exportação: "12 - Pedido 042.26.001-01 - Cliente". */
	texto: (a) => `(SELECT CONCAT_WS(' - ', rv.CODIGO,
			IF(rv.PEDIDO > 0, CONCAT('Pedido ', COALESCE(NULLIF(TRIM(ov.ID_INTERNA), ''), rv.PEDIDO)), IF(rv.OP > 0, CONCAT('OP ', rv.OP), NULL)),
			NULLIF(COALESCE(NULLIF(TRIM(cv.APELIDO), ''), TRIM(cv.NOME)), ''))
		FROM ${PRI()}.retrabalho rv
		LEFT JOIN ${PRI()}.cad_orca ov ON ov.CODIGO = rv.PEDIDO AND rv.PEDIDO > 0
		LEFT JOIN ${PUB()}.cad_clie cv ON cv.CODIGO = ov.CLIENTE AND ov.CLIENTE > 0
		WHERE rv.CODIGO = ${a}.RETRABALHO_ID)`,
	/** Títulos a pagar vinculados ao retrabalho `r` que não vieram das despesas dele (valor). */
	gastosVinculados: (a = 'r') => `(SELECT COALESCE(SUM(tp.VALOR), 0) FROM ${FIN()}.ct_pagar tp WHERE tp.RETRABALHO_ID = ${a}.CODIGO
		AND NOT EXISTS (SELECT 1 FROM ${PRI()}.retrabalho_despesa dx WHERE dx.RETRABALHO = ${a}.CODIGO AND dx.TITULO = tp.CODIGO))`,
};

/** Situações do orçamento/pedido de compra (as mesmas de controllers/compra/orcamento_compra.js). */
const SITUACOES_COMPRA = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado', BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};

/** Itens comuns dos catálogos de filtro avançado e de colunas das telas vinculadas (`a` = apelido). */
function campoFiltro(a) {
	return {
		rotulo: ROTULO, grupo: 'Retrabalho', tipo: 'numero', sql: `IFNULL(${a}.RETRABALHO_ID, 0)`,
		ajuda: 'Número do retrabalho (PPCP > Retrabalhos) vinculado; 0 = sem retrabalho.',
	};
}
function campoTemRetrabalho(a) {
	return { rotulo: 'Tem retrabalho vinculado', grupo: 'Retrabalho', tipo: 'sn', sql: `IF(IFNULL(${a}.RETRABALHO_ID, 0) > 0, 'S', 'N')` };
}
function coluna(a) {
	return { rotulo: ROTULO, grupo: 'Retrabalho', tipo: 'texto', sql: SQL.texto(a) };
}

/**
 * Confere o retrabalho informado na gravação. Vazio, 0 ou null = sem retrabalho.
 * Devolve { valor: número|null, erro: texto|'' } — erro quando não existe ou é de empresa não liberada ao usuário.
 * Campo que não veio no corpo (aplicativo, tela antiga): valor undefined = mantém o gravado. `atual` = o que já está
 * gravado no registro: continua aceito mesmo sendo de empresa não liberada a quem altera.
 */
async function validar(req, valor, { atual = 0, transaction } = {}) {
	if (valor === undefined) return { valor: undefined, erro: '' };
	if (valor !== null && String(valor).trim() !== '' && !/^\d+$/.test(String(valor).trim())) return { valor: null, erro: 'Retrabalho inválido.' };
	const codigo = inteiro(valor);
	if (!codigo) return { valor: null, erro: '' };
	if (codigo === inteiro(atual)) return { valor: codigo, erro: '' };
	const [r] = await consultar(`SELECT CODIGO codigo, FILIAL filial FROM ${PRI()}.retrabalho WHERE CODIGO = :codigo`, { codigo }, transaction);
	if (!r || (req && !(await filiais.liberada(req, r.filial)))) return { valor: null, erro: `Retrabalho ${codigo} não encontrado.` };
	return { valor: codigo, erro: '' };
}

/** Resumo para mostrar no formulário: { codigo, texto, situacao, situacao_nome } ou null. */
async function resumo(codigo, transaction) {
	const id = inteiro(codigo);
	if (!id) return null;
	const [r] = await consultar(`SELECT r.CODIGO codigo, r.SITUACAO situacao, r.PEDIDO pedido, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, r.OP op,
			NULLIF(COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)), '') cliente, TRIM(pr.DESCRICAO) produto
		FROM ${PRI()}.retrabalho r
		LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = r.PEDIDO AND r.PEDIDO > 0
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE AND o.CLIENTE > 0
		LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = r.PRODUTO AND r.PRODUTO > 0
		WHERE r.CODIGO = :id`, { id }, transaction);
	if (!r) return { codigo: id, texto: `${id} - retrabalho não encontrado`, situacao: null, situacao_nome: '' };
	const origem = Number(r.pedido) ? `Pedido ${r.id_interna || r.pedido}` : (Number(r.op) ? `OP ${r.op}` : '');
	return {
		codigo: Number(r.codigo), situacao: r.situacao, situacao_nome: SITUACOES[r.situacao] || r.situacao,
		texto: [r.codigo, origem, r.cliente].filter(Boolean).join(' - '), cliente: r.cliente || '', produto: r.produto || '',
	};
}

/** Solicitações de compra do retrabalho: produtos (P), serviços (S) e produtos sem cadastro ainda não convertidos (N). */
async function solicitacoesDe(req, id) {
	const nomes = { W: 'Aguardando', C: 'Em compra', A: 'Atendida', R: 'Rejeitada' };
	const [produtos, servicos, semCadastro] = await Promise.all([
		consultar(`SELECT s.CODIGO codigo, s.FILIAL filial, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, TRIM(pr.DESCRICAO) descricao, s.QUANTIDADE quantidade, s.SITUACAO situacao
			FROM ${PRI()}.solic_compra s LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = s.PRODUTO AND s.PRODUTO > 0
			WHERE s.RETRABALHO_ID = :id${await filiais.condicao(req, 's.FILIAL')} ORDER BY s.CODIGO DESC LIMIT 200`, { id }),
		consultar(`SELECT s.CODIGO codigo, s.FILIAL filial, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, TRIM(sv.APLICACAO) cadastro, s.DESCRICAO_LIVRE livre, s.QUANTIDADE quantidade, s.SITUACAO situacao
			FROM ${PRI()}.solic_servico s LEFT JOIN ${PUB()}.cad_serv sv ON sv.CODIGO = s.SERVICO AND s.SERVICO > 0
			WHERE s.RETRABALHO_ID = :id${await filiais.condicao(req, 's.FILIAL')} ORDER BY s.CODIGO DESC LIMIT 200`, { id }),
		consultar(`SELECT s.CODIGO codigo, s.FILIAL filial, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, s.DESCRICAO descricao, s.QUANTIDADE quantidade, s.SITUACAO situacao
			FROM ${PRI()}.solic_compra_sem_cadastro s
			WHERE s.RETRABALHO_ID = :id AND s.SOLIC_COMPRA = 0${await filiais.condicao(req, 's.FILIAL')} ORDER BY s.CODIGO DESC LIMIT 200`, { id }),
	]);
	const linha = (tipo) => (s) => ({
		tipo, chave: `${tipo}-${s.codigo}`, numero: tipo === 'P' ? String(s.codigo) : `${tipo}-${s.codigo}`, codigo: Number(s.codigo), filial: Number(s.filial), data: s.data,
		descricao: s.cadastro || s.livre || s.descricao || '', quantidade: Number(s.quantidade) || 0, situacao: s.situacao, situacao_nome: nomes[s.situacao] || s.situacao,
	});
	const lista = [...produtos.map(linha('P')), ...servicos.map(linha('S')), ...semCadastro.map(linha('N'))].sort((a, b) => String(b.data).localeCompare(String(a.data)));
	// Situação calculada, como na tela de solicitações (a gravada fica "A" já ao ligar com o orçamento)
	const calculadas = await require('../../controllers/compra/solicitacao_compra').comCalculo(lista);
	return calculadas.map((s, i) => { const situacao = s.situacao_calculada || lista[i].situacao; return { ...lista[i], situacao, situacao_nome: nomes[situacao] || situacao }; });
}

/**
 * Solicitação -> orçamento: o orçamento sem retrabalho recebe o das solicitações ligadas a ele, quando todas as que têm
 * retrabalho apontam para o mesmo (com retrabalhos diferentes fica sem, para o comprador escolher). Dentro da transação
 * de quem gera ou vincula. `solicitacoes` = [{ tipo: 'P'|'S', codigo }]. Devolve { codigo, texto } ou null.
 */
async function propagarParaOrcamento(orcamento, solicitacoes, transaction) {
	const codigos = (tipo) => [...new Set((solicitacoes || []).filter((s) => (s.tipo === 'S' ? 'S' : 'P') === tipo).map((s) => inteiro(s.codigo)).filter(Boolean))];
	const lidos = [];
	for (const [tipo, tabela] of [['P', 'solic_compra'], ['S', 'solic_servico']]) {
		const lista = codigos(tipo);
		if (lista.length) lidos.push(...(await consultar(`SELECT DISTINCT RETRABALHO_ID id FROM ${PRI()}.${tabela} WHERE CODIGO IN (:lista) AND RETRABALHO_ID > 0`, { lista }, transaction)));
	}
	const ids = [...new Set(lidos.map((l) => Number(l.id)))];
	if (ids.length !== 1) return null;
	const [, alteradas] = await db.query(`UPDATE ${PRI()}.cad_comp SET RETRABALHO_ID = :id WHERE CODIGO = :orcamento AND RETRABALHO_ID IS NULL`,
		{ replacements: { id: ids[0], orcamento: inteiro(orcamento) }, transaction, type: QueryTypes.UPDATE });
	return Number(alteradas) ? resumo(ids[0], transaction) : null;
}

/**
 * GET /retrabalho/:id/vinculados — orçamentos/pedidos de compra, solicitações e títulos a pagar com o retrabalho.
 * Só registros de empresas liberadas ao usuário. Os títulos trazem `de_despesa` (gerado por uma despesa do retrabalho,
 * que não soma de novo em "Outros gastos vinculados").
 */
async function vinculados(req, codigo) {
	const id = inteiro(codigo);
	const [orcamentos, solicitacoes, titulos] = await Promise.all([
		consultar(`SELECT cc.CODIGO codigo, cc.FILIAL filial, IF(cc.DATA_PEDIDO > '1900-01-01', 'pedido', 'orcamento') tipo,
				DATE_FORMAT(IF(cc.DATA_PEDIDO > '1900-01-01', cc.DATA_PEDIDO, cc.DATA_CADASTRO), '%Y-%m-%d') data,
				NULLIF(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)), '') fornecedor, cc.TOTAL_GERAL total, TRIM(cc.SITUACAO) situacao
			FROM ${PRI()}.cad_comp cc LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = cc.FORNECEDOR AND cc.FORNECEDOR > 0
			WHERE cc.RETRABALHO_ID = :id${await filiais.condicao(req, 'cc.FILIAL')} ORDER BY cc.CODIGO DESC LIMIT 200`, { id }),
		solicitacoesDe(req, id),
		consultar(`SELECT t.CODIGO codigo, t.FILIAL filial, TRIM(t.DOCUMENTO) documento, t.PARCELA parcela, DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') vencimento,
				t.VALOR valor, t.VALOR_PAGO valor_pago, IF(t.DATA_PGTO > '1900-01-01', DATE_FORMAT(t.DATA_PGTO, '%Y-%m-%d'), NULL) data_pagamento,
				NULLIF(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)), '') fornecedor,
				EXISTS (SELECT 1 FROM ${PRI()}.retrabalho_despesa d WHERE d.RETRABALHO = :id AND d.TITULO = t.CODIGO) de_despesa
			FROM ${FIN()}.ct_pagar t LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = t.FORNECEDOR AND t.FORNECEDOR > 0
			WHERE (t.RETRABALHO_ID = :id OR t.CODIGO IN (SELECT dt.TITULO FROM ${PRI()}.retrabalho_despesa dt WHERE dt.RETRABALHO = :id AND dt.TITULO > 0))${await filiais.condicao(req, 't.FILIAL')} ORDER BY t.VENCIMENTO DESC, t.CODIGO DESC LIMIT 200`, { id }),
	]);
	const tit = titulos.map((t) => ({ ...t, codigo: Number(t.codigo), filial: Number(t.filial), parcela: Number(t.parcela) || 0, valor: dinheiro(t.valor), valor_pago: dinheiro(t.valor_pago), de_despesa: !!Number(t.de_despesa) }));
	return {
		orcamentos: orcamentos.map((o) => ({ ...o, codigo: Number(o.codigo), filial: Number(o.filial), total: dinheiro(o.total), situacao_nome: SITUACOES_COMPRA[o.situacao] || o.situacao || '' })),
		solicitacoes,
		titulos: tit,
		gastos_vinculados: dinheiro(tit.filter((t) => !t.de_despesa).reduce((s, t) => s + t.valor, 0)),
	};
}

/** Total dos títulos vinculados (fora os das despesas) de um retrabalho, para os custos — todas as empresas. */
async function gastosVinculados(codigo, transaction) {
	const [l] = await consultar(`SELECT ${SQL.gastosVinculados('r')} v FROM ${PRI()}.retrabalho r WHERE r.CODIGO = :codigo`, { codigo: inteiro(codigo) }, transaction);
	return dinheiro(l && l.v);
}

/** Quantos registros usam o retrabalho (para barrar a exclusão): { orcamentos, solicitacoes, titulos }. */
async function usos(codigos, transaction) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(inteiro).filter(Boolean))];
	const mapa = new Map(lista.map((c) => [c, { orcamentos: 0, solicitacoes: 0, titulos: 0 }]));
	if (!lista.length) return mapa;
	const [o, s, sv, sn, t] = await Promise.all([
		consultar(`SELECT RETRABALHO_ID id, COUNT(*) n FROM ${PRI()}.cad_comp WHERE RETRABALHO_ID IN (:lista) GROUP BY RETRABALHO_ID`, { lista }, transaction),
		consultar(`SELECT RETRABALHO_ID id, COUNT(*) n FROM ${PRI()}.solic_compra WHERE RETRABALHO_ID IN (:lista) GROUP BY RETRABALHO_ID`, { lista }, transaction),
		consultar(`SELECT RETRABALHO_ID id, COUNT(*) n FROM ${PRI()}.solic_servico WHERE RETRABALHO_ID IN (:lista) GROUP BY RETRABALHO_ID`, { lista }, transaction),
		consultar(`SELECT RETRABALHO_ID id, COUNT(*) n FROM ${PRI()}.solic_compra_sem_cadastro WHERE SOLIC_COMPRA = 0 AND RETRABALHO_ID IN (:lista) GROUP BY RETRABALHO_ID`, { lista }, transaction),
		consultar(`SELECT RETRABALHO_ID id, COUNT(*) n FROM ${FIN()}.ct_pagar WHERE RETRABALHO_ID IN (:lista) GROUP BY RETRABALHO_ID`, { lista }, transaction),
	]);
	o.forEach((l) => { mapa.get(Number(l.id)).orcamentos = Number(l.n); });
	[...s, ...sv, ...sn].forEach((l) => { mapa.get(Number(l.id)).solicitacoes += Number(l.n); });
	t.forEach((l) => { mapa.get(Number(l.id)).titulos = Number(l.n); });
	return mapa;
}

/** Texto do bloqueio de exclusão pelos vínculos ('' se não houver). */
function textoUsos(u) {
	if (!u) return '';
	const partes = [];
	if (u.orcamentos) partes.push(`${u.orcamentos} orçamento(s)/pedido(s) de compra`);
	if (u.solicitacoes) partes.push(`${u.solicitacoes} solicitação(ões) de compra`);
	if (u.titulos) partes.push(`${u.titulos} conta(s) a pagar`);
	return partes.length ? `está vinculado a ${partes.join(', ')}` : '';
}

module.exports = { SQL, ROTULO, campoFiltro, campoTemRetrabalho, coluna, validar, resumo, vinculados, propagarParaOrcamento, gastosVinculados, usos, textoUsos, inteiro };
