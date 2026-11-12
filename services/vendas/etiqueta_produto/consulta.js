const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leitura das etiquetas do produto. As imagens são pequenas (no uso real, de 170 a 400 bytes): vão no próprio JSON
 * como data URI, sem rota de arquivo (que precisaria funcionar sem o token, como na tag <img>).
 */

const LIMITE_LISTA = 200;
const LIMITE_EXPORTACAO = 20000;
// Na listagem, imagem maior que isto não vai junto (a prévia busca)
const LIMITE_IMAGEM_LISTA = 16384;

function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`i.DESCRICAO LIKE :t${i}`, `i.NOME_ARQUIVO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`i.ID = :n${i}`); }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, i.ID`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, i.ID`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'i.ID';
}

const dataUri = (buffer) => (buffer && buffer.length ? `data:image/bmp;base64,${buffer.toString('base64')}` : null);
const basico = (l, { comImagem = true } = {}) => ({
	id: Number(l.ID), descricao: l.DESCRICAO || '', nome_arquivo: l.NOME_ARQUIVO || '',
	cadastro: l.DATA_CADASTRO && String(l.DATA_CADASTRO) > '1900' ? l.DATA_CADASTRO : null,
	medidas: regras.medidasGravadas(l.ARQUIVO), imagem: comImagem ? dataUri(l.ARQUIVO) : null,
});

/** Listagem: { total, data } com a imagem de cada uma (as grandes vêm sem). Ordem do desktop: código. */
async function listar(q, { extras = [], exportacao = false } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${cat.PUB()}.imagem i WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT i.* ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${cat.PUB()}.imagem i WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map((l) => ({
			...basico(l, { comImagem: !exportacao && l.ARQUIVO && l.ARQUIVO.length <= LIMITE_IMAGEM_LISTA }),
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		})),
	};
}

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${cat.PUB()}.imagem WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

async function uso(id, t = null) {
	const [u] = await b.consultar(`SELECT COUNT(DISTINCT ID_PRODUTO) AS produtos FROM ${cat.PUB()}.produto_imagem WHERE ID_IMAGEM = :id`, { id: Number(id) || 0 }, t);
	const exemplos = await b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao FROM ${cat.PUB()}.produto_imagem x
		JOIN ${cat.PUB()}.cad_prod p ON p.CODIGO = x.ID_PRODUTO WHERE x.ID_IMAGEM = :id GROUP BY p.CODIGO ORDER BY p.DESCRICAO LIMIT 10`, { id: Number(id) || 0 }, t);
	return { produtos: Number(u.produtos) || 0, exemplos: exemplos.map((e) => ({ codigo: Number(e.codigo), descricao: e.descricao })) };
}

/** Etiqueta completa: imagem, medidas e uso. null se não existe. */
async function ler(id, t = null) {
	const l = await bruta(id, t);
	if (!l) return null;
	return { ...basico(l), uso: await uso(l.ID, t) };
}

module.exports = { LIMITE_LISTA, condicoes, listar, bruta, uso, ler, basico };
