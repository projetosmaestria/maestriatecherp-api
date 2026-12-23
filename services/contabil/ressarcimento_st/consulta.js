const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const filtros = require('../../../controllers/contabil/ressarcimento_st_filtros');
const { ErroRessarcimento, avisosDaApuracao } = require('./index');
const { UFS, INFORMAVEIS, n, r2 } = require('./regras');
const { PRI, lotes } = require('./leitura');

/*
 * Ressarcimento de ICMS ST: leitura para a tela (listagem, apuração, itens e compras). O cálculo e a gravação ficam em
 * index.js. Compra ligada a um item com quantidade 0 = falta o valor dela.
 */

const PUB = bancoEmpresa.banco('publico');
const { SQL, SITUACOES, METODOS, MOTIVOS } = filtros;
const SITUACOES_ITEM = { CALCULADO: 'Calculado', ENTRADA_SEM_VALOR: 'Compra sem o valor do ST', SALDO_INSUFICIENTE: 'Falta quantidade nas compras', SEM_ICMS_DESTACADO: 'Venda sem ICMS destacado' };
const ORIGENS = { NOTA: 'Destacado na nota', XML: 'Lido do XML', GUIA: 'Guia de recolhimento', INFORMADA: 'Informado', PENDENTE: 'Falta informar', VALOR_COMPRA: 'Alíquota sobre o valor da compra' };
const texto = (v) => String(v ?? '').trim();
const dataSql = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const pagina = (q, padrao) => {
	const limite = q.limit === undefined ? padrao : parseInt(q.limit, 10);
	return limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
};
const lista = (v, validos) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => validos[x]);

// Função: o banco é o da empresa da requisição, não o de quando o arquivo carrega
const FROM = () => `${PRI}.ressarcimento_st_apuracao a
	LEFT JOIN ${PRI}.empresas e ON e.FILIAL = a.FILIAL
	LEFT JOIN ${PUB}.cad_vend ua ON ua.CODIGO = a.ID_USUARIO
	LEFT JOIN ${PUB}.cad_vend uf ON uf.CODIGO = a.ID_USUARIO_FECHAMENTO`;
const SELECT = `a.ID codigo, a.FILIAL filial, ${SQL.EMPRESA} empresa, a.ANO ano, a.MES mes, a.UF uf, a.METODO metodo, ${SQL.SITUACAO} situacao, a.VALOR_ICMS valor_icms, a.VALOR_ST valor_st,
	a.VALOR_FCP_ST valor_fcp_st, a.VALOR_TOTAL valor_total, a.ITENS itens, a.PENDENTES pendentes, a.PROTOCOLO protocolo, ${dataHora('a.DATA_APURACAO')} data_apuracao, TRIM(ua.NOME) apurado_por,
	${dataHora('a.DATA_FECHAMENTO')} data_fechamento, TRIM(uf.NOME) fechado_por`;
const ORDENACOES = {
	periodo: SQL.PERIODO, empresa: 'a.FILIAL', itens: 'a.ITENS', pendentes: 'a.PENDENTES', valor_icms: 'a.VALOR_ICMS', valor_st: 'a.VALOR_ST', valor_total: 'a.VALOR_TOTAL', valor_fcp_st: 'a.VALOR_FCP_ST',
	situacao: '`situacao`', uf: 'a.UF', metodo: 'a.METODO', protocolo: 'a.PROTOCOLO', data_apuracao: 'a.DATA_APURACAO', apurado_por: 'ua.NOME', data_fechamento: 'a.DATA_FECHAMENTO', fechado_por: 'uf.NOME',
};

