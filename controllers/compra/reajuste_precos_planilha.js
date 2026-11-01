const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const reajusteCtl = require('./reajuste_precos');
const precos = require('../../services/precos');

/*
 * Reajuste de preços > Importar planilha (ReajustePrecos.pas:1096-1225 do desktop). O SAX Web lê o XLSX/CSV e manda as
 * linhas já em JSON: { tabela, filtros: { unidade_modo, unidade }, identificador, linhas: [{ linha, id, valores: { coluna: valor } }] }.
 * Colunas: custo_medio, ult_custo, preco, lbv, promocao, validade, desconto_perc, desconto_valor. Identificador: codigo,
 * barras (código de barras do produto ou da unidade), referencia (identificação 1) ou ident2.
 * Devolve a conferência linha a linha (aplicada, sem alteração ou ignorada com o motivo) e os ajustes que a tela
 * acrescenta à prévia (um por coluna, com o valor de cada linha). Nada é gravado aqui.
 */

const consultar = (sql, replacements = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const { exigir, tabelaVisivel, cargaSql, calcular, SELECT, chaveDe, LIMITE_LINHAS, negar, CAMINHO_009, PERMISSAO_CUSTOS } = reajusteCtl._interno;

const COLUNAS = {
	custo_medio: { ajuste: 'custo_medio_alterar', modo: 'valor', rotulo: 'Custo médio', custo: true },
	ult_custo: { ajuste: 'ult_custo_alterar', modo: 'valor', rotulo: 'Último custo', custo: true },
	lbv: { ajuste: 'lbv_alterar', modo: 'percentual', rotulo: 'LBV' },
	preco: { ajuste: 'preco_alterar', modo: 'valor', rotulo: 'Preço' },
	promocao: { ajuste: 'promocao_alterar', modo: 'valor', rotulo: 'Promoção' },
	validade: { ajuste: 'promocao_validade', modo: 'data', rotulo: 'Validade da promoção' },
	desconto_perc: { ajuste: 'desconto_alterar', modo: 'percentual', rotulo: 'Desconto máximo (%)' },
	desconto_valor: { ajuste: 'desconto_alterar', modo: 'valor', rotulo: 'Desconto máximo (R$)' },
};
// Ordem em que as colunas são aplicadas (custo antes do preço, como o desktop recalcula pela regra)
const ORDEM = ['custo_medio', 'ult_custo', 'lbv', 'preco', 'promocao', 'validade', 'desconto_perc', 'desconto_valor'];

function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	let t = String(v ?? '').replace(/\s|R\$|%/g, '');
	if (t === '') return undefined;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	const n = Number(t);
	return Number.isFinite(n) ? n : NaN;
}
function data(v) {
	const t = String(v ?? '').trim();
	if (!t) return undefined;
	if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
	const m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	return m ? `${m[3]}-${m[2]}-${m[1]}` : NaN;
}

/** Produtos pelo identificador: Map(id em minúsculas → [códigos]). */
async function localizar(identificador, ids) {
	const mapa = new Map();
	if (!ids.length) return mapa;
	const add = (id, codigo) => { const k = String(id).trim().toLowerCase(); if (!mapa.has(k)) mapa.set(k, new Set()); mapa.get(k).add(Number(codigo)); };
	if (identificador === 'codigo') {
		const codigos = ids.map((i) => Number(helper.verificarDecodificarPk(i)) || 0).filter(Boolean);
		if (codigos.length) (await consultar('SELECT CODIGO c FROM cad_prod WHERE CODIGO IN (:codigos)', { codigos })).forEach((l) => add(l.c, l.c));
	} else if (identificador === 'barras') {
		(await consultar('SELECT CODIGO c, TRIM(NUM_FABRICANTE) id FROM cad_prod WHERE TRIM(NUM_FABRICANTE) IN (:ids)', { ids })).forEach((l) => add(l.id, l.c));
		(await consultar('SELECT PRODUTO c, TRIM(CODIGO_BARRAS) id FROM unid_prod WHERE TRIM(CODIGO_BARRAS) IN (:ids)', { ids })).forEach((l) => add(l.id, l.c));
	} else {
		const coluna = identificador === 'ident2' ? 'OUTRO_COD' : 'NUM_ORIGINAL';
		(await consultar(`SELECT CODIGO c, TRIM(${coluna}) id FROM cad_prod WHERE TRIM(${coluna}) IN (:ids)`, { ids })).forEach((l) => add(l.id, l.c));
	}
	return mapa;
}

