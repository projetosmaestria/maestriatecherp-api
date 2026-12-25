const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/espelho_fiscal_filtros');
const trava = require('./fechamento_fiscal/trava');

/*
 * Contábil e Escrita > Escrita fiscal > Espelho fiscal (etapa 1 da migração do Gerar SPED Fiscal; decisões de
 * 12/12/2026 em docs/sped_fiscal/espelho_fiscal.md). Substitui as telas do desktop CONTABIL/SincronizarNotas.pas (381)
 * e CONTABIL/AuditarNotas.pas (382). Regras, sem HTTP.
 *
 * O espelho é a cópia das notas do faturamento que o SPED Fiscal, a apuração do ICMS e o livro fiscal (por padrão)
 * leem: principal.cad_nf_espelho, mvto_produtos_espelho (só TIPO 'F'), mvto_tributos_espelho, mvto_servicos_espelho,
 * cad_cte_espelho e cte_composicao_servico_espelho. Desde o script_espelho_fiscal.sql as tabelas têm a chave primária
 * das de origem (CODIGO, ID_CTE e ID).
 *
 * Sincronizar (decisão 2): copia só as notas do período que ainda não estão no espelho, com o MESMO filtro na contagem
 * e na cópia (o do desktop: empresa escolhida, série que gera livro fiscal, sem erro de gravação, número diferente de
 * zero, data de entrada/saída no período), e só os itens dessas notas (o desktop reinseria os itens de todas as notas
 * do período e os duplicava). Tudo numa transação. As colunas copiadas são as que existem nas duas tabelas, pelo nome
 * (o desktop copiava com "Select *", pela posição). Com a 381.02, gera também a recuperação de ST
 * (sped_efd.recuperacao_st) das compras com ST até o fim do período, como o botão "Buscar entradas c/ ST".
 *
 * Diferenças (decisão 4): nota do espelho que não existe mais no faturamento ou cujo cabeçalho/itens mudaram depois da
 * sincronização. "Atualizar do faturamento" copia de novo a nota (ou a tira do espelho, se foi excluída).
 *
 * Exclusão (decisão 10): notas escolhidas (382.03) ou o período (382.02), numa transação, com os itens, a recuperação de
 * ST gerada pelo SPED e não usada, e (no período) os CT-e. Se o período já tem SPED Fiscal gerado (principal.cad_sped),
 * a API pede confirmação (409 sped_gerado) antes de excluir ou atualizar.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const { SQL, ENT_SAI, SITUACOES, FATURAMENTO, dataSql } = filtros;

const MAX_DIAS = 366;
const MAX_NOTAS = 2000; // por ação (atualizar, excluir, incluir pendentes)
const LOTE = 500;

class ErroEspelho extends Error {
	constructor(tipo, message, detalhes) {
		super(message);
		this.tipo = tipo; // invalido (422), nao_encontrado (404), sped_gerado e mes_fechado (409), vazio (422)
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
async function executar(sql, replacements, transaction) {
	const [resultado] = await principal.query(sql, { replacements, transaction });
	if (!resultado) return 0;
	if (typeof resultado === 'number') return resultado;
	return Number(resultado.affectedRows) || 0;
}
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));
const listaDe = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const nomeBanco = () => `${bancoEmpresa.prefixo()}_principal`;
/** Põe o banco da empresa nas tabelas das expressões do catálogo (escritas sem o banco). */
const comBanco = (sql) => String(sql).replace(/(FROM|JOIN) (cad_nf|mvto_\w+)\b/g, (_, k, t) => `${k} ${PRI}.${t}`);

/* ------------------------------------------------------------------ período e empresas */

function lerData(v) {
	const t = texto(v);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return null;
	const [a, mes, d] = t.includes('/') ? [m[3], m[2], m[1]] : [m[1], m[2], m[3]];
	const data = new Date(Date.UTC(+a, +mes - 1, +d));
	if (data.getUTCFullYear() !== +a || data.getUTCMonth() !== +mes - 1 || data.getUTCDate() !== +d) return null;
	return `${a}-${mes}-${d}`;
}
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

/** Período: mes=AAAA-MM (o do desktop) ou data_inicial/data_final (até 366 dias). */
function lerPeriodo(q, problemas) {
	const mes = texto(q.mes).match(/^(\d{4})-(\d{2})$/);
	if (mes && +mes[2] >= 1 && +mes[2] <= 12) {
		return { inicio: `${mes[1]}-${mes[2]}-01`, fim: `${mes[1]}-${mes[2]}-${String(ultimoDia(+mes[1], +mes[2])).padStart(2, '0')}` };
	}
	if (texto(q.mes)) {
		problemas.push('Mês inválido: use o formato mm/aaaa.');
		return null;
	}
	const inicio = lerData(q.data_inicial);
	const fim = lerData(q.data_final);
	if (!inicio || !fim) {
		problemas.push('Informe o mês ou as datas inicial e final do período.');
		return null;
	}
	if (fim < inicio) problemas.push('A data final é anterior à inicial.');
	else if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > MAX_DIAS) problemas.push(`O período pode ter no máximo ${MAX_DIAS} dias.`);
	return { inicio, fim };
}

