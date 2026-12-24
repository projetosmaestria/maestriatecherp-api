const tela = require('../../../controllers/ppcp/ordens_producao_filtros');
const c = require('./comum');
const prod = require('./producao');

/*
 * Fonte "Ordens de produção" do gerador de relatórios: uma ordem por linha (producao.producoes "p"), com o acesso da tela
 * PPCP > Ordens de produção (424.01, empresas liberadas e, sem a 400.12, só as ordens do próprio usuário).
 *
 * Quantidade concluída e custo seguem o encerramento (ordens_producao_encerramento.js, quantidadeEntrada e
 * custoUnitarioAcabado): vale o apontado na última etapa ou, sem apontamento, a quantidade da ordem encerrada; o custo é
 * custo x (utilizado + perdido) do empenho, e sem utilizado vale o previsto.
 */

const { CUSTOS, PROD, comBanco } = prod;
const DIA = (coluna) => `${coluna} > '1900-01-01'`;

// Junções opcionais, com a soma já pronta por ordem: não repetem a ordem e evitam uma consulta por linha
const JUNCOES = {
	ultima: () => `LEFT JOIN ${prod.apontadoPorOrdem()} ult ON ult.PRODUCAO = p.CODIGO`,
	perdas: () => `LEFT JOIN (SELECT pa.PRODUCAO, SUM(pd.PERDIDO) QTDE FROM ${PROD()}.apontamento_detalhe pd
		JOIN ${PROD()}.apontamento pa ON pa.COD_BARRAS = pd.LIG_ID_OPERACAO GROUP BY pa.PRODUCAO) per ON per.PRODUCAO = p.CODIGO`,
	custo: () => `LEFT JOIN (SELECT PRODUCAO, SUM(CUSTO * (IF(UTILIZADO > 0, UTILIZADO, QUANTIDADE) + PERDIDO)) VALOR, SUM(CUSTO = 0) SEM_CUSTO
		FROM ${PROD()}.ajuste_empenho GROUP BY PRODUCAO) emp ON emp.PRODUCAO = p.CODIGO`,
};

const APONTADO = 'IFNULL(ult.QTDE, 0)';
const BASE = `IF(${APONTADO} > 0, ${APONTADO}, p.QUANTIDADE)`; // o que entra (ou entraria) no estoque
const CONCLUIDA = `IF(p.SITUACAO = 'E', ${BASE}, ${APONTADO})`;
const CUSTO = 'IFNULL(emp.VALOR, 0)';
const COM_CUSTO = `IF(${CUSTO} > 0, ${BASE}, 0)`;
const COM_PRAZO = `(${DIA('p.PREVISAO')} AND (p.SITUACAO = 'A' OR ${DIA('p.TERMINO')}))`;
const ENCERRADA_COM_ATRASO = `(p.SITUACAO = 'E' AND ${DIA('p.PREVISAO')} AND ${DIA('p.TERMINO')} AND DATE(p.TERMINO) > DATE(p.PREVISAO))`;
const DIAS_TERMINO = `IF(p.SITUACAO = 'E' AND ${DIA('p.PREVISAO')} AND ${DIA('p.TERMINO')}, DATEDIFF(p.TERMINO, p.PREVISAO), NULL)`;