function formatar(l) {
	return {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa ? `${l.filial} - ${l.empresa}` : String(l.filial), ano: n(l.ano), mes: n(l.mes), periodo: `${l.ano}-${String(l.mes).padStart(2, '0')}`,
		uf: l.uf, metodo: l.metodo, metodo_nome: METODOS[l.metodo] || '', situacao: l.situacao, situacao_nome: SITUACOES[l.situacao] || '',
		valor_icms: r2(l.valor_icms), valor_st: r2(l.valor_st), valor_fcp_st: r2(l.valor_fcp_st), valor_total: r2(l.valor_total), itens: n(l.itens), pendentes: n(l.pendentes), protocolo: texto(l.protocolo),
		data_apuracao: l.data_apuracao || null, apurado_por: texto(l.apurado_por), data_fechamento: l.data_fechamento || null, fechado_por: texto(l.fechado_por),
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(pedida, mapa, extras, padrao) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		const direcao = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && Object.prototype.hasOwnProperty.call(mapa, o.campo)) return `${mapa[o.campo]} ${direcao}, ${padrao}`;
		if (o && extras.includes(o.campo)) return `\`col_${o.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Mês 'AAAA-MM' → 202601; null se inválido. */
function lerPeriodo(v) {
	const [, a, m] = /^(\d{4})-(\d{2})$/.exec(texto(v)) || [];
	return a && +m >= 1 && +m <= 12 ? +a * 100 + +m : null;
}

/** Listagem das apurações das empresas liberadas; totais soma o filtro. */
async function listar(req, q = {}) {
	const where = [`1 = 1${await filiais.condicao(req, 'a.FILIAL')}`];
	const repl = {};
	if (n(q.filial) > 0) { where.push('a.FILIAL = :filial'); repl.filial = n(q.filial); }
	const situacoes = lista(q.situacao, SITUACOES);
	if (situacoes.length) { where.push(`${SQL.SITUACAO} IN (:situacoes)`); repl.situacoes = situacoes; }
	const de = lerPeriodo(q.mes_inicial);
	const ate = lerPeriodo(q.mes_final);
	if (de) { where.push(`${SQL.PERIODO} >= :de`); repl.de = de; }
	if (ate) { where.push(`${SQL.PERIODO} <= :ate`); repl.ate = ate; }
	const t = texto(q.texto);
	if (t) {
		// Protocolo, ou apuração que tenha a nota de saída ou o produto
		repl.busca = curinga(t);
		repl.numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
		where.push(`(a.PROTOCOLO LIKE :busca OR EXISTS (SELECT 1 FROM ${PRI}.ressarcimento_st_item i JOIN ${PRI}.cad_nf nf ON nf.CODIGO = i.ID_NOTA LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = i.PRODUTO
			WHERE i.ID_APURACAO = a.ID AND (nf.NUMERO_NF = :numero OR i.PRODUTO = :numero OR p.DESCRICAO LIKE :busca)))`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => b.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRessarcimento('invalido', erro.message);
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [s] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(a.VALOR_TOTAL), 0) valor, COALESCE(SUM(a.PENDENTES), 0) pendentes FROM ${FROM()} WHERE ${condicao}`, repl);
	const total = n(s.total);
	if (String(q.somente_total) === '1') return { total };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const linhas = await b.consultar(`SELECT ${SELECT}${colunasGrid.selectExtra(catalogo, extras)} FROM ${FROM()} WHERE ${condicao}
		ORDER BY ${ordenacao(q.ordem, ORDENACOES, extras, `${SQL.PERIODO} DESC, a.FILIAL`)}${pagina(q, 100)}`, repl);
	return { total, totais: { valor: r2(s.valor), pendentes: n(s.pendentes) }, data: linhas.map(formatar) };
}

async function lerOuFalhar(req, id) {
	const [l] = await b.consultar(`SELECT ${SELECT} FROM ${FROM()} WHERE a.ID = :id`, { id: n(id) });
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw new ErroRessarcimento('nao_encontrado', 'Apuração não encontrada ou de empresa não liberada para você.');
	return formatar(l);
}