/** Empresas escolhidas (filiais=1,2 ou filial=1), só as liberadas ao usuário. */
async function lerFiliais(req, q, problemas) {
	const pedidas = listaDe(q.filiais !== undefined ? q.filiais : q.filial);
	const invalidas = pedidas.filter((f) => !(inteiro(f) >= 0));
	if (!pedidas.length) {
		problemas.push('Escolha ao menos uma empresa.');
		return [];
	}
	if (invalidas.length) {
		problemas.push(`Empresa inválida: ${invalidas.join(', ')}.`);
		return [];
	}
	const codigos = [...new Set(pedidas.map(Number))];
	const liberadas = await filiais.permitidas(req);
	const negadas = liberadas ? codigos.filter((c) => !liberadas.includes(c)) : [];
	if (negadas.length) problemas.push(`Empresa não liberada para você: ${negadas.join(', ')} (Colaboradores > Liberação de filial).`);
	return codigos;
}

async function lerFiltrosAcao(req, q) {
	const problemas = [];
	const lista = await lerFiliais(req, q, problemas);
	const periodo = lerPeriodo(q, problemas);
	if (problemas.length) throw new ErroEspelho('invalido', problemas.join(' '), { erros: problemas });
	return { filiais: lista, ...periodo };
}

/* ------------------------------------------------------------------ estrutura */

/** Colunas que existem na tabela de origem e no espelho, na ordem da origem. */
async function colunasComuns(origem, transaction) {
	const linhas = await consultar(`SELECT o.COLUMN_NAME c FROM information_schema.COLUMNS o
		JOIN information_schema.COLUMNS e ON e.TABLE_SCHEMA = o.TABLE_SCHEMA AND e.TABLE_NAME = :espelho AND e.COLUMN_NAME = o.COLUMN_NAME
		WHERE o.TABLE_SCHEMA = :banco AND o.TABLE_NAME = :origem ORDER BY o.ORDINAL_POSITION`,
	{ banco: nomeBanco(), origem, espelho: `${origem}_espelho` }, transaction);
	if (!linhas.length) throw new Error(`Espelho fiscal: tabela ${origem}_espelho não encontrada. Rode o script_espelho_fiscal.sql.`);
	return linhas.map((l) => `\`${l.c}\``).join(', ');
}

// Tabelas da nota e do CT-e: coluna que liga à nota e filtro das linhas copiadas
const TABELAS_NOTA = [
	{ origem: 'cad_nf', nota: 'CODIGO' },
	{ origem: 'mvto_produtos', nota: 'CHAVE_MVTO', onde: "TIPO = 'F'" },
	{ origem: 'mvto_tributos', nota: 'CHAVE_MVTO' },
	{ origem: 'mvto_servicos', nota: 'CHAVE_MVTO' },
];
const TABELAS_CTE = [
	{ origem: 'cad_cte', nota: 'ID_CTE' },
	{ origem: 'cte_composicao_servico', nota: 'LIG_ID_CTE' },
];

/** Copia do faturamento para o espelho as linhas das notas (as que já estão no espelho ficam como estão). */
async function copiar(tabelas, codigos, transaction) {
	const contagem = {};
	for (const t of tabelas) {
		const cols = await colunasComuns(t.origem, transaction);
		contagem[t.origem] = 0;
		for (const lote of lotes(codigos)) {
			contagem[t.origem] += await executar(`INSERT IGNORE INTO ${PRI}.\`${t.origem}_espelho\` (${cols})
				SELECT ${cols} FROM ${PRI}.\`${t.origem}\` WHERE ${t.nota} IN (:codigos)${t.onde ? ` AND ${t.onde}` : ''}`, { codigos: lote }, transaction);
		}
	}
	return contagem;
}

/** Apaga do espelho as linhas das notas (da última tabela para a primeira). */
async function apagar(tabelas, codigos, transaction) {
	const contagem = {};
	for (const t of [...tabelas].reverse()) {
		contagem[t.origem] = 0;
		for (const lote of lotes(codigos)) {
			contagem[t.origem] += await executar(`DELETE FROM ${PRI}.\`${t.origem}_espelho\` WHERE ${t.nota} IN (:codigos)`, { codigos: lote }, transaction);
		}
	}
	return contagem;
}

async function existeRecuperacaoSt(transaction) {
	const [linha] = await consultar(`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'recuperacao_st'`,
		{ banco: `${bancoEmpresa.prefixo()}_sped_efd` }, transaction);
	return n(linha && linha.n) > 0;
}

/* ------------------------------------------------------------------ pendentes e sincronização */

// Notas do faturamento que entram no espelho e ainda não estão nele (o filtro do desktop, igual na contagem e na cópia)
const PENDENTES_NF = () => `FROM ${PRI}.cad_nf N
	JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
	WHERE N.FILIAL IN (:filiais) AND S.GERAR = 'S' AND N.ERRO_GRAV <> 'S' AND N.NUMERO_NF <> 0
	AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
	AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`;
const PENDENTES_CTE = () => `FROM ${PRI}.cad_cte N
	JOIN ${PRI}.series S ON S.CODIGO = N.LIG_ID_SERIE AND S.FILIAL = N.LIG_ID_FILIAL
	WHERE N.LIG_ID_FILIAL IN (:filiais) AND S.GERAR = 'S' AND N.NUMERO_CTE <> 0
	AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
	AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_cte_espelho E WHERE E.ID_CTE = N.ID_CTE)`;

const PARTICIPANTE_JOIN = () => `LEFT JOIN ${PUB}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${PUB}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR`;

