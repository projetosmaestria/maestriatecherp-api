const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const filiais = require('../../../utils/filiais_usuario');
const { banco } = require('../../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const filtros = require('../../../controllers/contabil/cordilheira_filtros');
const competenciaFiltros = require('../../../controllers/contabil/competencia_filtros');
const { ErroLote, lerData, codigoReal } = require('../lote');
const { centavos } = require('./leiaute');
const { comTraducao } = require('./erros');

/*
 * Exportação para o Cordilheira: leitura dos lotes para a tela (listagem, lote, lançamentos e resumo por conta). A
 * geração e as demais gravações ficam em index.js.
 */

const { SQL, SITUACOES } = filtros;
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const texto = (v) => String(v ?? '').trim();
const reais = (v) => centavos(v) / 100;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const dataSql = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;
const momentoSql = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s'), NULL)`;
const pagina = (q, padrao) => {
	const limite = q.limit === undefined ? padrao : parseInt(q.limit, 10);
	return limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
};

const FROM = () => `contabil_lote_exportacao x
	LEFT JOIN empresas e ON e.FILIAL = x.LIG_ID_FILIAL
	LEFT JOIN contabil_lote_exportacao_arquivo a ON a.ID_LOTE = x.ID_LOTE
	LEFT JOIN ${banco('publico')}.cad_vend u ON u.CODIGO = x.LIG_ID_RESPONSAVEL
	LEFT JOIN ${banco('publico')}.cad_vend ue ON ue.CODIGO = x.USUARIO_ENCERRAMENTO`;
const SELECT = `x.ID_LOTE lote, x.LIG_ID_FILIAL empresa, ${SQL.EMPRESA} empresa_nome, ${dataSql('x.DATA_INICIAL')} data_inicial, ${dataSql('x.DATA_FINAL')} data_final,
	${momentoSql('x.DATA_GERACAO')} data_geracao, TRIM(x.ARQUIVO_GERADO) arquivo, x.STATUS situacao, ${SQL.QTD} qtd_lancamentos, ${SQL.TOTAL} total,
	TRIM(u.NOME) responsavel, ${momentoSql('x.DATA_ENCERRAMENTO')} data_encerramento, TRIM(ue.NOME) encerrado_por, ${SQL.ALTERADOS} alterados_depois,
	${SQL.DA_WEB} da_web`;
const ORDENACOES = {
	lote: 'x.ID_LOTE', periodo: 'x.DATA_INICIAL', empresa: 'x.LIG_ID_FILIAL', arquivo: 'x.ARQUIVO_GERADO', qtd_lancamentos: '`qtd_lancamentos`', total: '`total`',
	situacao: 'x.STATUS', data_geracao: 'x.DATA_GERACAO', responsavel: 'u.NOME', data_encerramento: 'x.DATA_ENCERRAMENTO', encerrado_por: 'ue.NOME', alterados_depois: '`alterados_depois`',
};

function formatar(l) {
	const situacao = l.situacao === 'E' ? 'E' : 'A';
	const nome = texto(l.empresa_nome);
	return {
		codigo: Number(l.lote), lote: Number(l.lote), empresa: Number(l.empresa), empresa_nome: nome, empresa_texto: nome ? `${l.empresa} - ${nome}` : String(l.empresa),
		data_inicial: l.data_inicial || null, data_final: l.data_final || null, data_geracao: l.data_geracao || null, arquivo: texto(l.arquivo),
		situacao, situacao_nome: SITUACOES[situacao], qtd_lancamentos: Number(l.qtd_lancamentos) || 0, total: reais(l.total), responsavel: texto(l.responsavel),
		data_encerramento: l.data_encerramento || null, encerrado_por: texto(l.encerrado_por), alterados_depois: Number(l.alterados_depois) || 0,
		// Gerado (ou refeito) no desktop: não há arquivo guardado
		tem_arquivo: l.da_web === 'S',
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(pedida, extras) {
	const desempate = 'x.ID_LOTE DESC';
	try {
		const [o] = JSON.parse(pedida || '[]');
		const direcao = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (o && Object.prototype.hasOwnProperty.call(ORDENACOES, o.campo)) return `${ORDENACOES[o.campo]} ${direcao}, ${desempate}`;
		if (o && extras.includes(o.campo)) return `\`col_${o.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/** Lotes das empresas liberadas; `totais` soma o filtro. O período do lote precisa cruzar com o pedido. */
async function listar(req, q = {}) {
	const where = [`1 = 1${await filiais.condicao(req, 'x.LIG_ID_FILIAL')}`];
	const repl = {};
	if (Number(q.filial) > 0) { where.push('x.LIG_ID_FILIAL = :filial'); repl.filial = Number(q.filial); }
	if (SITUACOES[q.situacao]) { where.push('x.STATUS = :situacao'); repl.situacao = q.situacao; }
	const de = lerData(q.data_inicial);
	const ate = lerData(q.data_final);
	if (de) { where.push('x.DATA_FINAL >= :de'); repl.de = de; }
	if (ate) { where.push('x.DATA_INICIAL <= :ate'); repl.ate = ate; }
	const t = texto(q.texto);
	if (t) {
		repl.busca = curinga(t);
		repl.numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
		where.push('(x.ID_LOTE = :numero OR x.ARQUIVO_GERADO LIKE :busca OR u.NOME LIKE :busca)');
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroLote('invalido', erro.message);
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	if (String(q.somente_total) === '1') {
		const [s] = await consultar(`SELECT COUNT(*) total FROM ${FROM()} WHERE ${condicao}`, repl);
		return { total: Number(s.total) || 0 };
	}
	const [s] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(${SQL.TOTAL}), 0) valor FROM ${FROM()} WHERE ${condicao}`, repl);
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const linhas = await consultar(`SELECT ${SELECT}${colunasGrid.selectExtra(catalogo, extras)} FROM ${FROM()} WHERE ${condicao}
		ORDER BY ${ordenacao(q.ordem, extras)}${pagina(q, 100)}`, repl);
	return { total: Number(s.total) || 0, totais: { valor: reais(s.valor) }, data: linhas.map(formatar) };
}

/** O lote; 404 se não existe ou é de empresa não liberada. */
async function ler(req, id) {
	const lote = codigoReal(id);
	const cond = await filiais.condicao(req, 'x.LIG_ID_FILIAL');
	const [l] = await consultar(`SELECT ${SELECT} FROM ${FROM()} WHERE x.ID_LOTE = :lote ${cond}`, { lote });
	if (!l) throw new ErroLote('nao_encontrado', `Lote de exportação ${lote} não encontrado.`);
	return formatar(l);
}

const CONTA = (p) => `${p}.CODIGO ${p}_id, TRIM(${p}.COD_CONTABIL) ${p}_contabil, TRIM(${p}.NOME) ${p}_nome, TRIM(${p}.COD_RELACIONAL) ${p}_codigo`;
const conta = (l, p, id) => ({ codigo: Number(id) || 0, cod_contabil: l[`${p}_contabil`] || '', nome: l[`${p}_nome`] || '', cordilheira: l[`${p}_codigo`] || '' });

/** Lançamentos que estão no lote agora, na ordem do arquivo (texto: número, histórico ou conta). */
async function lancamentos(req, id, q = {}) {
	const lote = await ler(req, id);
	const where = ['m.LOTE_EXPORTACAO = :lote'];
	const repl = { lote: lote.lote };
	const t = texto(q.texto);
	if (t) {
		repl.busca = curinga(t);
		repl.numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
		where.push('(m.ID_MVTO = :numero OR m.LIG_ID_LOTE = :numero OR m.HISTORICO LIKE :busca OR d.NOME LIKE :busca OR c.NOME LIKE :busca OR d.COD_CONTABIL LIKE :busca OR c.COD_CONTABIL LIKE :busca)');
	}
	const from = `contabil_lote_mvto m LEFT JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		LEFT JOIN plano_contabil d ON d.CODIGO = m.LIG_ID_DEBITO LEFT JOIN plano_contabil c ON c.CODIGO = m.LIG_ID_CREDITO
		LEFT JOIN contabil_historico h ON h.ID_HISTORICO = m.LIG_ID_HISTORICO WHERE ${where.join(' AND ')}`;
	const [s] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(m.VALOR), 0) valor FROM ${from}`, repl);
	const linhas = await consultar(`SELECT m.ID_MVTO id, m.LIG_ID_LOTE lote_contabil, ${dataSql('lo.DATA_LANCAMENTO')} data, m.LIG_ID_DEBITO debito, m.LIG_ID_CREDITO credito,
		${CONTA('d')}, ${CONTA('c')}, TRIM(h.COD_RELACIONAL) historico_codigo, TRIM(h.DESCRICAO) historico_nome, m.HISTORICO historico, m.VALOR valor
		FROM ${from} ORDER BY m.ID_MVTO${pagina(q, 100)}`, repl);
	return {
		lote, total: Number(s.total) || 0, totais: { valor: reais(s.valor) },
		data: linhas.map((l) => ({
			id: Number(l.id), lote_contabil: Number(l.lote_contabil), data: l.data, conta_debito: conta(l, 'd', l.debito), conta_credito: conta(l, 'c', l.credito),
			historico_codigo: l.historico_codigo || '', historico_nome: l.historico_nome || '', historico: String(l.historico ?? ''), valor: reais(l.valor),
		})),
	};
}

/** Resumo por conta do lote, como no relatório do desktop: total a débito e a crédito de cada conta. */
async function contas(req, id) {
	const lote = await ler(req, id);
	const linhas = await consultar(`SELECT t.conta, TRIM(p.COD_CONTABIL) p_contabil, TRIM(p.NOME) p_nome, TRIM(p.COD_RELACIONAL) p_codigo, SUM(t.debito) debito, SUM(t.credito) credito
		FROM (SELECT LIG_ID_DEBITO conta, VALOR debito, 0 credito FROM contabil_lote_mvto WHERE LOTE_EXPORTACAO = :lote
			UNION ALL SELECT LIG_ID_CREDITO, 0, VALOR FROM contabil_lote_mvto WHERE LOTE_EXPORTACAO = :lote) t
		LEFT JOIN plano_contabil p ON p.CODIGO = t.conta GROUP BY t.conta, p_contabil, p_nome, p_codigo ORDER BY p_contabil, t.conta`, { lote: lote.lote });
	return { lote, data: linhas.map((l) => ({ ...conta(l, 'p', l.conta), debito: reais(l.debito), credito: reais(l.credito) })) };
}

const opcoes = async (req) => ({ empresas: await competenciaFiltros.empresas(req) });

module.exports = { listar: comTraducao(listar), ler: comTraducao(ler), lancamentos: comTraducao(lancamentos), contas: comTraducao(contas), opcoes };
