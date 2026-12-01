const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const { CLASSIFICACOES } = require('./classificacoes');
const cat = require('./catalogo');

/* Leitura dos serviços: listagem, serviço com o uso, opções da tela e os vínculos que impedem a exclusão. */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => cat.PUB();
const PRI = () => cat.PRI();

const like = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/** Condição dos filtros: texto (descrição, outro código, grupo; número = código), grupo, tipo_servico, ativo, avancado. */
function condicoes(q) {
	const where = ['s.CODIGO <> 0'];
	const repl = {};
	if (['S', 'N'].includes(q.ativo)) { where.push("IF(s.ATIVO = 'N', 'N', 'S') = :ativo"); repl.ativo = q.ativo; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = like(p);
		const ou = [`s.APLICACAO LIKE :t${i}`, `s.OUTRO_COD LIKE :t${i}`, `${cat.GRUPO_NOME()} LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`s.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	for (const [campo, coluna] of [['grupo', 'GRUPO'], ['tipo_servico', 'TIPO_SERV']]) {
		if (q[campo] !== undefined && String(q[campo]).trim() !== '' && /^\d+$/.test(String(q[campo]))) { where.push(`s.${coluna} = :f_${campo}`); repl[`f_${campo}`] = Number(q[campo]); }
	}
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, s.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, s.CODIGO`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 's.APLICACAO, s.CODIGO';
}

const SELECT_BASE = () => `SELECT s.*, ${cat.GRUPO_NOME()} AS grupo_nome, ${cat.TIPO_NOME()} AS tipo_servico_nome, ${cat.MODELO_NOME()} AS modelo_nome, ${cat.MARCA_NOME()} AS marca_nome`;

const dataIso = (v) => (v && String(v) > '1900' ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const basico = (l) => ({
	codigo: Number(l.CODIGO), descricao: String(l.APLICACAO || '').trim(), outro_codigo: String(l.OUTRO_COD || '').trim(),
	grupo: Number(l.GRUPO) || 0, grupo_nome: l.grupo_nome || '', tipo_servico: Number(l.TIPO_SERV) || 0, tipo_servico_nome: l.tipo_servico_nome || '',
	modelo: Number(l.MODELO) || 0, modelo_nome: l.modelo_nome || '', marca: Number(l.MARCA) || 0, marca_nome: l.marca_nome || '',
	valor: Number(l.VALOR) || 0, custo_medio: Number(l.CUSTO_MEDIO) || 0, ultimo_custo: Number(l.ULT_CUSTO) || 0, garantia: Number(l.GARANTIA) || 0,
	ativo: l.ATIVO === 'N' ? 'N' : 'S', classificacao: String(l.CODIGO_ITEM_DOCUMENTO_FISCAL || '0000').trim() || '0000', cadastro: dataIso(l.DATA_CADASTRO),
});

/** Listagem: { total, data, resumo: { inativos } }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.cad_serv s WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`${SELECT_BASE()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.cad_serv s WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const [inat] = await b.consultar(`SELECT COUNT(*) AS n FROM ${PUB()}.cad_serv WHERE ATIVO = 'N' AND CODIGO <> 0`);
	return {
		total, resumo: { inativos: Number(inat.n) },
		data: linhas.map((l) => ({ ...basico(l), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) })),
	};
}

async function bruta(codigo, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`${SELECT_BASE()} FROM ${PUB()}.cad_serv s WHERE s.CODIGO = :codigo AND s.CODIGO <> 0 ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	return l || null;
}

/* ------------------------------------------------------------------ uso */

/*
 * Onde o serviço é usado. As do desktop (Servicos.pas, exclusão) são mvto_servicos, ser_comp e ser_orca; aqui
 * também as tabelas que o desktop esquecia (cotações, solicitações de serviço, estrutura de produtos, padronizados,
 * ordens de serviço, condições de orçamento e o espelho do movimento). Os fornecedores vinculados (for_serv) não
 * impedem: saem junto com o serviço.
 */
const USOS = () => [
	{ chave: 'notas', nome: 'notas fiscais', sql: `SELECT COUNT(DISTINCT CHAVE_MVTO) n FROM ${PRI()}.mvto_servicos WHERE SERVICO = :c` },
	{ chave: 'espelho', nome: 'espelho de notas', sql: `SELECT COUNT(*) n FROM ${PRI()}.mvto_servicos_espelho WHERE SERVICO = :c` },
	{ chave: 'orcamentos', nome: 'orçamentos de venda', sql: `SELECT COUNT(DISTINCT ORCAMENTO) n FROM ${PRI()}.ser_orca WHERE SERVICO = :c` },
	{ chave: 'compras', nome: 'pedidos de compra', sql: `SELECT COUNT(DISTINCT ORDEM) n FROM ${PRI()}.ser_comp WHERE SERVICO = :c` },
	{ chave: 'cotacoes', nome: 'cotações de compra', sql: `SELECT COUNT(*) n FROM ${PRI()}.ser_cota WHERE SERVICO = :c` },
	{ chave: 'solicitacoes', nome: 'solicitações de serviço', sql: `SELECT COUNT(*) n FROM ${PRI()}.solic_servico WHERE SERVICO = :c` },
	{ chave: 'condicoes', nome: 'condições de orçamento', sql: `SELECT COUNT(*) n FROM ${PRI()}.servico_condicoes_orcamento WHERE SERVICO = :c` },
	{ chave: 'produtos', nome: 'estrutura de produtos', sql: `SELECT COUNT(DISTINCT PRODUTO) n FROM ${PUB()}.com_serv WHERE SERVICO = :c` },
	{ chave: 'grades', nome: 'estrutura de grades', sql: `SELECT COUNT(*) n FROM ${PUB()}.com_serv_grade WHERE SERVICO = :c` },
	{ chave: 'padronizados', nome: 'padronizados de serviço', sql: `SELECT COUNT(DISTINCT ip.PADRONIZADO) n FROM ${PUB()}.ite_padr ip JOIN ${PUB()}.cad_padr cp ON cp.CODIGO = ip.PADRONIZADO AND cp.PROD_SERV = 'S' WHERE ip.PROD_SERV = :c` },
	{ chave: 'ordens_servico', nome: 'ordens de serviço', sql: `SELECT COUNT(DISTINCT ORDEM_SERVICO_ID) n FROM ${PUB()}.ordem_servico_item WHERE SERVICO_ID = :c` },
];

const naoExiste = (e) => e && e.original && ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(e.original.code);

/** { chave: quantidade } das tabelas em que o serviço aparece (tabela que o banco não tem conta zero). */
async function usos(codigo, t = null) {
	const lista = USOS();
	const contagens = await Promise.all(lista.map((u) => b.consultar(u.sql, { c: Number(codigo) || 0 }, t).then((r) => Number(r[0].n) || 0).catch((e) => { if (naoExiste(e)) return 0; throw e; })));
	return Object.fromEntries(lista.map((u, i) => [u.chave, contagens[i]]));
}

/** Texto dos usos ("notas fiscais (3), orçamentos de venda (1)"). */
const textoUsos = (u) => USOS().filter((x) => u[x.chave]).map((x) => `${x.nome} (${u[x.chave].toLocaleString('pt-BR')})`).join(', ');

/** Serviço com o uso e os fornecedores vinculados. null se não existe. */
async function ler(codigo, t = null) {
	const l = await bruta(codigo, t);
	if (!l) return null;
	const [uso, [forn]] = await Promise.all([usos(l.CODIGO, t), b.consultar(`SELECT COUNT(*) n FROM ${PRI()}.for_serv WHERE SERVICO = :c`, { c: l.CODIGO }, t).catch(() => [{ n: 0 }])]);
	return { ...basico(l), uso: { ...uso, fornecedores: Number(forn.n) || 0, texto: textoUsos(uso) } };
}

/* ------------------------------------------------------------------ opções */

const cacheOficina = bancoEmpresa.porEmpresa(() => ({ valor: null, quando: 0 }));

/** A empresa é uma oficina (empresas.SISTEMA = 'O'): o serviço exige modelo (e a marca dele). Guardado por 10 minutos. */
async function oficina() {
	const c = cacheOficina();
	if (c.valor !== null && Date.now() - c.quando < 600000) return c.valor;
	const [l] = await b.consultar(`SELECT COUNT(*) n FROM ${PRI()}.empresas WHERE SISTEMA = 'O' AND COALESCE(ATIVO, 'S') <> 'N'`).catch(() => [{ n: 0 }]);
	Object.assign(c, { valor: Number(l.n) > 0, quando: Date.now() });
	return c.valor;
}

/** Listas da tela e do filtro avançado. */
async function opcoes() {
	const ehOficina = await oficina();
	const [grupos, tipos, modelos] = await Promise.all([
		b.consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_sgru WHERE CODIGO <> 0 AND TRIM(NOME) <> '' ORDER BY NOME`),
		b.consultar(`SELECT CODIGO valor, CONCAT(TRIM(COD_LISTA), ' - ', TRIM(DESCRICAO)) texto FROM ${PUB()}.tipos_serv WHERE CODIGO <> 0 ORDER BY COD_LISTA, DESCRICAO`).catch(() => []),
		ehOficina ? b.consultar(`SELECT m.CODIGO valor, CONCAT(TRIM(m.DESCRICAO), IF(ma.CODIGO IS NULL, '', CONCAT(' (', TRIM(ma.DESCRICAO), ')'))) texto, m.MARCA marca, TRIM(ma.DESCRICAO) marca_nome
			FROM ${PUB()}.cad_mode m LEFT JOIN ${PUB()}.cad_marc ma ON ma.CODIGO = m.MARCA WHERE m.CODIGO <> 0 ORDER BY m.DESCRICAO`).catch(() => []) : [],
	]);
	return {
		oficina: ehOficina,
		grupos: grupos.map((g) => ({ valor: Number(g.valor), texto: g.texto })),
		tipos: tipos.map((g) => ({ valor: Number(g.valor), texto: g.texto })),
		modelos: modelos.map((m) => ({ valor: Number(m.valor), texto: m.texto, marca: Number(m.marca) || 0, marca_nome: m.marca_nome || '' })),
		classificacoes: CLASSIFICACOES.map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
	};
}

module.exports = { LIMITE_LISTA, condicoes, listar, bruta, basico, usos, textoUsos, ler, oficina, opcoes, dataIso };