function formatarResumo(l) {
	return {
		codigo: n(l.codigo),
		filial: n(l.filial),
		numero: n(l.numero),
		serie: texto(l.serie),
		modelo: texto(l.modelo),
		data_emissao: l.data_emissao || null,
		data_saida_entrada: l.data_saida_entrada || null,
		participante: texto(l.participante),
		ent_sai: texto(l.ent_sai),
		ent_sai_nome: ENT_SAI[texto(l.ent_sai)] || '',
		total_nf: r2(l.total_nf),
		valor_icms: r2(l.valor_icms),
		situacao: l.situacao === 'C' ? 'C' : 'N',
		situacao_nome: SITUACOES[l.situacao === 'C' ? 'C' : 'N'],
	};
}
const SELECT_RESUMO = () => `N.CODIGO codigo, N.FILIAL filial, N.NUMERO_NF numero, TRIM(S.SERIE) serie, TRIM(S.MODELO) modelo,
	${dataSql('N.DATA_EMISSAO')} data_emissao, ${dataSql('N.DATA_SAIDA_ENTRADA')} data_saida_entrada,
	${SQL.PARTICIPANTE} participante, T.ENT_SAI ent_sai, N.TOTAL_NF total_nf, N.VALOR_ICMS valor_icms, ${SQL.SITUACAO} situacao`;

/** GET /contabil_espelho_fiscal/pendentes — notas e CT-e do período que ainda não estão no espelho. */
async function pendentes(req, q) {
	const f = await lerFiltrosAcao(req, q);
	const repl = { filiais: f.filiais, inicio: f.inicio, fim: f.fim };
	const [notas, [cte]] = await Promise.all([
		consultar(`SELECT ${SELECT_RESUMO()} ${PENDENTES_NF().replace('WHERE', `LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			${PARTICIPANTE_JOIN()}
			WHERE`)} ORDER BY N.DATA_SAIDA_ENTRADA, N.NUMERO_NF LIMIT ${MAX_NOTAS}`, repl),
		consultar(`SELECT COUNT(*) n ${PENDENTES_CTE()}`, repl),
	]);
	return { periodo: f, notas: notas.map(formatarResumo), ctes: n(cte && cte.n), limite: MAX_NOTAS };
}

/**
 * POST /contabil_espelho_fiscal/sincronizar — { filiais, mes | data_inicial e data_final, codigos? (só essas notas
 * pendentes) }. Copia as notas pendentes, seus itens, os CT-e (só sem `codigos`) e, com `recuperacaoSt`, a recuperação
 * de ST. Devolve as quantidades copiadas.
 */
async function sincronizar(req, body, { recuperacaoSt = false } = {}) {
	const f = await lerFiltrosAcao(req, body || {});
	const escolhidas = listaDe(body && body.codigos).map(inteiro).filter((c) => c > 0);
	if (escolhidas.length > MAX_NOTAS) throw new ErroEspelho('invalido', `Escolha no máximo ${MAX_NOTAS} notas por vez.`);
	const repl = { filiais: f.filiais, inicio: f.inicio, fim: f.fim, escolhidas };
	return principal.transaction(async (transaction) => {
		const linhasNf = await consultar(`SELECT N.CODIGO codigo, N.FILIAL filial, ${dataSql('N.DATA_SAIDA_ENTRADA')} data ${PENDENTES_NF()}${escolhidas.length ? ' AND N.CODIGO IN (:escolhidas)' : ''}
			ORDER BY N.CODIGO FOR UPDATE`, repl, transaction);
		const linhasCte = escolhidas.length ? [] : await consultar(`SELECT N.ID_CTE codigo, N.LIG_ID_FILIAL filial, ${dataSql('N.DATA_SAIDA_ENTRADA')} data ${PENDENTES_CTE()} ORDER BY N.ID_CTE`, repl, transaction);
		await exigirMesAberto([...linhasNf, ...linhasCte], 'incluir as notas no espelho', transaction);
		const [notas, ctes] = [linhasNf, linhasCte].map((l) => l.map((x) => n(x.codigo)));
		const copiadas = notas.length ? await copiar(TABELAS_NOTA, notas, transaction) : {};
		const copiadosCte = ctes.length ? await copiar(TABELAS_CTE, ctes, transaction) : {};

		let st = null;
		if (recuperacaoSt && !escolhidas.length && (await existeRecuperacaoSt(transaction))) {
			// Compras com ST até o fim do período (o "Buscar entradas c/ ST" do desktop, que comparava "< fim" e deixava o
			// último dia de fora, e não filtrava TIPO 'F' nos itens)
			st = await executar(`INSERT INTO ${SPED}.recuperacao_st (CHAVE_MVTO_ULT, DATA_EMISSAO_ULT, ITEM, PRODUTO, QTDE_ENTRADA, FATOR_VAL, FATOR_QTDE, GERADO_POR)
				SELECT NF.CODIGO, NF.DATA_EMISSAO, M.ITEM, M.PRODUTO, M.QUANTIDADE, M.FATOR_VAL, M.FATOR_QTDE, 'SPED'
				FROM ${PRI}.cad_nf NF
				JOIN ${PRI}.mvto_produtos M ON M.CHAVE_MVTO = NF.CODIGO AND M.TIPO = 'F'
				JOIN ${PRI}.series S ON S.CODIGO = NF.SERIE
				JOIN ${PRI}.transacoes T ON T.FILIAL = NF.FILIAL AND T.CODIGO = NF.TRANSACAO
				WHERE NF.FILIAL IN (:filiais) AND NF.DATA_EMISSAO <= :fim AND NF.BASE_ICMS_SUB > 0 AND NF.VALOR_ICMS_SUB > 0
				AND NF.CANCELADA <> 'S' AND S.MODELO IN ('1A', '01', '55') AND S.GERAR = 'S' AND T.ENT_SAI = 'E' AND T.TIPO = 'C'
				AND NOT EXISTS (SELECT 1 FROM ${SPED}.recuperacao_st R WHERE R.CHAVE_MVTO_ULT = NF.CODIGO)`, repl, transaction);
		}
		return {
			periodo: f,
			notas: notas.length,
			codigos: notas,
			ctes: ctes.length,
			itens: n(copiadas.mvto_produtos),
			tributos: n(copiadas.mvto_tributos),
			servicos: n(copiadas.mvto_servicos),
			composicao_cte: n(copiadosCte.cte_composicao_servico),
			recuperacao_st: st,
		};
	});
}

