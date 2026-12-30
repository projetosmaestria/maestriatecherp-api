const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de ICMS: estrutura do banco, listagem com o resumo de cada parte, a regra completa (com o nome de
 * cada item das listas), as buscas das listas da tela e onde a regra está gravada (para não excluir regra em uso).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const valoresEnum = (tipo) => (String(tipo || '').match(/'([^']*)'/g) || []).map((v) => v.slice(1, -1));

/*
 * Colunas que entraram aos poucos na tabela (bancos antigos não têm) e o valor que valem quando faltam: o padrão da
 * coluna nos bancos atuais. 40 bancos não têm SITE/MERCOS_ID (não usadas aqui); até 18 colunas faltam nos mais antigos.
 */
const PADROES = {
	ALIQUOTA_DIFAL: '0', CALCULAR_ALIQUOTA_DIFAL: "'N'", SUBTRAI_DESCONTO_BASE_ICMS: "'S'", BASE_CALCULO_ALIQUOTA_DIFAL: "'UNICA'",
	INVERTER_DESTINATARIO_EMITENTE: "'N'", INCIDENCIA_DIFAL: '100', SOMA_PIS_BASE_ICMS: "'N'", SOMA_COFINS_BASE_ICMS: "'N'", SOMA_II_BASE_ICMS: "'N'",
	CALCULO_IMPORTACAO_BASE_ICMS: "'N'", SOMA_FRETE_BASE_ICMS: "'S'", DADOS_ADICIONAIS: 'NULL', ALIQUOTA_ICMS_MONOFASICO: '0', USAR_DESONERACAO: "'N'",
	SOMAR_IPI_BASE_ICMS_PRESUMIDO: "'N'", BASE_CALCULO_ALIQUOTA_ICMSST: "'UNICA'", SOMAR_FCP_BASE_CALCULO_ICMSST: "'N'", CALCULO_IMPORTACAO_TOTAL_NF: "'N'",
	CODIGO_CREDITO_PRESUMIDO: 'NULL', PERCENTUAL_CREDITO_PRESUMIDO: 'NULL',
};

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS coluna, COLUMN_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS tamanho FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'regras_icms'`, { banco: semCrase(PUB()) }, tr);
	if (!linhas.length) throw regras.erro(422, 'Este banco ainda não tem a tabela das regras de ICMS. Atualize o MaestriaTech desktop e abra a tela de novo.');
	const tipo = (c) => (linhas.find((l) => l.coluna === c) || {}).tipo;
	const origem = linhas.find((l) => l.coluna === 'ORIGEM_CST');
	return {
		colunas: new Set(linhas.map((l) => l.coluna)),
		creditoPresumido: ['CODIGO_CREDITO_PRESUMIDO', 'PERCENTUAL_CREDITO_PRESUMIDO'].every((c) => linhas.some((l) => l.coluna === c)),
		// 2 bancos só aceitam UNICA/DUPLA na base do ST e 1 tem ORIGEM_CST de 1 caractere
		basesSt: valoresEnum(tipo('BASE_CALCULO_ALIQUOTA_ICMSST')).filter((v) => t.BASES_ST[v]),
		tamanhoOrigem: origem ? Number(origem.tamanho) || 18 : 18,
	};
}
/** Estrutura do banco (lida uma vez por empresa): { colunas, creditoPresumido, basesSt, tamanhoOrigem }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/** FROM das regras: a tabela, ou (banco antigo) ela com as colunas que faltam nos valores padrão. */
async function fonte(tr = null) {
	const e = await estrutura(tr);
	const faltam = Object.entries(PADROES).filter(([c]) => !e.colunas.has(c)).map(([c, v]) => `${v} AS ${c}`);
	return faltam.length ? `(SELECT x.*, ${faltam.join(', ')} FROM ${PUB()}.regras_icms x)` : `${PUB()}.regras_icms`;
}

/** A regra (bruta) aparece para o usuário? (`filiais`: empresas liberadas, null = todas; ver ../regras_filiais.js) */
const visivel = (g, filiais) => !!g && rf.liberada(g.colunas.FILIAL, filiais);

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porEmpresa = rf.condicaoRegras(filiais, 'r.FILIAL');
	if (porEmpresa) where.push(porEmpresa);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		// Como a busca do desktop: descrição e justificativas; número também no código; 2 ou 3 dígitos no CST/CSOSN; 2 letras nas UFs
		const ou = [`r.DESCRICAO LIKE :t${i}`, `r.JUST_ICMS LIKE :t${i}`, `r.JUST_SUBST LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		if (/^\d{2,3}$/.test(p)) { repl[`c${i}`] = p; ou.push(`TRIM(r.TRAT_TRIBUT) = :c${i}`); }
		if (/^[a-z]{2}$/i.test(p)) {
			repl[`u${i}`] = p.toUpperCase();
			ou.push(`r.UF_EMIT = :u${i}`, `EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_icms_uf u WHERE u.REGRA = r.CODIGO AND u.UF_DEST = :u${i})`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && pedida.campo === 'prioridade') return direcao === 'ASC' ? cat.ORDEM_DESKTOP : `${cat.PRIORIDADE} DESC, r.DESCRICAO`;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do cálculo */ }
	return cat.ORDEM_DESKTOP;
}

