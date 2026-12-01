const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');

/*
 * Confronto da planilha com os cadastros (o que o btnImportarExcelClick do desktop fazia linha a linha): produto já
 * cadastrado, unidade, grupo, subgrupo, marca e NCM. Lê tudo em poucas consultas e devolve a prévia: o que será
 * importado, o que já existe, o que tem erro e os grupos/subgrupos/marcas/unidades que serão criados.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Produto existente pela descrição igual (o desktop usava "começa com": "ABRACADEIRA 10" achava "ABRACADEIRA 10MM"
 *   e a linha não era importada).
 * - Subgrupo procurado dentro do grupo da linha, com o nome igual (o desktop procurava "contém" em qualquer grupo e
 *   ligava o produto ao subgrupo de outro grupo); marca com o nome igual (o desktop usava "contém").
 */

const LOTE = 1000;

/** Consulta em lotes de IN (listas grandes). */
async function emLotes(lista, consultar) {
	const unicos = [...new Set(lista.filter(Boolean))];
	const saida = [];
	for (let i = 0; i < unicos.length; i += LOTE) saida.push(...(await consultar(unicos.slice(i, i + LOTE))));
	return saida;
}

/** Mapa chave → primeiro código (o menor, quando o cadastro tem nomes repetidos). */
function mapa(linhas, campoChave, campoCodigo = 'codigo') {
	const m = new Map();
	for (const l of linhas) {
		const k = regras.chave(l[campoChave]);
		if (!m.has(k)) m.set(k, Number(l[campoCodigo]));
	}
	return m;
}

async function cadastros(linhas, tr) {
	const PUB = b.PUB();
	const produtos = await emLotes(linhas.map((l) => l.descricao), (l) => b.consultar(
		`SELECT CODIGO codigo, DESCRICAO nome FROM ${PUB}.cad_prod WHERE DESCRICAO IN (:l) ORDER BY CODIGO`, { l }, tr));
	const unidades = await emLotes(linhas.map((l) => l.unidade), (l) => b.consultar(
		`SELECT CODIGO codigo, SIGLA nome FROM ${PUB}.cad_unid WHERE SIGLA IN (:l) ORDER BY CODIGO`, { l }, tr));
	const grupos = await emLotes(linhas.map((l) => l.grupo), (l) => b.consultar(
		`SELECT CODIGO codigo, NOME nome FROM ${PUB}.cad_pgru WHERE NOME IN (:l) ORDER BY CODIGO`, { l }, tr));
	const marcas = await emLotes(linhas.map((l) => l.marca), (l) => b.consultar(
		`SELECT CODIGO codigo, DESCRICAO nome FROM ${PUB}.cad_pmar WHERE DESCRICAO IN (:l) ORDER BY CODIGO`, { l }, tr));
	const mGrupos = mapa(grupos, 'nome');
	const codGrupos = [...new Set(mGrupos.values())];
	const subgrupos = codGrupos.length ? await b.consultar(
		`SELECT CODIGO codigo, COD_GRUPO grupo, DESCRICAO nome FROM ${PUB}.subgrupos WHERE COD_GRUPO IN (:g) ORDER BY CODIGO`, { g: codGrupos }, tr) : [];
	const ncms = await emLotes(linhas.map((l) => l.ncm), (l) => b.consultar(
		`SELECT CODIGO codigo, NCM nome FROM ${PUB}.class_fiscal WHERE NCM IN (:l) ORDER BY EX = '00' DESC, CODIGO`, { l }, tr));
	const mSub = new Map();
	for (const s of subgrupos) {
		const k = `${Number(s.grupo)}|${regras.chave(s.nome)}`;
		if (!mSub.has(k)) mSub.set(k, Number(s.codigo));
	}
	return {
		produtos: mapa(produtos, 'nome'), unidades: mapa(unidades, 'nome'), grupos: mGrupos, marcas: mapa(marcas, 'nome'),
		subgrupos: mSub, ncms: mapa(ncms, 'nome'),
	};
}

/**
 * Prévia da importação. Cada linha sai com a situação (novo, existente ou erro) e os códigos já cadastrados; `criar`
 * lista o que será cadastrado para as linhas novas.
 */
async function analisar(linhas, tr = null) {
	const c = await cadastros(linhas, tr);
	const criar = { grupos: new Map(), subgrupos: new Map(), marcas: new Map(), unidades: new Map() };
	const saida = linhas.map((l) => {
		const r = { ...l, avisos: [...l.avisos] };
		r.produto = c.produtos.get(l.descricao) || 0;
		r.grupo_codigo = c.grupos.get(l.grupo) || 0;
		r.subgrupo_codigo = l.subgrupo && r.grupo_codigo ? (c.subgrupos.get(`${r.grupo_codigo}|${l.subgrupo}`) || 0) : 0;
		r.marca_codigo = l.marca ? (c.marcas.get(l.marca) || 0) : 0;
		r.unidade_codigo = c.unidades.get(l.unidade) || 0;
		r.ncm_id = l.ncm ? (c.ncms.get(l.ncm) || 0) : 0;
		if (l.ncm && !r.ncm_id) r.avisos.push(`NCM ${l.ncm} não cadastrado: o produto fica sem classificação fiscal`);
		if (l.erros.length) r.situacao = 'erro';
		else if (r.produto) r.situacao = 'existente';
		else r.situacao = 'novo';
		if (r.situacao === 'novo') {
			if (!r.grupo_codigo) criar.grupos.set(l.grupo, { nome: l.grupo });
			if (l.subgrupo && !r.subgrupo_codigo) criar.subgrupos.set(`${l.grupo}|${l.subgrupo}`, { grupo: l.grupo, nome: l.subgrupo });
			if (l.marca && !r.marca_codigo) criar.marcas.set(l.marca, { nome: l.marca });
			if (!r.unidade_codigo) criar.unidades.set(l.unidade, { sigla: l.unidade, descricao: l.unidade_descricao });
		}
		return r;
	});
	const conta = (s) => saida.filter((l) => l.situacao === s).length;
	return {
		linhas: saida,
		criar: {
			grupos: [...criar.grupos.values()], subgrupos: [...criar.subgrupos.values()],
			marcas: [...criar.marcas.values()], unidades: [...criar.unidades.values()],
		},
		resumo: { linhas: saida.length, novos: conta('novo'), existentes: conta('existente'), erros: conta('erro'), avisos: saida.filter((l) => l.avisos.length).length },
	};
}

module.exports = { analisar };