/* ------------------------------------------------------------------ diferenças com o faturamento */

// Cabeçalho comparado: coluna, rótulo e tipo
const COMPARADOS = [
	['NUMERO_NF', 'Número', 'numero'], ['SERIE', 'Série', 'numero'], ['TRANSACAO', 'Transação', 'numero'],
	['CODIGO_CLI_FOR', 'Cliente/fornecedor', 'numero'], ['DATA_EMISSAO', 'Data de emissão', 'data'],
	['DATA_SAIDA_ENTRADA', 'Data de entrada/saída', 'data'], ['CHAVE_NFE', 'Chave de acesso', 'texto'],
	['CANCELADA', 'Cancelada', 'texto'], ['SITUACAO_NFE', 'Situação da NF-e', 'texto'],
	['TOTAL_NF', 'Total da nota', 'moeda'], ['TOTAL_PRODUTOS', 'Total dos produtos', 'moeda'], ['TOTAL_SERVICOS', 'Total dos serviços', 'moeda'],
	['BASE_ICMS', 'Base do ICMS', 'moeda'], ['VALOR_ICMS', 'Valor do ICMS', 'moeda'], ['BASE_ICMS_SUB', 'Base do ICMS ST', 'moeda'],
	['VALOR_ICMS_SUB', 'Valor do ICMS ST', 'moeda'], ['VALOR_IPI', 'Valor do IPI', 'moeda'],
];
const valorComparado = (tipo, v) => {
	if (v === null || v === undefined) return tipo === 'moeda' || tipo === 'numero' ? 0 : '';
	if (tipo === 'moeda') return r2(v);
	if (tipo === 'numero') return n(v);
	if (tipo === 'data') return v instanceof Date ? v.toISOString().slice(0, 10) : texto(v).slice(0, 10);
	return texto(v);
};
const mostrar = (tipo, v) => (tipo === 'moeda' ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
	: tipo === 'data' ? (v && v > '1900' ? dataBr(v) : '(sem data)') : String(v === '' ? '(vazio)' : v));

// Quantidade e total dos itens (produtos F e serviços) por nota, no faturamento ("o") e no espelho ("e")
const RESUMO_ITENS = (sufixo) => `
	(SELECT COUNT(*) FROM ${PRI}.mvto_produtos${sufixo} i WHERE i.CHAVE_MVTO = E.CODIGO AND i.TIPO = 'F') itens${sufixo},
	(SELECT COALESCE(SUM(i.TOTAL), 0) FROM ${PRI}.mvto_produtos${sufixo} i WHERE i.CHAVE_MVTO = E.CODIGO AND i.TIPO = 'F') total_itens${sufixo},
	(SELECT COALESCE(SUM(i.VALOR_ICMS), 0) FROM ${PRI}.mvto_tributos${sufixo} i WHERE i.CHAVE_MVTO = E.CODIGO) icms_itens${sufixo},
	(SELECT COUNT(*) FROM ${PRI}.mvto_servicos${sufixo} i WHERE i.CHAVE_MVTO = E.CODIGO) servicos${sufixo}`;

/** Compara a nota do espelho (E) com a do faturamento (O); lista vazia = iguais. */
function compararNota(l) {
	if (l.O_CODIGO === null || l.O_CODIGO === undefined) return [{ campo: 'nota', rotulo: 'Nota', espelho: 'no espelho', faturamento: 'excluída do faturamento' }];
	const lista = [];
	for (const [coluna, rotulo, tipo] of COMPARADOS) {
		const e = valorComparado(tipo, l[`E_${coluna}`]);
		const o = valorComparado(tipo, l[`O_${coluna}`]);
		if (e !== o) lista.push({ campo: coluna.toLowerCase(), rotulo, espelho: mostrar(tipo, e), faturamento: mostrar(tipo, o) });
	}
	for (const [campo, rotulo, tipo] of [['itens', 'Quantidade de itens', 'numero'], ['total_itens', 'Total dos itens', 'moeda'],
		['icms_itens', 'ICMS dos itens', 'moeda'], ['servicos', 'Quantidade de serviços', 'numero']]) {
		const e = valorComparado(tipo, l[`${campo}_espelho`]);
		const o = valorComparado(tipo, l[campo]);
		if (e !== o) lista.push({ campo, rotulo, espelho: mostrar(tipo, e), faturamento: mostrar(tipo, o) });
	}
	return lista;
}