/** POST /preco/reajuste/planilha */
module.exports.conferir = async function (req, res) {
	try {
		const perm = await exigir(req, res);
		if (!perm) return;
		const corpo = req.body || {};
		const tabela = await tabelaVisivel(req, corpo.tabela);
		if (!tabela) return res.status(422).json({ message: 'Escolha a tabela de preços antes de importar a planilha.' });
		const identificador = ['codigo', 'barras', 'referencia', 'ident2'].includes(corpo.identificador) ? corpo.identificador : 'codigo';
		const linhas = Array.isArray(corpo.linhas) ? corpo.linhas.slice(0, LIMITE_LINHAS) : [];
		const colunas = [...new Set((corpo.colunas || []).filter((c) => COLUNAS[c]))];
		const erros = [];
		if (!linhas.length) erros.push('A planilha não tem linhas com produtos.');
		if (!colunas.length) erros.push('A planilha não tem nenhuma coluna de valor reconhecida (Custo médio, Último custo, Preço, LBV, Promoção, Validade da promoção, Desconto máximo).');
		if (colunas.includes('preco') && colunas.includes('lbv')) erros.push('Use a coluna Preço ou a coluna LBV, não as duas (uma recalcula a outra).');
		if (colunas.includes('desconto_perc') && colunas.includes('desconto_valor')) erros.push('Use o desconto máximo em % ou em R$, não os dois.');
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		if (colunas.some((c) => COLUNAS[c].custo) && !perm.custos && !colunas.some((c) => !COLUNAS[c].custo)) {
			return negar(res, 'ver e alterar custos de produtos', CAMINHO_009(PERMISSAO_CUSTOS, 'Visualizar custos'));
		}

		// produtos de cada linha
		const ids = [...new Set(linhas.map((l) => String(l.id ?? '').trim()).filter(Boolean))];
		const achados = await localizar(identificador, ids);
		const codigosAchados = [...new Set([...achados.values()].flatMap((s) => [...s]))];
		// produtos que estão na tabela com a unidade escolhida (mesma carga da prévia)
		const carga = await cargaSql(req, tabela.codigo, { ...(corpo.filtros || {}), situacao: 'T', codigos: codigosAchados, avancado: undefined, texto: undefined });
		const registros = codigosAchados.length ? await consultar(`${SELECT} ${carga.from} WHERE ${carga.where}`, carga.repl) : [];
		const porProduto = new Map(registros.map((r) => [Number(r.produto), r]));

		const conferencia = [];
		const valores = Object.fromEntries(colunas.map((c) => [c, {}]));
		const vistos = new Set();
		const usados = [];
		for (const l of linhas) {
			const id = String(l.id ?? '').trim();
			const item = { linha: l.linha, id, produto: null, descricao: '', situacao: 'ignorada', motivo: '', avisos: [] };
			conferencia.push(item);
			if (!id) { item.motivo = 'Linha sem o código do produto.'; continue; }
			const cods = achados.get(id.toLowerCase());
			if (!cods || !cods.size) { item.motivo = 'Produto não encontrado.'; continue; }
			if (cods.size > 1) { item.motivo = `O identificador corresponde a ${cods.size} produtos; use o código do produto.`; continue; }
			const produto = [...cods][0];
			item.produto = helper.verificarCodificarPk(produto);
			const r = porProduto.get(produto);
			if (!r) { item.motivo = `O produto não está na tabela ${tabela.descricao} com a unidade escolhida.`; continue; }
			item.descricao = r.descricao;
			if (vistos.has(produto)) { item.motivo = 'Produto repetido na planilha (vale a primeira linha).'; continue; }
			const chave = chaveDe(r);
			const lidos = {};
			for (const c of colunas) {
				const bruto = l.valores ? l.valores[c] : undefined;
				const v = c === 'validade' ? data(bruto) : numero(bruto);
				if (v === undefined) continue;
				if (Number.isNaN(v) || (c !== 'validade' && v < 0)) { item.avisos.push(`${COLUNAS[c].rotulo}: valor inválido, ignorado.`); continue; }
				if (COLUNAS[c].custo && !perm.custos) { item.avisos.push(`${COLUNAS[c].rotulo}: sem a permissão de custos (009.11), ignorado.`); continue; }
				lidos[c] = v;
			}
			if (!Object.keys(lidos).length) { item.motivo = 'Nenhum valor válido na linha.'; continue; }
			vistos.add(produto);
			for (const [c, v] of Object.entries(lidos)) valores[c][chave] = v;
			usados.push({ item, r, chave });
		}

		const ajustes = ORDEM.filter((c) => colunas.includes(c) && Object.keys(valores[c]).length)
			.map((c) => ({ ajuste: COLUNAS[c].ajuste, modo: COLUNAS[c].modo, valores: valores[c], origem: 'planilha', rotulo: COLUNAS[c].rotulo }));
		// sem alteração: os valores da planilha são os mesmos de hoje
		if (usados.length) {
			const calculadas = await calcular(usados.map((u) => u.r), tabela.codigo, ajustes, { podeCusto: perm.custos, usaEngenharia: false });
			const porChave = new Map(calculadas.map((x) => [x.chave, x]));
			for (const u of usados) {
				const x = porChave.get(u.chave);
				if (!x || !x.alterados.length) { u.item.situacao = 'sem_alteracao'; u.item.motivo = 'Os valores da planilha são os mesmos de hoje.'; } else {
					u.item.situacao = 'aplicada';
					u.item.motivo = `Altera: ${x.alterados.map((a) => ({ custo: 'custo médio', ult_custo: 'último custo', preco: 'preço', lbv: 'LBV', lbc: 'LBC', margem: 'margem', promocao: 'promoção', validade: 'validade', desconto: 'desconto' }[a] || a)).join(', ')}.`;
				}
				u.item.avisos.push(...(x ? x.avisos : []));
			}
		}
		const contar = (s) => conferencia.filter((c) => c.situacao === s).length;
		res.json({
			tabela: tabela.descricao, identificador, colunas: colunas.map((c) => COLUNAS[c].rotulo),
			resumo: { linhas: conferencia.length, aplicadas: contar('aplicada'), sem_alteracao: contar('sem_alteracao'), ignoradas: contar('ignorada') },
			linhas: conferencia, ajustes, codigos: usados.map((u) => helper.verificarCodificarPk(u.r.produto)),
		});
	} catch (erro) {
		if (erro.status === 422) return res.status(422).json({ message: erro.message });
		console.error('Reajuste de preços (planilha):', erro);
		res.status(500).json({ message: 'Erro ao conferir a planilha.' });
	}
};

module.exports.COLUNAS = COLUNAS;
// garante que o serviço está carregado (a planilha não grava: só monta os ajustes da prévia)
module.exports._servico = precos.reajuste.AJUSTES;