function campos() {
	const a = 'Andamento';
	const d = 'Datas e prazo';
	const k = 'Custos';
	const { situacao_ordem, ...ordem } = prod.camposDaOrdem();
	const daTela = tela.colunas();
	const texto = (chave, extra) => c.texto(daTela[chave].rotulo, daTela[chave].grupo, comBanco(daTela[chave].sql), extra);
	const etapas = (rotulo, sql) => c.quantidade(rotulo, a, comBanco(sql));
	return {
		...ordem,
		situacao: { ...situacao_ordem, rotulo: 'Situação' },
		setor_acabado: c.vinculo('Setor do produto acabado', 'Ordem', 'p.SETOR_PRODUTO_ACABADO_ID', c.nomeDe(`${c.PRI()}.setores`, 'p.SETOR_PRODUTO_ACABADO_ID'), 'Sem setor'),
		observacoes: texto('observacoes', { agrupa: false }),
		caracteristicas: texto('caracteristicas', { agrupa: false }),

		quantidade: c.quantidade('Quantidade da ordem', a, 'p.QUANTIDADE'),
		concluida: c.quantidade('Quantidade concluída', a, CONCLUIDA, { precisa: 'ultima', ajuda: 'O apontado na última etapa ou, sem apontamento, a quantidade da ordem encerrada.' }),
		apontada: c.quantidade('Quantidade apontada na última etapa', a, APONTADO, { precisa: 'ultima' }),
		perdida: c.quantidade('Quantidade perdida', a, 'IFNULL(per.QTDE, 0)', { precisa: 'perdas', ajuda: 'As perdas apontadas em todas as etapas.' }),
		percentual_concluido: {
			rotulo: '% concluído', grupo: a, tipo: 'percentual', agrupa: false, precisa: 'ultima', ajuda: 'Quantidade concluída dividida pela quantidade da ordem.',
			sql: `IF(p.QUANTIDADE > 0, ${CONCLUIDA} / p.QUANTIDADE * 100, NULL)`, razao: { parte: CONCLUIDA, total: 'p.QUANTIDADE', vezes: 100 },
		},
		etapas: etapas('Etapas', tela.sql.OPS_TOTAL),
		etapas_finalizadas: etapas('Etapas finalizadas', tela.sql.OPS_CONCLUIDAS),
		etapa_atual: texto('operacao_atual', { vazio: 'Sem etapa em aberto' }),
		celulas: texto('celulas', { vazio: 'Sem célula' }),

		inicio: c.data('Início', 'p.INICIO', d),
		previsao: c.data('Previsão de término', 'p.PREVISAO', d),
		termino: c.data('Término', 'p.TERMINO', d),
		prazo: c.texto('Prazo', d, `CASE WHEN NOT ${COM_PRAZO} THEN NULL WHEN ${tela.sql.ATRASADA} THEN 'Atrasada' WHEN p.SITUACAO = 'A' THEN 'Em dia'
			WHEN ${ENCERRADA_COM_ATRASO} THEN 'Encerrada com atraso' ELSE 'Encerrada no prazo' END`, { vazio: 'Sem previsão ou término' }),
		dias_atraso: c.quantidade('Dias de atraso', d, `IF(${tela.sql.ATRASADA}, DATEDIFF(NOW(), p.PREVISAO), IF(${ENCERRADA_COM_ATRASO}, DATEDIFF(p.TERMINO, p.PREVISAO), 0))`,
			{ somar: false, ajuda: 'Das abertas, até hoje; das encerradas, até o término.' }),
		dias_termino: c.quantidade('Dias entre a previsão e o término', d, DIAS_TERMINO, { somar: false, ajuda: 'Só das encerradas. Negativo = terminou antes da previsão.' }),
		dias_producao: c.quantidade('Dias entre o início e o término', d, `IF(p.SITUACAO = 'E' AND ${DIA('p.INICIO')} AND ${DIA('p.TERMINO')}, DATEDIFF(p.TERMINO, p.INICIO), NULL)`, { somar: false }),

		custo: c.moeda('Custo dos componentes', k, CUSTO, { permissao: CUSTOS, precisa: 'custo', ajuda: 'Custo × (utilizado + perdido). Sem o utilizado, vale a quantidade prevista.' }),
		custo_unitario: {
			rotulo: 'Custo por unidade', grupo: k, tipo: 'moeda', agrupa: false, permissao: CUSTOS, precisa: ['custo', 'ultima'], ajuda: 'Custo dos componentes dividido pela quantidade que entra no estoque, como no encerramento.',
			sql: `(${CUSTO} / NULLIF(${COM_CUSTO}, 0))`, razao: { parte: CUSTO, total: COM_CUSTO },
		},
		componentes_sem_custo: c.quantidade('Componentes sem custo', k, 'IFNULL(emp.SEM_CUSTO, 0)', { permissao: CUSTOS, precisa: 'custo', ajuda: 'Entram com valor zero no custo.' }),
	};
}

/** Os filtros da tela (menos o da característica com valor, que depende de parâmetro), mais os de prazo e de custo. */
function filtros() {
	const { caracteristica_valor, ...daTela } = tela.campos();
	const daUltima = (parcial) => `IFNULL((SELECT uf.QTDE FROM ${prod.apontadoPorOrdem(parcial)} uf WHERE uf.PRODUCAO = p.CODIGO), 0)`;
	return {
		...prod.filtrosDaTela(daTela),
		// O mesmo valor da tela, sem procurar a última etapa ordem a ordem
		produzido: { ...daTela.produzido, sql: daUltima() },
		com_parcial: { ...daTela.com_parcial, sql: `IF(${daUltima(true)} > 0, 'S', 'N')` },
		encerrado_parcial: { ...daTela.encerrado_parcial, sql: daUltima(true) },
		encerrada_atraso: { rotulo: 'Encerrada com atraso', grupo: 'Ordem', tipo: 'sn', sql: `IF(${ENCERRADA_COM_ATRASO}, 'S', 'N')` },
		componente_sem_custo: {
			rotulo: 'Com componente sem custo', grupo: 'Custos', tipo: 'sn', permissao: CUSTOS,
			sql: `IF(EXISTS (SELECT 1 FROM ${PROD()}.ajuste_empenho sc WHERE sc.PRODUCAO = p.CODIGO AND sc.CUSTO = 0), 'S', 'N')`,
		},
	};
}

module.exports = {
	chave: 'ordens_producao', nome: 'Ordens de produção', modulo: 'PPCP', nivel: 'ordem de produção',
	descricao: 'Ordens com produto, quantidade concluída, prazo, pedidos de origem e custo dos componentes.',
	registro: ['p.CODIGO'],
	inicial: { colunas: ['ordem', 'inicio', 'previsao', 'produto', 'situacao', 'quantidade', 'concluida'], totais: [{ campo: 'quantidade', funcao: 'soma' }, { campo: 'concluida', funcao: 'soma' }] },
	// DATE(): as colunas têm hora, e o último dia do período ficaria de fora
	datas: {
		inicio: { rotulo: 'Início', sql: 'DATE(p.INICIO)' },
		previsao: { rotulo: 'Previsão de término', sql: 'DATE(p.PREVISAO)' },
		termino: { rotulo: 'Término', sql: 'DATE(p.TERMINO)' },
	},
	opcoes: {},
	condicoes: () => ['p.CODIGO > 0'],
	de: (precisa = new Set()) => `${PROD()}.producoes p
	${prod.JUNCAO_PRODUTO()}
	${Object.keys(JUNCOES).filter((k) => [...precisa].flat().includes(k)).map((k) => JUNCOES[k]()).join('\n	')}`,
	campos, filtros,
	listas: (req) => prod.listasDaTela(req, tela.catalogo, filtros()),
	acesso: prod.acesso('424.01'),
};