async function linhasComparacao(where, repl, transaction) {
	return consultar(`SELECT E.CODIGO codigo, E.FILIAL filial, E.NUMERO_NF numero, TRIM(S.SERIE) serie, TRIM(S.MODELO) modelo,
		${dataSql('E.DATA_SAIDA_ENTRADA')} data_saida_entrada, ${SQL.PARTICIPANTE.replace(/N\./g, 'E.')} participante,
		O.CODIGO O_CODIGO,
		${COMPARADOS.map(([c]) => `E.${c} E_${c}, O.${c} O_${c}`).join(', ')},
		${RESUMO_ITENS('')}, ${RESUMO_ITENS('_espelho')}
		FROM ${PRI}.cad_nf_espelho E
		LEFT JOIN ${PRI}.cad_nf O ON O.CODIGO = E.CODIGO
		LEFT JOIN ${PRI}.series S ON S.CODIGO = E.SERIE
		LEFT JOIN ${PUB}.cad_clie C ON E.CLI_FOR = 'C' AND C.CODIGO = E.CODIGO_CLI_FOR
		LEFT JOIN ${PUB}.cad_forn F ON E.CLI_FOR <> 'C' AND F.CODIGO = E.CODIGO_CLI_FOR
		WHERE ${where} ORDER BY E.DATA_SAIDA_ENTRADA, E.NUMERO_NF`, repl, transaction);
}

function formatarDiferenca(l) {
	const diferencas = compararNota(l);
	return {
		codigo: n(l.codigo), filial: n(l.filial), numero: n(l.numero), serie: texto(l.serie), modelo: texto(l.modelo),
		data_saida_entrada: l.data_saida_entrada || null, participante: texto(l.participante),
		excluida: l.O_CODIGO === null || l.O_CODIGO === undefined,
		diferencas,
	};
}

/** GET /contabil_espelho_fiscal/diferencas — notas do espelho no período que mudaram ou saíram do faturamento. */
async function diferencas(req, q) {
	const f = await lerFiltrosAcao(req, q);
	const linhas = await linhasComparacao('E.FILIAL IN (:filiais) AND E.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim', { filiais: f.filiais, inicio: f.inicio, fim: f.fim });
	const lista = linhas.map(formatarDiferenca).filter((d) => d.diferencas.length);
	return { periodo: f, notas: lista.slice(0, MAX_NOTAS), total: lista.length, limite: MAX_NOTAS };
}

/* ------------------------------------------------------------------ SPED já gerado */

/** SPED Fiscal já gerado (principal.cad_sped) para as empresas nos meses do período. */
async function spedGerado(lista, inicio, fim, transaction) {
	const linhas = await consultar(`SELECT LIG_ID_FILIAL filial, ANO ano, MES mes, ${dataSql('MAX(DATA_CADASTRO)')} data
		FROM ${PRI}.cad_sped WHERE TIPO_ARQUIVO = 'F' AND LIG_ID_FILIAL IN (:filiais) AND (ANO * 100 + MES) BETWEEN :de AND :ate
		GROUP BY LIG_ID_FILIAL, ANO, MES ORDER BY ANO, MES, LIG_ID_FILIAL`,
	{ filiais: lista, de: Number(inicio.slice(0, 4)) * 100 + Number(inicio.slice(5, 7)), ate: Number(fim.slice(0, 4)) * 100 + Number(fim.slice(5, 7)) }, transaction);
	return linhas.map((l) => ({ filial: n(l.filial), ano: n(l.ano), mes: n(l.mes), data: l.data || null }));
}

/** Mês fiscal fechado não aceita mudança no espelho (409 mes_fechado). periodos: [{ filial, data | inicio, fim }]. */
const exigirMesAberto = (periodos, acao, transaction) => trava.exigirAberto(periodos, acao, (m) => new ErroEspelho('mes_fechado', m), transaction);

function exigirConfirmacaoSped(gerados, confirmado, acao) {
	if (!gerados.length || confirmado) return;
	const meses = gerados.map((g) => `${String(g.mes).padStart(2, '0')}/${g.ano} (empresa ${g.filial}${g.data ? `, gerado em ${dataBr(g.data)}` : ''})`);
	throw new ErroEspelho('sped_gerado', `O SPED Fiscal já foi gerado em ${meses.join(', ')}. Depois de ${acao}, gere o SPED de novo e retifique o arquivo entregue. Confirma?`,
		{ sped_gerado: gerados, confirmar: 'confirmar_sped' });
}

/* ------------------------------------------------------------------ notas escolhidas */

