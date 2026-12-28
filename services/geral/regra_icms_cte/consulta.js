const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de ICMS do CT-e: estrutura do banco, listagem com o resumo de cada parte, a regra completa (com
 * as UFs), quantos conhecimentos usam a regra e o código da regra nova. A tabela existe em 109 de 121 bancos; um banco
 * antigo não tem CST, benefício fiscal e destinatário contribuinte (valem os padrões e a tela não os grava).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Colunas que entraram depois (o banco antigo não tem) e o valor que valem quando faltam
const PADROES = { CST: "'SIMPLES NACIONAL'", CODIGO_BENEFICIO_FISCAL: 'NULL', DESTINATARIO_CONTRIBUINTE: "'INDIFERENTE'" };

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS coluna FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'regra_icms_cte'`, { banco: semCrase(PRI()) }, tr);
	if (!linhas.length) throw regras.erro(422, 'Este banco ainda não tem a tabela das regras de ICMS do CT-e. Atualize o MaestriaTech desktop e abra a tela de novo.');
	return { colunas: new Set(linhas.map((l) => l.coluna)) };
}
/** Estrutura do banco (lida uma vez por empresa): { colunas }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}
/** Colunas que este banco ainda não tem (chaves da tela). */
async function indisponiveis(tr = null) {
	const e = await estrutura(tr);
	const chaves = { CST: 'cst', CODIGO_BENEFICIO_FISCAL: 'codigo_beneficio_fiscal', DESTINATARIO_CONTRIBUINTE: 'destinatario_contribuinte' };
	return Object.keys(PADROES).filter((c) => !e.colunas.has(c)).map((c) => chaves[c]);
}

/** FROM das regras: a tabela, ou (banco antigo) ela com as colunas que faltam nos valores padrão. */
async function fonte(tr = null) {
	const e = await estrutura(tr);
	const faltam = Object.entries(PADROES).filter(([c]) => !e.colunas.has(c)).map(([c, v]) => `${v} AS ${c}`);
	return faltam.length ? `(SELECT x.*, ${faltam.join(', ')} FROM ${PRI()}.regra_icms_cte x)` : `${PRI()}.regra_icms_cte`;
}

/* Busca como a do desktop (descrição e código), mais a UF ("PR" acha a regra com PR no início ou no fim). */
/** A regra (bruta) aparece para o usuário? (`filiais`: empresas liberadas, null = todas; ver ../regras_filiais.js) */
const visivel = (g, filiais) => !!g && rf.liberada(g.colunas.EMPRESA_ID, filiais);

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porEmpresa = rf.condicaoRegras(filiais, 'r.EMPRESA_ID');
	if (porEmpresa) where.push(porEmpresa);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.ID = :n${i}`); }
		if (/^[a-z]{2}$/i.test(p)) {
			repl[`u${i}`] = p.toUpperCase();
			ou.push(`EXISTS (SELECT 1 FROM ${PRI()}.regra_icms_cte_uf_origem u WHERE u.REGRA_ICMS_CTE_ID = r.ID AND u.UF = :u${i})`,
				`EXISTS (SELECT 1 FROM ${PRI()}.regra_icms_cte_uf_destino u WHERE u.REGRA_ICMS_CTE_ID = r.ID AND u.UF = :u${i})`);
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
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'r.ID DESC'; // como o desktop: as mais novas primeiro
}

/** UFs de uma lista resumidas: "todas", "todas menos X" ou as UFs. */
function resumoUfs(ufs) {
	if (!ufs.length) return 'Nenhuma';
	if (ufs.length === t.UFS.length) return 'Todas';
	const faltam = t.UFS.filter((u) => !ufs.includes(u));
	if (faltam.length <= 3) return `Todas menos ${faltam.join(', ')}`;
	return ufs.join(', ');
}

