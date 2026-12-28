const tela = require('../../../controllers/ppcp/operacao_filtros');
const c = require('./comum');
const prod = require('./producao');

/*
 * Fonte "Etapas da produção" do gerador de relatórios: uma operação da ordem por linha (producao.operacao_producao "op"),
 * como em PPCP > Operações/Apontamentos (400.01), com a ordem ("p") e o apontamento da etapa ("a").
 * O tempo realizado só existe em quem aponta o fim da etapa: a diferença e o percentual usam só as etapas que têm os dois
 * tempos, para a etapa sem apontamento não parecer economia.
 */

const { PROD, comBanco } = prod;
const S = tela.sql;
const PREVISTO = 'IFNULL(TIME_TO_SEC(op.TEMPO_PREV), 0)';
const REALIZADO = 'IFNULL(TIME_TO_SEC(a.TEMPO_GASTO), 0)';
const OS_DOIS = `(${PREVISTO} > 0 AND ${REALIZADO} > 0)`;
const DATAS = {
	inicio_real: { rotulo: 'Início real', sql: `DATE(${S.INICIO_REAL})` },
	termino_real: { rotulo: 'Término real', sql: `DATE(${S.TERMINO_REAL})` },
	inicio_ordem: { rotulo: 'Início da ordem', sql: 'DATE(p.INICIO)' },
};
const dataReal = (rotulo, chave) => ({ rotulo, grupo: 'Datas', tipo: 'data', sql: `DATE_FORMAT(${S[chave]}, '%Y-%m-%d')`, data: S[chave], vazio: 'Sem data' });

/** Campos da operação que também valem na fonte dos apontamentos. */
function camposDaEtapa() {
	const e = 'Etapa';
	return {
		etapa: c.texto('Etapa', e, c.limpo('op.DESCRICAO'), { vazio: 'Sem descrição' }),
		etapa_codigo: { rotulo: 'Código da operação', grupo: e, tipo: 'numero', sql: 'COALESCE(NULLIF(a.OPERACAO, 0), op.CODIGO_OP)', agrupa: false },
		sequencia: { rotulo: 'Ordem no roteiro', grupo: e, tipo: 'numero', sql: 'op.SEQUENCIA' },
		celula: c.vinculo('Célula de trabalho', e, 'op.COD_CELULA_TER', c.nomeDe(`${PROD()}.celulas_trab`, 'op.COD_CELULA_TER'), 'Sem célula'),
		celula_externa: c.sn('Célula externa (terceirizada)', e, comBanco(tela.campos().celula_externa.sql)),
		recurso: c.vinculo('Recurso', e, 'op.COD_RECURSO', c.nomeDe(`${PROD()}.recursos`, 'op.COD_RECURSO'), 'Sem recurso'),
	};
}

function campos() {
	const q = 'Quantidades';
	const t = 'Tempos';
	const horas = (rotulo, segundos, extra) => c.quantidade(rotulo, t, `(${segundos} / 3600)`, extra);
	return {
		...camposDaEtapa(),
		situacao: c.texto('Situação da etapa', 'Etapa', c.casos(S.SITUACAO, tela.SITUACOES)),
		ultima_etapa: c.sn('Última etapa da ordem', 'Etapa', prod.ultimaEtapa('op.COD_BARRAS')),
		...prod.camposDaOrdem(),

		produzido: c.quantidade('Produzido', q, comBanco(S.PRODUZIDO), { ajuda: 'A mesma peça conta em cada etapa por que passa. Para o que ficou pronto, filtre a última etapa.' }),
		perdido: c.quantidade('Perdido', q, comBanco(S.PERDIDO)),

		previsto: horas('Tempo previsto (horas)', PREVISTO),
		realizado: horas('Tempo realizado (horas)', REALIZADO),
		diferenca: horas('Realizado menos previsto (horas)', `IF(${OS_DOIS}, ${REALIZADO} - ${PREVISTO}, NULL)`, { ajuda: 'Só das etapas com os dois tempos. Positivo = levou mais que o previsto.' }),
		percentual_tempo: {
			rotulo: '% do tempo previsto', grupo: t, tipo: 'percentual', agrupa: false, ajuda: 'Realizado dividido pelo previsto, só das etapas com os dois tempos. Acima de 100 = levou mais que o previsto.',
			sql: `IF(${OS_DOIS}, ${REALIZADO} / ${PREVISTO} * 100, NULL)`, razao: { parte: `IF(${OS_DOIS}, ${REALIZADO}, 0)`, total: `IF(${OS_DOIS}, ${PREVISTO}, 0)`, vezes: 100 },
		},

		inicio_previsto: c.data('Início previsto', 'op.DATA_INICIO'),
		fim_previsto: c.data('Fim previsto', 'op.DATA_FIM'),
		inicio_real: dataReal('Início real', 'INICIO_REAL'),
		termino_real: dataReal('Término real', 'TERMINO_REAL'),
		inicio_ordem: c.data('Início da ordem', 'p.INICIO'),
	};
}

const filtros = () => ({
	...prod.filtrosDaTela(tela.campos()),
	ultima_etapa: { rotulo: 'Última etapa da ordem', grupo: 'Operação', tipo: 'sn', sql: prod.ultimaEtapa('op.COD_BARRAS') },
	com_os_dois_tempos: { rotulo: 'Com tempo previsto e realizado', grupo: 'Andamento', tipo: 'sn', sql: `IF(${OS_DOIS}, 'S', 'N')` },
});

module.exports = {
	chave: 'producao_etapas', nome: 'Etapas da produção', modulo: 'PPCP', nivel: 'etapa da ordem',
	descricao: 'Operações das ordens, com célula, recurso, situação e tempo previsto e realizado.',
	registro: ['p.CODIGO', 'op.SEQUENCIA', 'op.Id'],
	inicial: { colunas: ['ordem', 'produto', 'etapa', 'celula', 'situacao', 'previsto', 'realizado'], totais: [{ campo: 'previsto', funcao: 'soma' }, { campo: 'realizado', funcao: 'soma' }] },
	datas: DATAS, opcoes: {},
	condicoes: () => ['p.CODIGO > 0'],
	de: (precisa = new Set()) => `${PROD()}.operacao_producao op
	JOIN ${PROD()}.producoes p ON p.CODIGO = op.PRODUCAO
	${comBanco(S.JOIN_APONTAMENTO)}
	${prod.JUNCAO_PRODUTO()}
	${prod.juncoes(precisa)}`,
	campos, filtros, camposDaEtapa,
	listas: (req) => prod.listasDaTela(req, tela.catalogo, filtros()),
	acesso: prod.acesso('400.01'),
};