const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Textos da regra usados na grid, na prévia, na exportação e no log. */
function textos(c, { ufs = ['*'], qtd = {}, empresa = '' } = {}) {
	const pessoa = (uf, regime, suframa, atividade, consumidor, contribuinte) => [
		uf && uf !== '*' && uf, regime && regime !== '*' && (t.REGIMES_DESTINATARIO[regime] || regime),
		contribuinte && contribuinte !== '*' && (contribuinte === 'S' ? 'contribuinte' : 'não contribuinte'),
		consumidor && consumidor !== '*' && (consumidor === 'S' ? 'consumidor final' : 'não consumidor final'),
		suframa && suframa !== '*' && (suframa === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'), atividade && atividade !== '*' && t.ATIVIDADES[atividade],
	].filter(Boolean).join(', ') || 'Indiferente';
	const transacao = c.TIPO_TRANS && c.TIPO_TRANS !== '*' ? t.TRANSACOES[c.TIPO_TRANS] : '';
	const operacao = [transacao, c.INVERTER_DESTINATARIO_EMITENTE === 'S' && 'invertida'].filter(Boolean).join(' · ') || 'Todas';
	const trat = String(c.TRAT_TRIBUT || '').trim();
	const partes = [];
	if (Number(c.USAR_REGRA_MESAL) === 1) partes.push('ICMS mensal do Simples');
	else if (Number(c.ALIQ_ICMS)) partes.push(`${num(c.ALIQ_ICMS)}%`);
	if (Number(c.INCID_ICMS) && Number(c.INCID_ICMS) !== 100 && Number(c.ALIQ_ICMS)) partes.push(`base ${num(c.INCID_ICMS)}%`);
	if (Number(c.DIFER)) partes.push(`diferimento ${num(c.DIFER)}%`);
	const st = Number(c.ALIQ_SUBST) ? `ST ${num(c.ALIQ_SUBST)}%${Number(c.MARG_SUBST) ? ` · MVA ${num(c.MARG_SUBST)}%` : ''}` : '';
	const produtos = c.APLIC_PROD === 'E'
		? { tipo: 'E', texto: `${qtd.prod || 0} em ${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || 'itens').toLowerCase()}` }
		: { tipo: c.APLIC_PROD, texto: c.APLIC_PROD === 'C' ? 'Condicional' : 'Todos' };
	const ufsTexto = ufs.includes('*') ? 'Todas as UFs' : ufs.join(', ');
	return {
		operacao,
		icms: { tratamento: trat, rotulo: t.NOME_TRATAMENTO[trat] || '', texto: partes.join(' · ') || 'Sem ICMS', st, difal: c.CALCULAR_ALIQUOTA_DIFAL === 'S' ? `DIFAL ${num(c.ALIQUOTA_DIFAL)}%` : '' },
		produtos,
		transacoes: { tipo: c.APLIC_TRANS, texto: c.APLIC_TRANS === 'E' ? plural(qtd.trans || 0, 'transação', 'transações') : 'Todas' },
		atividades: { tipo: c.APLIC_ATIVIDADE, texto: c.APLIC_ATIVIDADE === 'E' ? plural(qtd.ativ || 0, 'CNAE', 'CNAEs') : 'Todas' },
		destino: { tipo: c.APLIC_LOCAL === 'E' || !ufs.includes('*') ? 'E' : 'G', texto: c.APLIC_LOCAL === 'E' ? `${ufsTexto} · ${plural(qtd.local || 0, 'cidade', 'cidades')}` : ufsTexto },
		empresa: Number(c.FILIAL) ? `${c.FILIAL} - ${empresa || '(não encontrada)'}` : 'Todas',
		emitente: pessoa(c.UF_EMIT, c.REGIME_EMIT, c.SUFR_EMIT, c.ATIV_EMIT),
		destinatario: pessoa(null, c.REGIME_DEST, c.SUFR_DEST, c.ATIV_DEST, c.CONSUM_FINAL, c.CONTRIB),
	};
}

const porRegra = (linhas, id) => linhas.filter((x) => Number(x.regra) === id);

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q, filiais);
	const catalogo = cat.colunas();
	const regrasFrom = await fonte();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${regrasFrom} r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.CODIGO, r.DESCRICAO, r.FILIAL, r.TIPO_TRANS, r.UF_EMIT, r.REGIME_EMIT, r.SUFR_EMIT, r.ATIV_EMIT, r.REGIME_DEST,
			r.CONSUM_FINAL, r.CONTRIB, r.SUFR_DEST, r.ATIV_DEST, r.INVERTER_DESTINATARIO_EMITENTE, r.APLIC_LOCAL, r.APLIC_PROD, r.SUBAPLIC_PROD, r.APLIC_TRANS,
			r.APLIC_ATIVIDADE, r.TRAT_TRIBUT, r.ALIQ_ICMS, r.INCID_ICMS, r.DIFER, r.USAR_REGRA_MESAL, r.ALIQ_SUBST, r.MARG_SUBST, r.CALCULAR_ALIQUOTA_DIFAL,
			r.ALIQUOTA_DIFAL, ${cat.PRIORIDADE} AS prioridade, ${NOME_EMPRESA('e')} AS nome_empresa
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${regrasFrom} r LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.FILIAL
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.CODIGO));
	const em = (sql) => (ids.length ? b.consultar(sql, { ids }) : []);
	const qtds = await em(`SELECT REGRA AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_icms WHERE REGRA IN (:ids) GROUP BY REGRA, TIPO`);
	const ufs = await em(`SELECT REGRA AS regra, UF_DEST AS uf FROM ${PUB()}.itens_regra_icms_uf WHERE REGRA IN (:ids) ORDER BY COD_ITEM, UF_DEST`);
	const ativ = await em(`SELECT REGRA AS regra, COUNT(*) AS qtd FROM ${PUB()}.regras_ativ WHERE REGRA IN (:ids) GROUP BY REGRA`);
	const data = linhas.map((l) => {
		const id = Number(l.CODIGO);
		const q2 = (tipos) => porRegra(qtds, id).filter((x) => tipos.includes(x.tipo)).reduce((s, x) => s + Number(x.qtd), 0);
		const proprias = porRegra(ufs, id).map((u) => u.uf);
		const tx = textos(l, {
			ufs: proprias.length ? proprias : ['*'], empresa: l.nome_empresa,
			qtd: { prod: q2(['P', 'N', 'C']), trans: q2(['T']), local: q2(['L']), ativ: porRegra(ativ, id).reduce((s, x) => s + Number(x.qtd), 0) },
		});
		return {
			codigo: id, descricao: l.DESCRICAO, prioridade: Number(l.prioridade), empresa: Number(l.FILIAL) || 0, sem_uf: !proprias.length,
			operacao: tx.operacao, icms: tx.icms, produtos: tx.produtos, transacoes: tx.transacoes, atividades: tx.atividades, destino: tx.destino,
			texto_empresa: tx.empresa, texto_emitente: tx.emitente, texto_destinatario: tx.destinatario, texto_st: [tx.icms.st, tx.icms.difal].filter(Boolean).join(' · '),
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista (C classificação, G grupo, P produto, N CEST pelo número, L cidade pelo código
 * IBGE, T transação com a empresa, A CNAE). `cod`/`filial` são o que fica gravado.
 */
const NUMERO_CEST = "CAST(REPLACE(c.CEST, '.', '') AS UNSIGNED)";
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	N: {
		de: `(SELECT ${NUMERO_CEST} AS CODIGO, MIN(TRIM(c.CEST)) AS CEST, MIN(TRIM(c.DESCRICAO)) AS DESCRICAO FROM ${PUB()}.cad_cest c
			WHERE ${NUMERO_CEST} > 0 GROUP BY ${NUMERO_CEST}) x`,
		cod: 'x.CODIGO', nome: 'x.CEST', detalhe: 'x.DESCRICAO', texto: ['x.CEST', 'x.DESCRICAO'],
	},
	L: {
		de: `${PUB()}.municipios x LEFT JOIN ${PUB()}.estados uf ON uf.CODIGO = x.UF`, cod: 'x.CODIGO_IBGE', nome: 'TRIM(x.NOME)', detalhe: 'uf.SIGLA',
		texto: ['x.NOME', 'uf.SIGLA'], onde: 'x.CODIGO_IBGE > 0',
	},
	T: {
		de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', filial: 'x.FILIAL', nome: 'TRIM(x.NOME)',
		detalhe: `CONCAT('Empresa ', x.FILIAL, ' - ', ${NOME_EMPRESA('e')})`, texto: ['x.NOME', 'x.NATUREZA'],
	},
	A: { de: `${PUB()}.cad_ativ x`, cod: 'x.CODIGO', nome: "CONCAT(TRIM(x.CNAE), ' - ', TRIM(x.NOME))", detalhe: 'NULL', texto: ['x.CNAE', 'x.NOME'] },
});
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.filial || '0'} AS filial, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map "codigo/filial" → { nome, detalhe }. */
async function nomes(lista, itens, tr = null) {
	const f = FONTES()[lista];
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, tr);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.filial) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras; número também no código), paginada. ?filial= nas transações, só das empresas liberadas. */
async function buscar(lista, q = {}, filiais = null) {
	const f = FONTES()[lista];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = [f.onde || '1 = 1'];
	const repl = {};
	if (lista === 'T' && regras.inteiro(q.filial)) { where.push('x.FILIAL = :filial'); repl.filial = regras.inteiro(q.filial); }
	if (lista === 'T' && rf.restrito(filiais)) where.push(rf.condicaoCadastro(filiais, 'x.FILIAL'));
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), filial: Number(l.filial) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Empresas ativas (só as liberadas ao usuário) para a tela e o filtro avançado: [{ valor, texto }]. */
async function opcoesEmpresas(filiais = null) {
	const so = rf.condicaoCadastro(filiais, 'x.FILIAL');
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.SITUACAO = 'A'${so && ` AND ${so}`} ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/** Regra gravada: colunas + itens + UFs + CNAEs (para conferir conflito). null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	if (travar) await b.consultar(`SELECT CODIGO FROM ${PUB()}.regras_icms WHERE CODIGO = :codigo FOR UPDATE`, { codigo: Number(codigo) || 0 }, tr);
	const [c] = await b.consultar(`SELECT * FROM ${await fonte(tr)} r WHERE r.CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, tr);
	if (!c) return null;
	const p = { codigo: c.CODIGO };
	const itens = await b.consultar(`SELECT TIPO AS tipo, COD_ITEM AS codigo, FILIAL AS filial, PAUTA_SUBST AS pauta FROM ${PUB()}.itens_regra_icms WHERE REGRA = :codigo ORDER BY TIPO, CODIGO`, p, tr);
	const ufs = await b.consultar(`SELECT UF_DEST AS uf FROM ${PUB()}.itens_regra_icms_uf WHERE REGRA = :codigo ORDER BY COD_ITEM, UF_DEST`, p, tr);
	const atividades = await b.consultar(`SELECT CNAE AS codigo, CTM AS ctm FROM ${PUB()}.regras_ativ WHERE REGRA = :codigo ORDER BY CODIGO`, p, tr);
	const lista = [...new Set(ufs.map((u) => String(u.uf).trim().toUpperCase()))];
	return {
		// Colunas nulas dos bancos antigos valem o padrão (INVERTER nulo = "N", como o cálculo)
		colunas: { ...c, INVERTER_DESTINATARIO_EMITENTE: c.INVERTER_DESTINATARIO_EMITENTE === 'S' ? 'S' : 'N', TRAT_TRIBUT: String(c.TRAT_TRIBUT || '').trim() },
		// Item de produto pode estar como "P", "N" (CEST) ou, em banco antigo, "C"; para a tela e o conflito, todos são da lista
		itens: itens.map((x) => ({ tipo: ['P', 'N', 'C'].includes(x.tipo) ? 'P' : x.tipo, codigo: Number(x.codigo), filial: x.tipo === 'T' ? Number(x.filial) || 0 : 0, pauta: Number(x.pauta) || 0 })),
		// Regra sem UF gravada não entra no cálculo (nem no desktop); para a tela e o conflito vale como "todas"
		ufs: !lista.length || lista.includes('*') ? ['*'] : lista,
		atividades: atividades.filter((x) => Number(x.codigo)).map((x) => ({ codigo: Number(x.codigo), ctm: Number(x.ctm) || 0 })),
		semUf: !lista.length,
	};
}

/** Crédito presumido gravado na regra, no formato da tela (vazio e zero = a regra não tem). */
const creditoDaRegra = (c) => ({ codigo: String(c.CODIGO_CREDITO_PRESUMIDO || '').trim(), percentual: b.r2(c.PERCENTUAL_CREDITO_PRESUMIDO) });

const dataIso = (v) => (v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 19).replace('T', ' ')) : String(v || ''));
const dataValida = (v) => (!v || dataIso(v).startsWith('0000') ? '' : dataIso(v));

