const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de PIS/COFINS do CT-e: listagem com o resumo de cada parte, a regra completa (com as UFs),
 * quantos conhecimentos usam a regra e o código da regra nova. A estrutura é a mesma nos 108 bancos que têm a tabela.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* Busca como a do desktop (descrição e código), mais a UF de fim ("SC" acha as regras que valem para SC). */
/** A regra (bruta) aparece para o usuário? (`filiais`: empresas liberadas, null = todas; ver ../regras_filiais.js) */
const visivel = (g, filiais) => !!g && rf.liberada(g.colunas.EMPRESA_EMITENTE_ID, filiais);

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porEmpresa = rf.condicaoRegras(filiais, 'r.EMPRESA_EMITENTE_ID');
	if (porEmpresa) where.push(porEmpresa);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.ID = :n${i}`); }
		if (/^[a-z]{2}$/i.test(p)) {
			repl[`u${i}`] = p.toUpperCase();
			ou.push(`EXISTS (SELECT 1 FROM ${PRI()}.regra_pis_cofins_cte_uf_destino u WHERE u.REGRA_PIS_COFINS_CTE_ID = r.ID AND u.UF = :u${i})`);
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

/** UFs resumidas: "Todas", "Todas menos X" ou as UFs. */
function resumoUfs(ufs) {
	if (!ufs.length) return 'Nenhuma';
	if (ufs.length === t.UFS.length) return 'Todas';
	const faltam = t.UFS.filter((u) => !ufs.includes(u));
	if (faltam.length <= 3) return `Todas menos ${faltam.join(', ')}`;
	return ufs.join(', ');
}

/** Minúsculas, menos as siglas (SUFRAMA). */
const minusculas = (s) => s.split(' ').map((p) => (/^[A-Z]{2,}$/.test(p) ? p : p.toLowerCase())).join(' ');

/** Textos da regra usados na grid, na prévia, na exportação e no log. */
function textos(c, { ufs = [], empresa = '', usos = 0 } = {}) {
	const condicao = (parte) => t.CONDICOES.filter((x) => x.parte === parte && c[x.coluna] && c[x.coluna] !== t.INDIFERENTE)
		.map((x) => (x.dominio === t.SIM_NAO ? `${minusculas(x.rotulo.replace(/ do destinatário$/, ''))}: ${x.dominio[c[x.coluna]].toLowerCase()}` : x.dominio[c[x.coluna]].toLowerCase()));
	const emitente = condicao('emitente');
	const destinatario = condicao('destinatario');
	return {
		aliquotas: { pis: Number(c.ALIQUOTA_PIS) || 0, cofins: Number(c.ALIQUOTA_COFINS) || 0, texto: `PIS ${num(c.ALIQUOTA_PIS)}% · COFINS ${num(c.ALIQUOTA_COFINS)}%` },
		emitente: emitente.join(', ') || 'Indiferente',
		destinatario: destinatario.join(', ') || 'Indiferente',
		condicoes: [emitente.length && `emitente: ${emitente.join(', ')}`, destinatario.length && `destinatário: ${destinatario.join(', ')}`].filter(Boolean).join(' · ') || 'Indiferentes',
		ufs: resumoUfs(ufs), semUf: !ufs.length,
		empresa: Number(c.EMPRESA_EMITENTE_ID) ? `${c.EMPRESA_EMITENTE_ID} - ${empresa || '(não encontrada)'}` : 'Todas',
		uso: { qtd: usos, texto: usos ? `${usos.toLocaleString('pt-BR')} conhecimento${usos === 1 ? '' : 's'}` : 'Sem uso' },
	};
}

/** UFs de fim das regras: Map id → [UF]. */
async function ufsDas(ids, tr = null) {
	const mapa = new Map(ids.map((id) => [id, []]));
	if (!ids.length) return mapa;
	const linhas = await b.consultar(`SELECT REGRA_PIS_COFINS_CTE_ID AS regra, UF AS uf FROM ${PRI()}.regra_pis_cofins_cte_uf_destino WHERE REGRA_PIS_COFINS_CTE_ID IN (:ids)`, { ids }, tr);
	for (const l of linhas) {
		const lista = mapa.get(Number(l.regra));
		const uf = String(l.uf || '').trim().toUpperCase();
		if (lista && uf && !lista.includes(uf)) lista.push(uf);
	}
	for (const [id, lista] of mapa) mapa.set(id, t.UFS.filter((u) => lista.includes(u)).concat(lista.filter((u) => !t.UFS.includes(u))));
	return mapa;
}

/* Onde a regra fica gravada: no conhecimento e no espelho dele (REGRA_PIS_COFINS_ID). */
const USOS = () => [
	{ nome: 'conhecimento(s) de transporte', tabela: `${PRI()}.cad_cte`, principal: true },
	{ nome: 'espelho(s) de conhecimento', tabela: `${PRI()}.cad_cte_espelho` },
];

/** Usos de cada regra: Map id → { conhecimentos, textos }. Tabela que o banco não tem é ignorada. */
async function usos(ids, tr = null) {
	const mapa = new Map();
	if (!ids.length) return mapa;
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_PIS_COFINS_ID AS regra, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_PIS_COFINS_ID IN (:ids) GROUP BY REGRA_PIS_COFINS_ID`, { ids }, tr);
			for (const l of linhas) {
				const atual = mapa.get(Number(l.regra)) || { conhecimentos: 0, textos: [] };
				if (uso.principal) atual.conhecimentos += Number(l.qtd);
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
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PRI()}.regra_pis_cofins_cte r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${NOME_EMPRESA('e')} AS nome_empresa ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PRI()}.regra_pis_cofins_cte r LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.EMPRESA_EMITENTE_ID
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.ID));
	const ufs = await ufsDas(ids);
	const usosDe = await usos(ids);
	const data = linhas.map((l) => {
		const id = Number(l.ID);
		const tx = textos(l, { ufs: ufs.get(id), empresa: l.nome_empresa, usos: (usosDe.get(id) || {}).conhecimentos || 0 });
		return {
			codigo: id, descricao: l.DESCRICAO, empresa: Number(l.EMPRESA_EMITENTE_ID) || 0, aliquotas: tx.aliquotas, condicoes: tx.condicoes,
			ufs_destino: ufs.get(id), texto_ufs: tx.ufs, sem_uf: tx.semUf, texto_empresa: tx.empresa, uso: tx.uso,
			texto_emitente: tx.emitente, texto_destinatario: tx.destinatario,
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
	const [c] = await b.consultar(`SELECT * FROM ${PRI()}.regra_pis_cofins_cte WHERE ID = :id${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!c) return null;
	return { colunas: c, ufsDestino: (await ufsDas([Number(c.ID)], tr)).get(Number(c.ID)) };
}

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o uso nos conhecimentos. */
async function ler(id, tr = null, { filiais = null } = {}) {
	const g = await bruta(id, tr);
	if (!visivel(g, filiais)) return null;
	const c = g.colunas;
	const [emp] = Number(c.EMPRESA_EMITENTE_ID) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.EMPRESA_EMITENTE_ID }, tr) : [];
	const uso = (await usos([Number(c.ID)], tr)).get(Number(c.ID)) || { conhecimentos: 0, textos: [] };
	const partes = { emitente: {}, destinatario: {} };
	t.CONDICOES.forEach((x) => { partes[x.parte][x.campo] = c[x.coluna] || t.INDIFERENTE; });
	return {
		codigo: Number(c.ID), descricao: c.DESCRICAO || '', empresa: Number(c.EMPRESA_EMITENTE_ID) || 0,
		aliquota_pis: Number(c.ALIQUOTA_PIS) || 0, aliquota_cofins: Number(c.ALIQUOTA_COFINS) || 0,
		emitente: partes.emitente, destinatario: partes.destinatario, ufs_destino: g.ufsDestino,
		usos: uso.textos, textos: textos(c, { ufs: g.ufsDestino, empresa: emp && emp.nome, usos: uso.conhecimentos }),
	};
}

/** Regras com a mesma empresa (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, id) {
	return b.consultar(`SELECT ID AS codigo, DESCRICAO AS descricao FROM ${PRI()}.regra_pis_cofins_cte WHERE EMPRESA_EMITENTE_ID = :empresa AND ID <> :id ORDER BY ID`,
		{ empresa: colunas.EMPRESA_EMITENTE_ID, id: Number(id) || 0 }, tr);
}

/**
 * Código da regra nova: acima da maior regra e de qualquer código gravado nos conhecimentos (o MySQL 5.x reaproveita o
 * código de regra excluída, e o desktop excluía regra em uso: a nova "herdaria" os conhecimentos da antiga).
 */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(ID), 0) AS maior FROM ${PRI()}.regra_pis_cofins_cte FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const uso of USOS()) {
		try {
			const [u] = await b.consultar(`SELECT COALESCE(MAX(REGRA_PIS_COFINS_ID), 0) AS maior FROM ${uso.tabela}`, {}, tr);
			maior = Math.max(maior, Number(u.maior) || 0);
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return maior + 1;
}

module.exports = { LIMITE_LISTA, condicoes, visivel, listar, textos, resumoUfs, opcoesEmpresas, bruta, ler, usos, candidatas, proximoCodigo };