/** Textos da regra usados na grid, na prévia, na exportação e no log. */
function textos(c, { origem = [], destino = [], empresa = '', usos = 0 } = {}) {
	const incid = Number(c.INCIDENCIA_ICMS);
	return {
		icms: {
			cst: c.CST, rotulo: t.rotuloCst(c.CST),
			texto: `${num(c.ALIQUOTA_ICMS)}%${incid && incid !== 100 ? ` sobre ${num(incid)}% da base` : ''}`,
		},
		prestacao: { origem: resumoUfs(origem), destino: resumoUfs(destino), semUf: !origem.length || !destino.length },
		contribuinte: t.CONTRIBUINTE[c.DESTINATARIO_CONTRIBUINTE || 'INDIFERENTE'] || 'Indiferente',
		empresa: Number(c.EMPRESA_ID) ? `${c.EMPRESA_ID} - ${empresa || '(não encontrada)'}` : 'Todas',
		uso: { qtd: usos, texto: usos ? `${usos.toLocaleString('pt-BR')} conhecimento${usos === 1 ? '' : 's'}` : 'Sem uso' },
	};
}

/** UFs das regras: Map id → { origem: [], destino: [] }. */
async function ufsDas(ids, tr = null) {
	const mapa = new Map(ids.map((id) => [id, { origem: [], destino: [] }]));
	if (!ids.length) return mapa;
	for (const [lado, tabela] of [['origem', 'regra_icms_cte_uf_origem'], ['destino', 'regra_icms_cte_uf_destino']]) {
		const linhas = await b.consultar(`SELECT REGRA_ICMS_CTE_ID AS regra, UF AS uf FROM ${PRI()}.${tabela} WHERE REGRA_ICMS_CTE_ID IN (:ids) ORDER BY UF`, { ids }, tr);
		for (const l of linhas) {
			const alvo = mapa.get(Number(l.regra));
			const uf = String(l.uf || '').trim().toUpperCase();
			if (alvo && uf && !alvo[lado].includes(uf)) alvo[lado].push(uf);
		}
	}
	// Na ordem da tabela de UFs (EX entre ES e GO, como no desktop)
	for (const v of mapa.values()) for (const lado of ['origem', 'destino']) v[lado] = t.UFS.filter((u) => v[lado].includes(u)).concat(v[lado].filter((u) => !t.UFS.includes(u)));
	return mapa;
}

/* Onde a regra fica gravada: no conhecimento e no espelho dele (REGRA_ICMS_CTE_ID). */
const USOS = () => [
	{ nome: 'conhecimento(s) de transporte', tabela: `${PRI()}.cad_cte` },
	{ nome: 'espelho(s) de conhecimento', tabela: `${PRI()}.cad_cte_espelho` },
];

