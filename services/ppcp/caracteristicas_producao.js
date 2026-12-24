const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Características da ordem de produção (producao.carac_prod), como a aba Características do cadastro de produção do SAX
 * desktop (CadProducao.pas: ItensCarac 1492, gravação 1983): a OP guarda a própria cópia das características do produto
 * (publico.carac_prod), com o valor editável, sem repetir. Quem grava é o serviço único services/ppcp/ordem_producao.js.
 *
 * Diferenças do desktop: as do tipo texto também entram (VALOR_TEXTO, script_ppcp_op_caracteristicas_imagens.sql; o
 * desktop só trata as do tipo número) e o valor inicial é o do produto da OP (o desktop sugeria o do primeiro produto
 * que usasse a característica). Sem o script na base, só as do tipo número são tratadas, como no desktop.
 */

const LIMITE_TEXTO = 20;
const LIMITE_NUMERO = 1e9; // decimal(16,7)

const PUB = () => bancoEmpresa.banco('publico');
const PROD = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}, transaction = null) =>
	dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });
const executar = (sql, replacements = {}, transaction = null) => dbProducao.query(sql, { replacements, ...(transaction ? { transaction } : {}) });

const temTexto = () => require('./roteiro').temColuna(`${PROD()}.carac_prod`, 'VALOR_TEXTO');
/** O mesmo, sem consultar o banco (chame temTexto() antes). */
const textoNaBase = () => require('./roteiro').colunaNaBase(`${PROD()}.carac_prod`, 'VALOR_TEXTO');