/** RS: a nota própria de CFOP 1.603 credita o total do mês. A tela só confere o valor, não emite a nota. */
async function lerNotaCredito(a) {
	if (a.uf !== 'RS') return null;
	const linhas = await b.consultar(`SELECT N.NUMERO_NF numero, SUM(T.VALOR_ICMS + T.VALOR_SUBST) valor FROM ${PRI}.cad_nf_espelho N
		JOIN ${PRI}.mvto_produtos_espelho M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
		JOIN ${PRI}.mvto_tributos_espelho T ON T.CHAVE_MVTO = M.CHAVE_MVTO AND T.ITEM = M.ITEM AND T.PROD_SERV = 'P'
		WHERE N.FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND LAST_DAY(:de) AND N.CANCELADA <> 'S' AND N.SITUACAO_NFE NOT IN ('C', 'D', 'R') AND REPLACE(M.CFOP, '.', '') = '1603'
		GROUP BY N.CODIGO, N.NUMERO_NF ORDER BY N.NUMERO_NF`, { filial: a.filial, de: `${a.periodo}-01` });
	const valor = r2(linhas.reduce((t, l) => t + n(l.valor), 0));
	return { notas: linhas.map((l) => n(l.numero)), valor, diferenca: r2(valor - a.valor_total) };
}

/** Apuração com o resumo por motivo e situação, as compras que faltam e a nota de crédito (RS). */
async function ler(req, id) {
	const a = await lerOuFalhar(req, id);
	const grupos = await b.consultar(`SELECT MOTIVO motivo, SITUACAO situacao, COUNT(*) itens, SUM(VALOR_ICMS) valor_icms, SUM(VALOR_ST) valor_st FROM ${PRI}.ressarcimento_st_item WHERE ID_APURACAO = :id GROUP BY MOTIVO, SITUACAO`, { id: a.codigo });
	const [c] = await b.consultar(`SELECT ${SQL.COMPRAS_PENDENTES()} pendentes FROM ${PRI}.ressarcimento_st_apuracao a WHERE a.ID = :id`, { id: a.codigo });
	const conta = (campo, chave) => grupos.filter((g) => g[campo] === chave).reduce((t, g) => t + n(g.itens), 0);
	return {
		...a, compras_pendentes: n(c.pendentes),
		motivos: Object.keys(MOTIVOS).filter((m) => conta('motivo', m)).map((m) => {
			const valor = (campo) => r2(grupos.filter((g) => g.motivo === m).reduce((t, g) => t + n(g[campo]), 0));
			return { motivo: m, nome: MOTIVOS[m], itens: conta('motivo', m), valor: r2(valor('valor_icms') + valor('valor_st')) };
		}),
		situacoes: Object.keys(SITUACOES_ITEM).map((s) => ({ situacao: s, nome: SITUACOES_ITEM[s], itens: conta('situacao', s) })),
		nota_credito: await lerNotaCredito(a),
	};
}

const avisos = async (req, id) => ({ avisos: await avisosDaApuracao(await lerOuFalhar(req, id)) });

const ORDENACOES_ITENS = { data: 'i.DATA_SAIDA', nota: 'nf.NUMERO_NF', produto: 'p.DESCRICAO', quantidade: 'i.QUANTIDADE', valor_icms: 'i.VALOR_ICMS', valor_st: 'i.VALOR_ST', valor_total: '(i.VALOR_ICMS + i.VALOR_ST)', situacao: 'i.SITUACAO' };
const COMPRA = `en.ID codigo, en.ID_NOTA nota, nf.NUMERO_NF numero_nf, ${dataSql('en.DATA_ENTRADA')} data, en.ITEM item, en.ORIGEM origem`;