/** Transações da regra (bruta) que o usuário não vê: [{ tipo: 'T', codigo, filial }]. */
const transacoesOcultas = (g, filiais) => (g && g.colunas.APLIC_TRANS === 'E' ? g.itens.filter((x) => x.tipo === 'T' && !rf.liberada(x.filial, filiais)) : []);

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. */
async function ler(codigo, tr = null, { filiais = null } = {}) {
	const g = await bruta(codigo, tr);
	if (!visivel(g, filiais)) return null;
	const c = g.colunas;
	const comNomes = async (lista, proprios, extra = () => ({})) => {
		const mapa = await nomes(lista, proprios, tr);
		return proprios.map((x) => {
			const n = mapa.get(`${x.codigo}/${x.filial || 0}`);
			return { codigo: x.codigo, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '', ...extra(x) };
		});
	};
	const lista = t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P';
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal }, tr);
		condicional.nomes = n;
	}
	const [emp] = Number(c.FILIAL) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.FILIAL }, tr) : [];
	const ocultas = transacoesOcultas(g, filiais);
	const doTipo = (tipo) => g.itens.filter((x) => x.tipo === tipo && !ocultas.includes(x));
	const itensProd = c.APLIC_PROD === 'E' ? await comNomes(lista, doTipo('P'), (x) => (lista === 'P' ? { pauta: x.pauta } : {})) : [];
	const itensLocal = c.APLIC_LOCAL === 'E' ? await comNomes('L', doTipo('L')) : [];
	const itensTrans = c.APLIC_TRANS === 'E' ? await comNomes('T', doTipo('T'), (x) => ({ filial: x.filial })) : [];
	const itensAtiv = c.APLIC_ATIVIDADE === 'E' ? await comNomes('A', g.atividades, (x) => ({ ctm: x.ctm })) : [];
	const tx = textos(c, { ufs: g.ufs, empresa: emp && emp.nome, qtd: { prod: itensProd.length, trans: itensTrans.length + ocultas.length, local: itensLocal.length, ativ: itensAtiv.length } });
	const sn = (v, padrao = 'N') => (v === 'S' || v === 'N' ? v : padrao);
	const n2 = (v) => b.r2(v);
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO, prioridade: regras.prioridade(c), data_regra: dataValida(c.DATA_REGRA),
		empresa: Number(c.FILIAL) || 0, tipo_transacao: c.TIPO_TRANS, inverter: c.INVERTER_DESTINATARIO_EMITENTE,
		emitente: { uf: c.UF_EMIT, regime: c.REGIME_EMIT, suframa: c.SUFR_EMIT, atividade: c.ATIV_EMIT },
		destinatario: {
			ufs: g.ufs.includes('*') ? [] : g.ufs, consumidor_final: c.CONSUM_FINAL === 'T' ? '*' : c.CONSUM_FINAL, contribuinte: c.CONTRIB,
			regime: c.REGIME_DEST, suframa: c.SUFR_DEST, atividade: c.ATIV_DEST,
		},
		origens: regras.origensDe(c.ORIGEM_CST),
		localidades: { tipo: c.APLIC_LOCAL, itens: itensLocal },
		transacoes: { tipo: c.APLIC_TRANS, itens: itensTrans, ocultas: ocultas.length },
		produtos: { tipo: c.APLIC_PROD, lista, itens: itensProd, condicional },
		atividades: { tipo: c.APLIC_ATIVIDADE, itens: itensAtiv },
		icms: {
			tratamento: c.TRAT_TRIBUT, aliquota: n2(c.ALIQ_ICMS), incidencia: n2(c.INCID_ICMS), recolhido: n2(c.REC_ICMS), diferimento: n2(c.DIFER),
			justificativa: c.JUST_ICMS || '', mensal: Number(c.USAR_REGRA_MESAL) === 1 ? 'S' : 'N', creditar: sn(c.CREDITAR_ICMS, 'S'),
			subtrai_desconto: sn(c.SUBTRAI_DESCONTO_BASE_ICMS, 'S'), frete_base: sn(c.SOMA_FRETE_BASE_ICMS, 'S'), desoneracao: sn(c.USAR_DESONERACAO),
			monofasico: Math.round((Number(c.ALIQUOTA_ICMS_MONOFASICO) || 0) * 10000) / 10000, indice_ecf: String(c.IND_ALIQ_ECF || '').trim(),
			pis_base: sn(c.SOMA_PIS_BASE_ICMS), cofins_base: sn(c.SOMA_COFINS_BASE_ICMS), ii_base: sn(c.SOMA_II_BASE_ICMS),
			calculo_importacao: sn(c.CALCULO_IMPORTACAO_BASE_ICMS), total_nf_base: sn(c.CALCULO_IMPORTACAO_TOTAL_NF),
		},
		st: {
			aliquota: n2(c.ALIQ_SUBST), incidencia: n2(c.INCID_SUBST), mva: n2(c.MARG_SUBST), aplicacao_mva: c.APLIC_MVA === 'B' ? 'B' : 'A',
			justificativa: c.JUST_SUBST || '', creditar: sn(c.CREDITAR_ICMSST, 'S'), soma_ipi: sn(c.SOMAR_TOTAL_IPI_BASE_ICMSST),
			base: t.BASES_ST[c.BASE_CALCULO_ALIQUOTA_ICMSST] ? c.BASE_CALCULO_ALIQUOTA_ICMSST : 'UNICA', soma_fcp: sn(c.SOMAR_FCP_BASE_CALCULO_ICMSST),
			calculo: c.CTM === 'C' ? 'C' : 'M',
		},
		presumido: { aliquota: n2(c.ALIQ_SUBTR), incidencia: n2(c.INCID_SUBTR), soma_ipi: sn(c.SOMAR_IPI_BASE_ICMS_PRESUMIDO) },
		credito_presumido: creditoDaRegra(c),
		difal: {
			calcular: sn(c.CALCULAR_ALIQUOTA_DIFAL), aliquota: n2(c.ALIQUOTA_DIFAL),
			incidencia: c.INCIDENCIA_DIFAL === null || c.INCIDENCIA_DIFAL === undefined ? 100 : n2(c.INCIDENCIA_DIFAL), base: c.BASE_CALCULO_ALIQUOTA_DIFAL === 'DUPLA' ? 'DUPLA' : 'UNICA',
		},
		dados_adicionais: c.DADOS_ADICIONAIS || '',
		sem_uf: g.semUf,
		textos: {
			operacao: tx.operacao, icms: tx.icms, produtos: tx.produtos.texto, transacoes: tx.transacoes.texto, atividades: tx.atividades.texto,
			destino: tx.destino.texto, empresa: tx.empresa, emitente: tx.emitente, destinatario: tx.destinatario,
		},
	};
}