/** Usos de cada regra: Map id → { total, textos: ['12 conhecimento(s)...'] }. Tabela que o banco não tem é ignorada. */
async function usos(ids, tr = null) {
	const mapa = new Map();
	if (!ids.length) return mapa;
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_ICMS_CTE_ID AS regra, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_ICMS_CTE_ID IN (:ids) GROUP BY REGRA_ICMS_CTE_ID`, { ids }, tr);
			for (const l of linhas) {
				const atual = mapa.get(Number(l.regra)) || { total: 0, conhecimentos: 0, textos: [] };
				if (uso.tabela.endsWith('cad_cte')) atual.conhecimentos += Number(l.qtd);
				atual.total += Number(l.qtd);
				atual.textos.push(`${Number(l.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				mapa.set(Number(l.regra), atual);
			}
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return mapa;
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q, filiais);
	const catalogo = cat.colunas();
	const de = await fonte();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${de} r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.ID, r.DESCRICAO, r.EMPRESA_ID, r.CST, r.ALIQUOTA_ICMS, r.INCIDENCIA_ICMS, r.CODIGO_BENEFICIO_FISCAL, r.DESTINATARIO_CONTRIBUINTE,
			${NOME_EMPRESA('e')} AS nome_empresa ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${de} r LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.EMPRESA_ID
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.ID));
	const ufs = await ufsDas(ids);
	const usosDe = await usos(ids);
	const data = linhas.map((l) => {
		const id = Number(l.ID);
		const u = ufs.get(id);
		const tx = textos(l, { origem: u.origem, destino: u.destino, empresa: l.nome_empresa, usos: (usosDe.get(id) || {}).conhecimentos || 0 });
		return {
			codigo: id, descricao: l.DESCRICAO, empresa: Number(l.EMPRESA_ID) || 0, icms: tx.icms, prestacao: tx.prestacao, ufs_origem: u.origem, ufs_destino: u.destino,
			texto_contribuinte: tx.contribuinte, texto_empresa: tx.empresa, uso: tx.uso,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/** Empresas ativas (só as liberadas ao usuário) para a tela e o filtro avançado: [{ valor, texto }]. */
async function opcoesEmpresas(filiais = null) {
	const so = rf.condicaoCadastro(filiais, 'x.FILIAL');
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.SITUACAO = 'A'${so && ` AND ${so}`} ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/** Regra gravada: colunas + UFs. null se não existe. `travar` = FOR UPDATE (alteração). */
async function bruta(id, tr = null, { travar = false } = {}) {
	if (travar) await b.consultar(`SELECT ID FROM ${PRI()}.regra_icms_cte WHERE ID = :id FOR UPDATE`, { id: Number(id) || 0 }, tr);
	const [c] = await b.consultar(`SELECT * FROM ${await fonte(tr)} r WHERE r.ID = :id`, { id: Number(id) || 0 }, tr);
	if (!c) return null;
	const u = (await ufsDas([Number(c.ID)], tr)).get(Number(c.ID));
	return { colunas: { ...c, DESTINATARIO_CONTRIBUINTE: c.DESTINATARIO_CONTRIBUINTE || 'INDIFERENTE', CST: c.CST || 'SIMPLES NACIONAL' }, ufsOrigem: u.origem, ufsDestino: u.destino };
}

const dataHora = (v) => {
	if (!(v instanceof Date) || Number.isNaN(v.getTime())) { const s = String(v || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) && s >= '1900' ? s.slice(0, 19) : ''; }
	const d = (n) => String(n).padStart(2, '0');
	return v.getFullYear() < 1900 ? '' : `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())} ${d(v.getHours())}:${d(v.getMinutes())}:${d(v.getSeconds())}`;
};

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o uso nos conhecimentos. */
async function ler(id, tr = null, { filiais = null } = {}) {
	const g = await bruta(id, tr);
	if (!visivel(g, filiais)) return null;
	const c = g.colunas;
	const [emp] = Number(c.EMPRESA_ID) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.EMPRESA_ID }, tr) : [];
	const uso = (await usos([Number(c.ID)], tr)).get(Number(c.ID)) || { total: 0, conhecimentos: 0, textos: [] };
	const tx = textos(c, { origem: g.ufsOrigem, destino: g.ufsDestino, empresa: emp && emp.nome, usos: uso.conhecimentos });
	return {
		codigo: Number(c.ID), descricao: c.DESCRICAO || '', empresa: Number(c.EMPRESA_ID) || 0, cst: c.CST,
		aliquota: Number(c.ALIQUOTA_ICMS) || 0, incidencia: Number(c.INCIDENCIA_ICMS) || 0, codigo_beneficio_fiscal: c.CODIGO_BENEFICIO_FISCAL || '',
		destinatario_contribuinte: c.DESTINATARIO_CONTRIBUINTE, ufs_origem: g.ufsOrigem, ufs_destino: g.ufsDestino,
		data_cadastro: dataHora(c.DATA_CADASTRO), data_recadastro: dataHora(c.DATA_RECADASTRO),
		usos: uso.textos, textos: tx,
	};
}

/** Regras com a mesma empresa (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, id) {
	return b.consultar(`SELECT ID AS codigo, DESCRICAO AS descricao FROM ${PRI()}.regra_icms_cte WHERE EMPRESA_ID = :empresa AND ID <> :id ORDER BY ID`,
		{ empresa: colunas.EMPRESA_ID, id: Number(id) || 0 }, tr);
}

/**
 * Código da regra nova: acima da maior regra e de qualquer código gravado nos conhecimentos. O MySQL (5.x) reaproveita
 * o código de regra excluída, e o desktop excluía regra em uso: a nova "herdaria" os conhecimentos da antiga.
 */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(ID), 0) AS maior FROM ${PRI()}.regra_icms_cte FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const uso of USOS()) {
		try {
			const [u] = await b.consultar(`SELECT COALESCE(MAX(REGRA_ICMS_CTE_ID), 0) AS maior FROM ${uso.tabela}`, {}, tr);
			maior = Math.max(maior, Number(u.maior) || 0);
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return maior + 1;
}

module.exports = { LIMITE_LISTA, estrutura, indisponiveis, fonte, condicoes, visivel, listar, textos, resumoUfs, opcoesEmpresas, bruta, ler, usos, candidatas, proximoCodigo };