/** Itens de saída da apuração, com as compras usadas em cada um. */
async function itens(req, id, q = {}) {
	const a = await lerOuFalhar(req, id);
	const where = ['i.ID_APURACAO = :id'];
	const repl = { id: a.codigo };
	const situacoes = q.situacao === 'PENDENTE' ? ['ENTRADA_SEM_VALOR', 'SALDO_INSUFICIENTE'] : lista(q.situacao, SITUACOES_ITEM);
	if (situacoes.length) { where.push('i.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	const motivos = lista(q.motivo, MOTIVOS);
	if (motivos.length) { where.push('i.MOTIVO IN (:motivos)'); repl.motivos = motivos; }
	const t = texto(q.texto);
	if (t) {
		repl.busca = curinga(t);
		repl.numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
		where.push('(nf.NUMERO_NF = :numero OR i.PRODUTO = :numero OR p.DESCRICAO LIKE :busca)');
	}
	const from = `${PRI}.ressarcimento_st_item i LEFT JOIN ${PRI}.cad_nf nf ON nf.CODIGO = i.ID_NOTA LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = i.PRODUTO WHERE ${where.join(' AND ')}`;
	const [s] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(i.VALOR_ICMS), 0) valor_icms, COALESCE(SUM(i.VALOR_ST), 0) valor_st FROM ${from}`, repl);
	const linhas = await b.consultar(`SELECT i.ID codigo, i.ID_NOTA nota, nf.NUMERO_NF numero_nf, TRIM(nf.ESTADO_CLI_FOR) uf_destino, i.ITEM item, i.PRODUTO produto, TRIM(p.DESCRICAO) produto_nome, i.CFOP cfop,
			${dataSql('i.DATA_SAIDA')} data, i.MOTIVO motivo, i.QUANTIDADE quantidade, i.QUANTIDADE_DEVOLVIDA quantidade_devolvida, i.ICMS_DESTACADO icms_destacado, i.SITUACAO situacao, i.VALOR_ICMS valor_icms, i.VALOR_ST valor_st, i.VALOR_FCP_ST valor_fcp_st
		FROM ${from} ORDER BY ${ordenacao(q.ordem, ORDENACOES_ITENS, [], 'i.DATA_SAIDA, nf.NUMERO_NF, i.ITEM, i.ID')}${pagina(q, 50)}`, repl);
	const porItem = new Map();
	for (const lote of lotes(linhas.map((l) => n(l.codigo)))) {
		const usadas = await b.consultar(`SELECT c.ID_ITEM id_item, ${COMPRA}, c.QUANTIDADE quantidade, c.VALOR_ICMS valor_icms, c.VALOR_ST valor_st, c.VALOR_FCP_ST valor_fcp_st FROM ${PRI}.ressarcimento_st_consumo c
			JOIN ${PRI}.ressarcimento_st_entrada en ON en.ID = c.ID_ENTRADA LEFT JOIN ${PRI}.cad_nf nf ON nf.CODIGO = en.ID_NOTA WHERE c.ID_ITEM IN (:lote) ORDER BY en.DATA_ENTRADA DESC, en.ID DESC`, { lote });
		for (const u of usadas) {
			if (!porItem.has(n(u.id_item))) porItem.set(n(u.id_item), []);
			porItem.get(n(u.id_item)).push({ codigo: n(u.codigo), nota: n(u.nota), numero_nf: n(u.numero_nf), data: u.data, item: n(u.item), origem: u.origem, origem_nome: ORIGENS[u.origem], quantidade: n(u.quantidade), valor_icms: r2(u.valor_icms), valor_st: r2(u.valor_st), valor_fcp_st: r2(u.valor_fcp_st) });
		}
	}
	return {
		total: n(s.total), totais: { valor_icms: r2(s.valor_icms), valor_st: r2(s.valor_st), valor_total: r2(n(s.valor_icms) + n(s.valor_st)) }, apuracao: a,
		data: linhas.map((l) => ({
			codigo: n(l.codigo), nota: n(l.nota), numero_nf: n(l.numero_nf), uf_destino: texto(l.uf_destino), item: n(l.item), produto: n(l.produto), produto_nome: texto(l.produto_nome) || `Produto ${l.produto}`,
			cfop: l.cfop, data: l.data, motivo: l.motivo, motivo_nome: MOTIVOS[l.motivo], quantidade: n(l.quantidade), quantidade_devolvida: n(l.quantidade_devolvida), icms_destacado: l.icms_destacado === null ? null : r2(l.icms_destacado), situacao: l.situacao, situacao_nome: SITUACOES_ITEM[l.situacao],
			valor_icms: r2(l.valor_icms), valor_st: r2(l.valor_st), valor_fcp_st: r2(l.valor_fcp_st), valor_total: r2(n(l.valor_icms) + n(l.valor_st)), compras: porItem.get(n(l.codigo)) || [],
		})),
	};
}

/** Compras ligadas à apuração. situacao = PENDENTE (falta o valor) | INFORMADA (digitado) | vazio (todas). */
async function compras(req, id, q = {}) {
	const a = await lerOuFalhar(req, id);
	const origens = lista(q.situacao, ORIGENS);
	const repl = { id: a.codigo, origens };
	const from = `(SELECT c.ID_ENTRADA, SUM(c.QUANTIDADE) quantidade, COUNT(DISTINCT c.ID_ITEM) itens FROM ${PRI}.ressarcimento_st_item i JOIN ${PRI}.ressarcimento_st_consumo c ON c.ID_ITEM = i.ID WHERE i.ID_APURACAO = :id GROUP BY c.ID_ENTRADA) u
		JOIN ${PRI}.ressarcimento_st_entrada en ON en.ID = u.ID_ENTRADA
		LEFT JOIN ${PRI}.cad_nf nf ON nf.CODIGO = en.ID_NOTA LEFT JOIN ${PUB}.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = en.PRODUTO
		LEFT JOIN ${PRI}.mvto_produtos m ON m.CODIGO = en.ID_MVTO ${origens.length ? 'WHERE en.ORIGEM IN (:origens)' : ''}`;
	const [s] = await b.consultar(`SELECT COUNT(*) total FROM ${from}`, repl);
	const linhas = await b.consultar(`SELECT ${COMPRA}, en.PRODUTO produto, TRIM(p.DESCRICAO) produto_nome, TRIM(f.RAZAO_SOCIAL) fornecedor, en.QUANTIDADE quantidade, en.QUANTIDADE_DEVOLVIDA quantidade_devolvida, u.quantidade usada, u.itens itens, m.TOTAL total, en.RESPONSAVEL responsavel,
			en.BASE_ST base_st, en.ALIQUOTA_ST aliquota_st, en.VALOR_ICMS valor_icms, en.VALOR_ST valor_st, en.VALOR_FCP_ST valor_fcp_st,
			en.TIPO_GUIA guia_tipo, en.NUMERO_GUIA guia_numero, ${dataSql('en.DATA_EMISSAO_GUIA')} guia_emissao, ${dataSql('en.DATA_PAGAMENTO_GUIA')} guia_pagamento, en.CODIGO_ARRECADACAO guia_codigo, en.VALOR_GUIA guia_valor
		FROM ${from} ORDER BY en.ORIGEM = 'PENDENTE' DESC, p.DESCRICAO, en.DATA_ENTRADA DESC, en.ID${pagina(q, 50)}`, repl);
	return {
		total: n(s.total),
		data: linhas.map((l) => ({
			codigo: n(l.codigo), nota: n(l.nota), numero_nf: n(l.numero_nf), item: n(l.item), data: l.data, fornecedor: texto(l.fornecedor), produto: n(l.produto), produto_nome: texto(l.produto_nome) || `Produto ${l.produto}`,
			quantidade: n(l.quantidade), quantidade_devolvida: n(l.quantidade_devolvida), usada: n(l.usada), itens: n(l.itens), total: r2(l.total), origem: l.origem, origem_nome: ORIGENS[l.origem], base_st: r2(l.base_st), aliquota_st: r2(l.aliquota_st),
			valor_icms: r2(l.valor_icms), valor_st: r2(l.valor_st), valor_fcp_st: r2(l.valor_fcp_st),
			informavel: INFORMAVEIS.includes(l.origem), aceita_valor_compra: a.uf === 'PR' && INFORMAVEIS.includes(l.origem) && l.responsavel === 'REMETENTE_INDIRETO', so_aliquota: l.responsavel !== 'REMETENTE_INDIRETO', // ST destacado ou de guia: a base já é conhecida
			pede_guia: a.uf === 'PR' && l.responsavel === 'PROPRIO_DECLARANTE', guia: l.guia_numero ? { tipo: l.guia_tipo, numero: l.guia_numero, emissao: l.guia_emissao, pagamento: l.guia_pagamento, codigo: l.guia_codigo, valor: r2(l.guia_valor) } : null,
		})),
	};
}

/**
 * Planilha da conta gráfica (Anexo I do desktop, u_consultaSped.pas): vendas do mês com CFOP 6.403 e CST x10 e o ICMS próprio
 * da compra a recuperar em cada item. Item com pendência sai com o valor zerado e a situação.
 */
async function contaGrafica(req, id) {
	const a = await lerOuFalhar(req, id);
	const linhas = await b.consultar(`SELECT i.ID codigo, nf.CHAVE_NFE chave, nf.NUMERO_NF numero_nf, ${dataSql('nf.DATA_EMISSAO')} emissao, ${dataSql('i.DATA_SAIDA')} data, i.ITEM item, i.PRODUTO produto, TRIM(p.DESCRICAO) produto_nome,
			IF(p.PRODUTO_SEM_GTIN = 'S', 'SEM GTIN', TRIM(COALESCE(p.NUM_FABRICANTE, ''))) codigo_barras, TRIM(IF(nf.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME)) destinatario, TRIM(IF(nf.CLI_FOR = 'F', f.CNPJ, c.CPF)) documento,
			UPPER(TRIM(COALESCE(NULLIF(TRIM(nf.ESTADO_CLI_FOR), ''), c.ESTADO, f.ESTADO))) uf, i.CFOP cfop, i.QUANTIDADE quantidade, m.UNIDADE unidade, m.ALIQ_ICMS aliquota, t.BASE_ICMS base_icms, t.VALOR_ICMS icms, i.VALOR_ICMS icms_recuperar, i.SITUACAO situacao
		FROM ${PRI}.ressarcimento_st_item i
		JOIN ${PRI}.mvto_produtos_espelho m ON m.CHAVE_MVTO = i.ID_NOTA AND m.ITEM = i.ITEM AND m.TIPO <> 'ORIGEM'
		LEFT JOIN ${PRI}.mvto_tributos_espelho t ON t.CHAVE_MVTO = m.CHAVE_MVTO AND t.ITEM = m.ITEM AND t.PROD_SERV = 'P'
		LEFT JOIN ${PRI}.cad_nf nf ON nf.CODIGO = i.ID_NOTA
		LEFT JOIN ${PUB}.cad_clie c ON nf.CLI_FOR = 'C' AND c.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${PUB}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = i.PRODUTO
		WHERE i.ID_APURACAO = :id AND i.CFOP = '6403' AND RIGHT(TRIM(m.CST), 2) = '10'
		GROUP BY i.ID ORDER BY i.DATA_SAIDA, i.ID_NOTA, i.ITEM`, { id: a.codigo });
	const data = linhas.map((l) => ({
		chave: texto(l.chave), numero_nf: n(l.numero_nf), emissao: l.emissao, data: l.data, destinatario: texto(l.destinatario), documento: texto(l.documento), uf: texto(l.uf), item: n(l.item), codigo_barras: texto(l.codigo_barras), produto: `P${n(l.produto)}`,
		produto_nome: texto(l.produto_nome), cfop: `${l.cfop[0]}.${l.cfop.slice(1)}`, quantidade: n(l.quantidade), unidade: texto(l.unidade), base_icms: r2(l.base_icms), icms: r2(l.icms), aliquota: r2(l.aliquota), icms_recuperar: r2(l.icms_recuperar), situacao_nome: SITUACOES_ITEM[l.situacao],
	}));
	const somar = (campo) => r2(data.reduce((s, l) => s + l[campo], 0));
	return { total: data.length, apuracao: a, totais: { icms: somar('icms'), icms_recuperar: somar('icms_recuperar') }, data };
}

/** Empresas liberadas, com a UF e se o cálculo atende. */
async function opcoes(req) {
	const linhas = await b.consultar(`SELECT e.FILIAL valor, ${SQL.EMPRESA} nome, UPPER(TRIM(e.ESTADO)) uf FROM ${PRI}.empresas e WHERE 1 = 1${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`);
	return { empresas: linhas.map((l) => ({ valor: n(l.valor), texto: `${l.valor} - ${l.nome || ''}`, uf: l.uf || '', atende: !!UFS[l.uf] })) };
}

module.exports = { listar, ler, avisos, itens, compras, contaGrafica, opcoes };
