const b = require('../../fiscal/dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const filtros = require('../../../controllers/contabil/icms_rs_filtros');
const { ErroIcmsRs, NAO_ENCONTRADO } = require('./index');
const { PRI, PUB, dataSql, UF_NOTA, PARTICIPANTE, JUNCOES_NOTA, transmitidos } = require('./leitura');
const { TIPOS, FORMAS, GUIAS, ALIQUOTA_INTERNA, n, r2, texto, isoData, lerCompetencia, competencias } = require('./regras');

/* Importação e antecipação do RS: leitura para a tela. A gravação fica em index.js. */

const { SQL, SITUACOES } = filtros;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const mesSql = (c) => `DATE_FORMAT(${c}, '%Y-%m')`;
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;

const FROM = () => `${PRI()}.sped_icms_rs a
	LEFT JOIN ${PRI()}.cad_nf_espelho nf ON nf.CODIGO = a.ID_NOTA
	LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = a.FILIAL
	LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = a.ID_USUARIO
	${JUNCOES_NOTA()}`;
const SELECT = `a.ID codigo, a.FILIAL filial, ${SQL.EMPRESA} empresa, a.TIPO tipo, a.ID_NOTA nota, nf.NUMERO_NF numero, s.SERIE serie, nf.CHAVE_NFE chave, ${dataSql('nf.DATA_EMISSAO')} emissao, ${dataSql('nf.DATA_SAIDA_ENTRADA')} entrada,
	nf.TOTAL_NF total_nota, ${PARTICIPANTE} participante, ${UF_NOTA} uf, ${mesSql('a.COMPETENCIA_DEBITO')} mes_debito, ${mesSql('a.COMPETENCIA_CREDITO')} mes_credito, a.TOTAL_DEBITO debito, a.TOTAL_CREDITO credito,
	${dataSql('a.DATA_DESEMBARACO')} desembaraco, a.FORMA_PAGAMENTO forma, a.GUIA_TIPO guia_tipo, a.GUIA_NUMERO guia_numero, a.GUIA_VALOR guia_valor, ${dataSql('a.GUIA_VENCIMENTO')} guia_vencimento, ${dataSql('a.GUIA_PAGAMENTO')} guia_pagamento,
	a.AUTORIZACAO autorizacao, a.OBSERVACAO observacao, ${SQL.SITUACAO} situacao, ${dataHora('COALESCE(a.DATA_ALTERACAO, a.DATA_INCLUSAO)')} gravado_em, TRIM(u.NOME) gravado_por`;
const ORDENACOES = {
	nota: 'nf.NUMERO_NF', tipo: 'a.TIPO', entrada: 'nf.DATA_SAIDA_ENTRADA', emissao: 'nf.DATA_EMISSAO', mes_debito: 'a.COMPETENCIA_DEBITO', mes_credito: 'a.COMPETENCIA_CREDITO', debito: 'a.TOTAL_DEBITO', credito: 'a.TOTAL_CREDITO',
	situacao: SQL.SITUACAO, empresa: 'a.FILIAL', uf: UF_NOTA, forma: 'a.FORMA_PAGAMENTO', desembaraco: 'a.DATA_DESEMBARACO', guia_numero: 'a.GUIA_NUMERO', guia_pagamento: 'a.GUIA_PAGAMENTO', guia_valor: 'a.GUIA_VALOR', observacao: 'a.OBSERVACAO',
};

function formatar(l) {
	return {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa ? `${l.filial} - ${l.empresa}` : String(l.filial), tipo: l.tipo, tipo_nome: TIPOS[l.tipo], nota: n(l.nota), numero: n(l.numero) || null, serie: texto(l.serie), chave: texto(l.chave),
		emissao: l.emissao, entrada: l.entrada, total_nota: r2(l.total_nota), participante: texto(l.participante), uf: texto(l.uf), mes_debito: l.mes_debito, mes_credito: l.mes_credito, debito: r2(l.debito), credito: r2(l.credito),
		desembaraco: l.desembaraco, forma: l.forma, forma_nome: FORMAS[l.forma] || '', guia_tipo: l.guia_tipo, guia_tipo_nome: GUIAS[l.guia_tipo] || '', guia_numero: l.guia_numero, guia_valor: l.guia_valor === null ? null : r2(l.guia_valor),
		guia_vencimento: l.guia_vencimento, guia_pagamento: l.guia_pagamento, autorizacao: l.autorizacao, observacao: l.observacao || '', situacao: l.situacao, situacao_nome: SITUACOES[l.situacao], gravado_em: l.gravado_em, gravado_por: texto(l.gravado_por),
	};
}

function ordenacao(pedida) {
	const padrao = 'a.COMPETENCIA_DEBITO DESC, nf.DATA_SAIDA_ENTRADA DESC, a.ID DESC';
	try {
		const [o] = JSON.parse(pedida || '[]');
		if (o && Object.prototype.hasOwnProperty.call(ORDENACOES, o.campo)) return `${ORDENACOES[o.campo]} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Lançamentos das empresas liberadas. mes_inicial e mes_final (AAAA-MM) valem para o débito ou o crédito. */
async function listar(req, q = {}) {
	const where = [`1 = 1${await filiais.condicao(req, 'a.FILIAL')}`];
	const repl = {};
	if (n(q.filial) > 0) { where.push('a.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (TIPOS[q.tipo]) { where.push('a.TIPO = :tipo'); repl.tipo = q.tipo; }
	if (SITUACOES[q.situacao]) { where.push(`${SQL.SITUACAO} = :situacao`); repl.situacao = q.situacao; }
	const de = lerCompetencia(q.mes_inicial);
	const ate = lerCompetencia(q.mes_final);
	if (de || ate) {
		repl.de = de || '1900-01-01';
		repl.ate = ate || '9999-12-01';
		where.push('(a.COMPETENCIA_DEBITO BETWEEN :de AND :ate OR a.COMPETENCIA_CREDITO BETWEEN :de AND :ate)');
	}
	const t = texto(q.texto);
	if (t) {
		where.push(`(nf.NUMERO_NF = :numero OR nf.CHAVE_NFE = :exato OR a.GUIA_NUMERO LIKE :busca OR f.RAZAO_SOCIAL LIKE :busca OR f.NOME_FANTASIA LIKE :busca OR cl.NOME LIKE :busca)`);
		Object.assign(repl, { numero: /^\d{1,9}$/.test(t) ? Number(t) : -1, exato: t, busca: curinga(t) });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => b.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroIcmsRs('invalido', erro.message);
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [s] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(a.TOTAL_DEBITO), 0) debito, COALESCE(SUM(a.TOTAL_CREDITO), 0) credito, COALESCE(SUM(${SQL.SITUACAO} = 'PENDENTE'), 0) pendentes FROM ${FROM()} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: n(s.total) };
	if (q.colunas) colunasGrid.colunasValidas(filtros.colunas(), q.colunas); // todas saem de campos já lidos
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const linhas = await b.consultar(`SELECT ${SELECT} FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem)}${limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : ''}`, repl);
	return { total: n(s.total), totais: { debito: r2(s.debito), credito: r2(s.credito), pendentes: n(s.pendentes) }, data: linhas.map(formatar) };
}

/** Lançamento com os itens, o mês sugerido do crédito e os meses já transmitidos que ele usa. */
async function ler(req, id) {
	const [l] = await b.consultar(`SELECT ${SELECT} FROM ${FROM()} WHERE a.ID = :id`, { id: n(id) });
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw new ErroIcmsRs('nao_encontrado', NAO_ENCONTRADO);
	const a = formatar(l);
	const itens = await b.consultar(`SELECT i.ITEM item, i.PRODUTO produto, TRIM(p.DESCRICAO) produto_nome, i.BASE base, i.ALIQUOTA aliquota, i.ICMS icms, i.ALIQUOTA_INTERNA aliquota_interna, i.VALOR_DEBITO valor_debito, i.VALOR_CREDITO valor_credito
		FROM ${PRI()}.sped_icms_rs_item i LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO WHERE i.ID_LANCAMENTO = :id ORDER BY i.ITEM`, { id: a.codigo });
	const feitos = await transmitidos(a.filial);
	const meses = [a.mes_debito, a.mes_credito, a.guia_pagamento && isoData(a.guia_pagamento).slice(0, 7)].filter(Boolean);
	return {
		...a, transmitidos: [...new Set(meses)].filter((m) => feitos.has(m)).sort(),
		credito_sugerido: a.entrada ? competencias({ tipo: a.tipo, entrada: a.entrada, desembaraco: a.desembaraco, forma: a.forma }).credito.slice(0, 7) : null,
		itens: itens.map((i) => ({ item: n(i.item), produto: n(i.produto), produto_nome: texto(i.produto_nome) || `Produto ${i.produto}`, base: r2(i.base), aliquota: r2(i.aliquota), icms: r2(i.icms), aliquota_interna: i.aliquota_interna === null ? null : r2(i.aliquota_interna), valor_debito: r2(i.valor_debito), valor_credito: r2(i.valor_credito) })),
	};
}

/** Empresas liberadas do RS e as listas da tela. */
async function opcoes(req) {
	const linhas = await b.consultar(`SELECT e.FILIAL valor, ${SQL.EMPRESA} nome FROM ${PRI()}.empresas e WHERE UPPER(TRIM(e.ESTADO)) = 'RS'${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`);
	const lista = (m) => Object.entries(m).map(([valor, t]) => ({ valor, texto: t }));
	return { empresas: linhas.map((l) => ({ valor: n(l.valor), texto: `${l.valor} - ${l.nome || ''}` })), formas: lista(FORMAS), guias: lista(GUIAS), aliquota_interna: ALIQUOTA_INTERNA };
}

module.exports = { listar, ler, opcoes };