/** Notas do espelho escolhidas (códigos), de empresas liberadas; 404 com as que não existem. */
async function notasEscolhidas(req, codigosPedidos, transaction) {
	const codigos = [...new Set(listaDe(codigosPedidos).map(inteiro).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroEspelho('invalido', 'Escolha ao menos uma nota.');
	if (codigos.length > MAX_NOTAS) throw new ErroEspelho('invalido', `Escolha no máximo ${MAX_NOTAS} notas por vez.`);
	const cond = await filiais.condicao(req, 'E.FILIAL');
	const linhas = await consultar(`SELECT E.CODIGO codigo, E.FILIAL filial, E.NUMERO_NF numero, ${dataSql('E.DATA_SAIDA_ENTRADA')} data,
		E.TOTAL_NF total_nf, E.VALOR_ICMS valor_icms, E.CANCELADA cancelada
		FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO IN (:codigos)${cond} FOR UPDATE`, { codigos }, transaction);
	const achadas = new Set(linhas.map((l) => n(l.codigo)));
	const faltam = codigos.filter((c) => !achadas.has(c));
	if (faltam.length) {
		const um = faltam.length === 1;
		throw new ErroEspelho('nao_encontrado', `${um ? 'A nota' : 'As notas'} ${faltam.join(', ')} não ${um ? 'está' : 'estão'} no espelho (ou ${um ? 'é' : 'são'} de empresa não liberada para você): atualize a tela.`, { codigos: faltam });
	}
	return linhas.map((l) => ({ codigo: n(l.codigo), filial: n(l.filial), numero: n(l.numero), data: l.data, total_nf: r2(l.total_nf), valor_icms: r2(l.valor_icms), cancelada: l.cancelada }));
}

const periodoDas = (notas) => {
	const datas = notas.map((x) => x.data).filter(Boolean).sort();
	return { inicio: datas[0] || '1900-01-01', fim: datas[datas.length - 1] || '1900-01-01' };
};

/**
 * POST /contabil_espelho_fiscal/atualizar — { codigos, confirmar_sped }: copia de novo do faturamento as notas
 * escolhidas (itens e tributos inclusive); a que não existe mais no faturamento sai do espelho.
 */
async function atualizar(req, body) {
	return principal.transaction(async (transaction) => {
		const notas = await notasEscolhidas(req, body && body.codigos, transaction);
		const p = periodoDas(notas);
		await exigirMesAberto(notas, 'atualizar o espelho', transaction);
		exigirConfirmacaoSped(await spedGerado([...new Set(notas.map((x) => x.filial))], p.inicio, p.fim, transaction), body && body.confirmar_sped, 'atualizar o espelho');
		const codigos = notas.map((x) => x.codigo);
		const antes = new Map((await linhasComparacao('E.CODIGO IN (:codigos)', { codigos }, transaction)).map((l) => [n(l.codigo), formatarDiferenca(l)]));
		await apagar(TABELAS_NOTA, codigos, transaction);
		const noFaturamento = (await consultar(`SELECT CODIGO codigo FROM ${PRI}.cad_nf WHERE CODIGO IN (:codigos)`, { codigos }, transaction)).map((l) => n(l.codigo));
		if (noFaturamento.length) await copiar(TABELAS_NOTA, noFaturamento, transaction);
		const ficou = new Set(noFaturamento);
		return notas.map((nota) => ({
			...nota,
			acao: ficou.has(nota.codigo) ? 'atualizada' : 'removida',
			diferencas: (antes.get(nota.codigo) || { diferencas: [] }).diferencas,
		}));
	});
}

/** Tira do espelho as notas (com os itens) e a recuperação de ST gerada pelo SPED que ainda não foi usada. */
async function excluirNotas(codigos, transaction) {
	const contagem = await apagar(TABELAS_NOTA, codigos, transaction);
	let st = 0;
	if (await existeRecuperacaoSt(transaction)) {
		for (const lote of lotes(codigos)) {
			st += await executar(`DELETE FROM ${SPED}.recuperacao_st WHERE CHAVE_MVTO_ULT IN (:codigos) AND GERADO_POR = 'SPED' AND QTDE_UTILIZADA = 0`, { codigos: lote }, transaction);
		}
	}
	return { excluidas: n(contagem.cad_nf), itens: n(contagem.mvto_produtos), tributos: n(contagem.mvto_tributos), servicos: n(contagem.mvto_servicos), recuperacao_st: st };
}

/** DELETE /contabil_espelho_fiscal/notas — { codigos, confirmar_sped }: exclui do espelho as notas escolhidas. */
async function excluir(req, body) {
	return principal.transaction(async (transaction) => {
		const notas = await notasEscolhidas(req, body && body.codigos, transaction);
		const p = periodoDas(notas);
		await exigirMesAberto(notas, 'excluir as notas do espelho', transaction);
		exigirConfirmacaoSped(await spedGerado([...new Set(notas.map((x) => x.filial))], p.inicio, p.fim, transaction), body && body.confirmar_sped, 'excluir as notas do espelho');
		const resultado = await excluirNotas(notas.map((x) => x.codigo), transaction);
		return { notas, ...resultado };
	});
}

/** DELETE /contabil_espelho_fiscal/periodo — { filiais, mes | datas, confirmar_sped }: limpa o período do espelho (notas e CT-e). */
async function excluirPeriodo(req, body) {
	const f = await lerFiltrosAcao(req, body || {});
	return principal.transaction(async (transaction) => {
		await exigirMesAberto(f.filiais.map((filial) => ({ filial, inicio: f.inicio, fim: f.fim })), 'excluir o período do espelho', transaction);
		exigirConfirmacaoSped(await spedGerado(f.filiais, f.inicio, f.fim, transaction), body && body.confirmar_sped, 'excluir o período do espelho');
		const repl = { filiais: f.filiais, inicio: f.inicio, fim: f.fim };
		const codigos = (await consultar(`SELECT CODIGO codigo FROM ${PRI}.cad_nf_espelho WHERE FILIAL IN (:filiais) AND DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim FOR UPDATE`, repl, transaction)).map((l) => n(l.codigo));
		const ctes = (await consultar(`SELECT ID_CTE codigo FROM ${PRI}.cad_cte_espelho WHERE LIG_ID_FILIAL IN (:filiais) AND DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim FOR UPDATE`, repl, transaction)).map((l) => n(l.codigo));
		if (!codigos.length && !ctes.length) throw new ErroEspelho('vazio', `Não há notas no espelho de ${dataBr(f.inicio)} a ${dataBr(f.fim)} nas empresas escolhidas.`);
		const resultado = codigos.length ? await excluirNotas(codigos, transaction) : { excluidas: 0, itens: 0, tributos: 0, servicos: 0, recuperacao_st: 0 };
		const cte = ctes.length ? await apagar(TABELAS_CTE, ctes, transaction) : {};
		return { periodo: f, codigos, ...resultado, ctes: n(cte.cad_cte) };
	});
}

/* ------------------------------------------------------------------ situação do mês */

/** GET /contabil_espelho_fiscal/situacao — faixa da tela: no espelho, pendentes, diferenças e SPED gerado. */
async function situacao(req, q) {
	const f = await lerFiltrosAcao(req, q);
	const repl = { filiais: f.filiais, inicio: f.inicio, fim: f.fim };
	const [[espelho], [pendNf], [pendCte], dif, gerados] = await Promise.all([
		consultar(`SELECT COUNT(*) n, COALESCE(SUM(TOTAL_NF), 0) total FROM ${PRI}.cad_nf_espelho WHERE FILIAL IN (:filiais) AND DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim`, repl),
		consultar(`SELECT COUNT(*) n ${PENDENTES_NF()}`, repl),
		consultar(`SELECT COUNT(*) n ${PENDENTES_CTE()}`, repl),
		diferencas(req, q),
		spedGerado(f.filiais, f.inicio, f.fim),
	]);
	const pendentesNotas = n(pendNf && pendNf.n);
	const noEspelho = n(espelho && espelho.n);
	let estado = 'sincronizado';
	if (!noEspelho) estado = pendentesNotas ? 'nao_sincronizado' : 'sem_notas';
	else if (pendentesNotas || n(pendCte && pendCte.n)) estado = 'pendente';
	else if (dif.total) estado = 'diferente';
	return {
		periodo: f,
		estado,
		no_espelho: noEspelho,
		total_espelho: r2(espelho && espelho.total),
		pendentes: pendentesNotas,
		ctes_pendentes: n(pendCte && pendCte.n),
		diferencas: dif.total,
		excluidas_faturamento: dif.notas.filter((d) => d.excluida).length,
		sped_gerado: gerados,
	};
}

/* ------------------------------------------------------------------ listagem */

const FROM = () => `${PRI}.cad_nf_espelho N
	LEFT JOIN ${PRI}.series S ON S.CODIGO = N.SERIE
	LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
	LEFT JOIN ${PRI}.empresas emp ON emp.FILIAL = N.FILIAL
	${PARTICIPANTE_JOIN()}`;

const SELECT_LISTA = () => `N.CODIGO codigo, N.FILIAL filial, ${SQL.EMPRESA} empresa, N.NUMERO_NF numero, TRIM(S.SERIE) serie,
	TRIM(S.MODELO) modelo, TRIM(COALESCE(N.CHAVE_NFE, '')) chave, ${dataSql('N.DATA_EMISSAO')} data_emissao,
	${dataSql('N.DATA_SAIDA_ENTRADA')} data_saida_entrada, N.TRANSACAO transacao, TRIM(T.NATUREZA) natureza, T.ENT_SAI ent_sai,
	N.CLI_FOR cli_for, N.CODIGO_CLI_FOR codigo_cli_for, ${SQL.PARTICIPANTE} participante, ${SQL.DOCUMENTO} documento,
	N.TOTAL_NF total_nf, N.BASE_ICMS base_icms, N.VALOR_ICMS valor_icms, N.BASE_ICMS_SUB base_icms_st,
	N.VALOR_ICMS_SUB valor_icms_st, N.VALOR_IPI valor_ipi, ${SQL.SITUACAO} situacao,
	${comBanco(SQL.FATURAMENTO)} faturamento`;

const ORDENACOES = {
	codigo: ['N.CODIGO'], numero: ['N.NUMERO_NF'], participante: ['participante'], data_saida_entrada: ['N.DATA_SAIDA_ENTRADA'],
	data_emissao: ['N.DATA_EMISSAO'], ent_sai: ['T.ENT_SAI'], total_nf: ['N.TOTAL_NF'], valor_icms: ['N.VALOR_ICMS'],
	base_icms: ['N.BASE_ICMS'], base_icms_st: ['N.BASE_ICMS_SUB'], valor_icms_st: ['N.VALOR_ICMS_SUB'], valor_ipi: ['N.VALOR_IPI'],
	situacao: ['situacao'], faturamento: ['faturamento'], filial: ['N.FILIAL'], chave: ['N.CHAVE_NFE'], natureza: ['T.NATUREZA'],
};

function ordenacao(ordemPedida, extras) {
	const desempate = 'N.CODIGO DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return `N.DATA_SAIDA_ENTRADA DESC, N.NUMERO_NF DESC, ${desempate}`;
}

/** Busca rápida: número da nota, chave de acesso (44 dígitos), data dd/mm/aaaa ou palavras no nome do participante. */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	const data = /^\d{2}\/\d{2}\/\d{4}$/.test(t) ? lerData(t) : null;
	if (data) return { sql: '(N.DATA_SAIDA_ENTRADA = :busca_data OR N.DATA_EMISSAO = :busca_data)', repl: { busca_data: data } };
	const digitos = t.replace(/\D/g, '');
	if (digitos.length === 44) return { sql: 'N.CHAVE_NFE = :busca_chave', repl: { busca_chave: digitos } };
	if (/^\d{1,10}$/.test(t)) return { sql: '(N.NUMERO_NF = :busca_num OR N.CODIGO = :busca_num)', repl: { busca_num: Number(t) } };
	const repl = {};
	const partes = t.split(/\s+/).filter(Boolean).slice(0, 8).map((p, i) => {
		repl[`busca_${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		return `(${SQL.PARTICIPANTE} LIKE :busca_${i} OR ${SQL.DOCUMENTO} LIKE :busca_${i})`;
	});
	return { sql: partes.join(' AND '), repl };
}

/** Condição (WHERE) e valores da listagem; usada também pela exportação. */
async function condicaoListagem(req, q, { permitido }) {
	const where = ['1 = 1'];
	let repl = {};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('N.FILIAL = :filial');
		repl.filial = filial;
	}
	const problemas = [];
	if (texto(q.mes) || texto(q.data_inicial) || texto(q.data_final)) {
		const p = lerPeriodo(q, problemas);
		if (problemas.length) throw new ErroEspelho('invalido', problemas.join(' '), { erros: problemas });
		where.push('N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim');
		repl = { ...repl, ...p };
	}
	const entSai = texto(q.ent_sai).toUpperCase();
	if (ENT_SAI[entSai]) {
		where.push('T.ENT_SAI = :ent_sai');
		repl.ent_sai = entSai;
	}
	const sit = texto(q.situacao).toUpperCase();
	if (SITUACOES[sit]) where.push(`${SQL.SITUACAO} = '${sit}'`);
	const fat = texto(q.faturamento).toUpperCase();
	if (FATURAMENTO[fat] || fat === 'DX') {
		where.push(`${comBanco(SQL.FATURAMENTO)} IN (:faturamento)`);
		repl.faturamento = fat === 'DX' ? ['D', 'X'] : [fat];
	}
	const codigos = listaDe(q.ids).map(inteiro).filter((c) => c > 0).slice(0, 1000);
	if (codigos.length) {
		where.push('N.CODIGO IN (:codigos)');
		repl.codigos = codigos;
	}
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.avancado) {
		try {
			const campos = Object.fromEntries(Object.entries(filtros.campos()).map(([k, c]) => [k, { ...c, sql: comBanco(c.sql) }]));
			const compilado = compilar(q.avancado, campos, { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroEspelho('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND ') + (await filiais.condicao(req, 'N.FILIAL')), repl };
}

function formatar(l) {
	const entSai = texto(l.ent_sai);
	const sit = l.situacao === 'C' ? 'C' : 'N';
	const fat = FATURAMENTO[l.faturamento] ? l.faturamento : 'I';
	const empresa = texto(l.empresa);
	return {
		codigo: n(l.codigo),
		filial: n(l.filial),
		empresa,
		empresa_texto: `${n(l.filial)}${empresa ? ` - ${empresa}` : ''}`,
		numero: n(l.numero),
		serie: texto(l.serie),
		modelo: texto(l.modelo),
		chave: texto(l.chave),
		data_emissao: l.data_emissao || null,
		data_saida_entrada: l.data_saida_entrada || null,
		transacao: n(l.transacao),
		natureza: texto(l.natureza),
		ent_sai: entSai,
		ent_sai_nome: ENT_SAI[entSai] || '',
		cli_for: texto(l.cli_for),
		codigo_cli_for: n(l.codigo_cli_for),
		participante: texto(l.participante),
		documento: texto(l.documento),
		total_nf: r2(l.total_nf),
		base_icms: r2(l.base_icms),
		valor_icms: r2(l.valor_icms),
		base_icms_st: r2(l.base_icms_st),
		valor_icms_st: r2(l.valor_icms_st),
		valor_ipi: r2(l.valor_ipi),
		situacao: sit,
		situacao_nome: SITUACOES[sit],
		faturamento: fat,
		faturamento_nome: FATURAMENTO[fat],
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** GET /contabil_espelho_fiscal — listagem das notas do espelho. */
async function listar(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM()} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: n(total) };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const sqlExtra = (c) => comBanco(catalogo[c].sql);
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_LISTA()}${extras.map((c) => `, ${sqlExtra(c)} \`col_${c}\``).join('')}
		FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: n(total), data: linhas.map(formatar) };
}

/** Nota do espelho visível ao usuário (cabeçalho da listagem) ou 404. */
async function lerNota(req, codigoPedido) {
	const codigo = inteiro(codigoPedido);
	const cond = codigo > 0 ? await filiais.condicao(req, 'N.FILIAL') : '';
	const [linha] = codigo > 0 ? await consultar(`SELECT ${SELECT_LISTA()} FROM ${FROM()} WHERE N.CODIGO = :codigo${cond}`, { codigo }) : [];
	if (!linha) throw new ErroEspelho('nao_encontrado', `Nota não encontrada no espelho${codigo > 0 ? ` (código ${codigo})` : ''}: pode ter sido excluída ou ser de empresa não liberada.`);
	const nota = formatar(linha);
	const [comparacao] = await linhasComparacao('E.CODIGO = :codigo', { codigo });
	return { ...nota, diferencas: comparacao ? compararNota(comparacao) : [] };
}

/** Texto do log (resumo da nota). */
const descrever = (nota) => `Nota ${nota.numero || nota.codigo}${nota.filial ? ` da empresa ${nota.filial}` : ''}${nota.data ? ` de ${dataBr(nota.data)}` : ''}`;

module.exports = {
	ErroEspelho, lerPeriodo, lerFiltrosAcao, pendentes, sincronizar, diferencas, atualizar, excluir, excluirPeriodo, situacao,
	listar, condicaoListagem, formatar, lerNota, descrever, compararNota, spedGerado, exigirConfirmacaoSped, exigirMesAberto, MAX_NOTAS, TABELAS_NOTA, TABELAS_CTE,
};