/* Onde a regra fica gravada (REGRA_ICMS no item da venda, do espelho, da compra, do orçamento e da venda do PDV). */
const USOS = () => [
	{ nome: 'produto(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_produtos` },
	{ nome: 'produto(s) em espelhos de nota', tabela: `${PRI()}.mvto_produtos_espelho` },
	{ nome: 'produto(s) em compras', tabela: `${PRI()}.pro_comp` },
	{ nome: 'produto(s) em orçamentos', tabela: `${PRI()}.pro_orca` },
	{ nome: 'item(ns) de venda do PDV', tabela: `${PRI()}.venda_item` },
];

/** Usos de cada regra: Map código → ['12 produto(s) em vendas', ...]. Tabela que o cliente não tem é ignorada. */
async function usos(codigos, tr = null) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_ICMS AS codigo, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_ICMS IN (:codigos) GROUP BY REGRA_ICMS`, { codigos }, tr);
			for (const l of linhas) {
				const lista = porCodigo.get(Number(l.codigo)) || [];
				lista.push(`${Number(l.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(Number(l.codigo), lista);
			}
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return porCodigo;
}

/**
 * Código da regra nova: acima da maior regra e do maior código gravado nos documentos. O MySQL (5.x) volta o
 * AUTO_INCREMENT para o maior código + 1 ao reiniciar: regra excluída tinha o código reaproveitado e a nova "herdava"
 * as notas da antiga. O FOR UPDATE no MAX enfileira duas inclusões ao mesmo tempo.
 */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) AS maior FROM ${PUB()}.regras_icms FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const uso of USOS()) {
		try {
			const [u] = await b.consultar(`SELECT COALESCE(MAX(REGRA_ICMS), 0) AS maior FROM ${uso.tabela}`, {}, tr);
			maior = Math.max(maior, Number(u.maior) || 0);
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return maior + 1;
}

module.exports = { LIMITE_LISTA, estrutura, fonte, condicoes, visivel, listar, nomes, buscar, opcoesEmpresas, bruta, transacoesOcultas, creditoDaRegra, ler, textos, usos, proximoCodigo };