const arred7 = (v) => Math.round(Number(v) * 1e7) / 1e7;
/** Número como o cadastro do produto e a tela gravam ("6000,0000000", "1.190,5", "2.5", 2.5); vazio ou inválido = NaN. */
function numero(v) {
	if (typeof v === 'number') return v;
	let t = String(v ?? '').trim();
	if (!t) return NaN;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/** Unidade a mostrar: a de contagem (UN, UND) não diz nada em característica de texto ("Preto fosco UND"). */
const unidadeDe = (l) => { const un = String(l.unidade || '').trim(); return l.tipo === 'TEXTO' && /^UND?$/i.test(un) ? '' : un; };

const paraTela = (l) => ({
	caracteristica: Number(l.codigo), descricao: String(l.descricao || '').trim(), unidade: unidadeDe(l), tipo: l.tipo === 'TEXTO' ? 'TEXTO' : 'NUMERO',
	valor: l.tipo === 'TEXTO' ? String(l.valor ?? '').trim() : (Number.isNaN(numero(l.valor)) ? 0 : arred7(numero(l.valor))),
});

/** Valor para o log e o relatório: "6.000 MM", "Bivolt V". */
function descreverValor(c) {
	const v = c.tipo === 'TEXTO' ? c.valor : Number(c.valor).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
	return [v, c.unidade].filter((x) => x !== '' && x !== null && x !== undefined).join(' ');
}

/** Características do produto (cadastro), na ordem em que foram incluídas: o valor inicial das da OP. */
async function doProduto(produto, transaction = null) {
	if (!Number(produto)) return [];
	const linhas = await consultar(`SELECT c.CODIGO codigo, c.DESCRICAO descricao, c.UNIDADE unidade, COALESCE(c.TIPO, 'NUMERO') tipo, cp.VALOR valor
		FROM ${PUB()}.carac_prod cp JOIN ${PUB()}.caracteristicas c ON c.CODIGO = cp.CARAC WHERE cp.PRODUTO = :produto ORDER BY cp.CODIGO`, { produto: Number(produto) }, transaction);
	const comTexto = linhas.some((l) => l.tipo === 'TEXTO') ? await temTexto() : true;
	return linhas.filter((l) => comTexto || l.tipo !== 'TEXTO').map(paraTela);
}

/** Características gravadas na OP. */
async function daOrdem(producao, transaction = null) {
	const comTexto = await temTexto();
	const linhas = await consultar(`SELECT c.CODIGO codigo, c.DESCRICAO descricao, c.UNIDADE unidade, COALESCE(c.TIPO, 'NUMERO') tipo,
			${comTexto ? "IF(c.TIPO = 'TEXTO', cp.VALOR_TEXTO, cp.VALOR)" : 'cp.VALOR'} valor
		FROM ${PROD()}.carac_prod cp JOIN ${PUB()}.caracteristicas c ON c.CODIGO = cp.CARAC WHERE cp.PRODUCAO = :producao ORDER BY cp.ITEM, cp.CARAC`, { producao: Number(producao) }, transaction);
	return linhas.filter((l) => comTexto || l.tipo !== 'TEXTO').map(paraTela);
}

/** Cadastro das características citadas na entrada: Map código -> { descricao, unidade, tipo }. */
async function cadastro(codigos, transaction = null) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(UNIDADE) unidade, COALESCE(TIPO, 'NUMERO') tipo FROM ${PUB()}.caracteristicas WHERE CODIGO IN (:lista)`, { lista }, transaction);
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/** Confere as características da entrada (pura). Devolve { lista, problemas }. */
function validar(entrada, mapa, { comTexto = true } = {}) {
	const problemas = [];
	const lista = [];
	const vistas = new Set();
	entrada.forEach((e, i) => {
		const c = mapa.get(Number(e.caracteristica));
		if (!c) { problemas.push(`Característica ${i + 1}: ${e.caracteristica ? `código ${e.caracteristica} não encontrado` : 'escolha a característica'}.`); return; }
		const nome = `Característica ${c.descricao}`;
		if (vistas.has(Number(e.caracteristica))) { problemas.push(`${nome}: aparece mais de uma vez na ordem.`); return; }
		vistas.add(Number(e.caracteristica));
		if (c.tipo === 'TEXTO') {
			const valor = String(e.valor ?? '').trim();
			if (!comTexto) problemas.push(`${nome}: características do tipo texto dependem de uma atualização do banco de dados. Avise o suporte.`);
			if (valor.length > LIMITE_TEXTO) problemas.push(`${nome}: o valor vai até ${LIMITE_TEXTO} caracteres.`);
			lista.push({ caracteristica: Number(e.caracteristica), descricao: c.descricao, unidade: unidadeDe({ ...c, tipo: 'TEXTO' }), tipo: 'TEXTO', valor });
			return;
		}
		const vazio = e.valor === null || e.valor === undefined || String(e.valor).trim() === '';
		const valor = vazio ? 0 : numero(e.valor);
		if (Number.isNaN(valor) || !Number.isFinite(valor)) problemas.push(`${nome}: informe um número.`);
		else if (Math.abs(valor) >= LIMITE_NUMERO) problemas.push(`${nome}: valor muito grande.`);
		lista.push({ caracteristica: Number(e.caracteristica), descricao: c.descricao, unidade: c.unidade, tipo: 'NUMERO', valor: arred7(valor) });
	});
	return { lista, problemas };
}

/** Substitui as características da OP (ITEM 1..n, como o desktop), na transação de quem chama. */
async function gravar(producao, lista, transaction) {
	await executar(`DELETE FROM ${PROD()}.carac_prod WHERE PRODUCAO = :producao`, { producao }, transaction);
	const comTexto = lista.some((c) => c.tipo === 'TEXTO');
	let item = 0;
	for (const c of lista) {
		item += 1;
		await executar(`INSERT INTO ${PROD()}.carac_prod (PRODUCAO, CARAC, ITEM, VALOR${comTexto ? ', VALOR_TEXTO' : ''}) VALUES (:producao, :carac, :item, :valor${comTexto ? ', :texto' : ''})`,
			{ producao, carac: c.caracteristica, item, valor: c.tipo === 'TEXTO' ? 0 : c.valor, texto: c.tipo === 'TEXTO' ? c.valor : null }, transaction);
	}
}

/** GET /ordens_producao/busca_caracteristicas?texto= — características cadastradas, para "Incluir característica". */
async function buscar(q) {
	const texto = String(q.texto || '').trim();
	const comTexto = await temTexto();
	const onde = `WHERE 1 = 1 ${comTexto ? '' : "AND COALESCE(TIPO, 'NUMERO') <> 'TEXTO'"} ${texto ? 'AND (DESCRICAO LIKE :like OR UNIDADE = :texto OR CODIGO = :codigo)' : ''}`;
	const repl = { like: `%${texto}%`, texto, codigo: /^\d+$/.test(texto) ? Number(texto) : 0 };
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PUB()}.caracteristicas ${onde}`, repl);
	const data = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(UNIDADE) unidade, COALESCE(TIPO, 'NUMERO') tipo
		FROM ${PUB()}.caracteristicas ${onde} ORDER BY DESCRICAO, CODIGO LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(total), data: data.map((l) => ({ ...l, unidade: unidadeDe(l) })) };
}

module.exports = { LIMITE_TEXTO, numero, descreverValor, doProduto, daOrdem, cadastro, validar, gravar, buscar, temTexto, textoNaBase };
