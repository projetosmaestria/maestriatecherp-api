const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Importação da planilha de emplacamentos: conferir (sem gravar) e gravar. Como na tela antiga, o chassi que já está gravado
 * não é alterado: a planilha do mês pode ser enviada de novo sem perder o acompanhamento.
 *   - sub-região: a da planilha (código ou nome); sem ela, a do cliente com o mesmo CPF/CNPJ (ou o mesmo nome) e, por fim, a da
 *     cidade, quando a cidade é de uma sub-região só;
 *   - subgrupo: o ativo com a descrição do produto, quando só um tem o nome.
 */

const MAX_LINHAS = 20000;
const LOTE = 200;

const lotes = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, (i + 1) * n));
const unicos = (lista) => [...new Set(lista.filter(Boolean))];

/** Map chave → valor, só das chaves com um valor (as repetidas com valores diferentes ficam de fora). */
function semAmbiguos(pares) {
	const mapa = new Map();
	for (const [k, v] of pares) if (k) mapa.set(k, mapa.has(k) && mapa.get(k) !== v ? null : v);
	return mapa;
}

async function referencias(linhas, t) {
	const existentes = new Set();
	for (const parte of lotes(unicos(linhas.map((l) => l.dados.chassi)), 1000)) {
		(await b.consultar(`SELECT chassi FROM ${cat.TABELA()} WHERE chassi IN (:parte)`, { parte }, t)).forEach((r) => existentes.add(String(r.chassi).toUpperCase()));
	}
	const subregioes = await b.consultar(`SELECT CODIGO AS codigo, NOME AS nome FROM ${b.PUB()}.subregioes`, {}, t);
	const cidades = await b.consultar(`SELECT IBGE AS ibge, SUBREGIAO_ID AS sub FROM ${b.PUB()}.subregiao_cidades`, {}, t);
	const subgrupos = await b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.subgrupos WHERE COALESCE(ATIVO, 'S') = 'S'`, {}, t);

	const porDocumento = [];
	const porNome = [];
	const documentos = unicos(linhas.map((l) => regras.digitos(l.dados.documento)).filter((d) => d.length === 11 || d.length === 14));
	const nomes = unicos(linhas.map((l) => l.dados.proprietario));
	const formatado = (d) => (d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'));
	const base = `SELECT c.CPF AS doc, c.NOME AS nome, cs.SUBREGIAO AS sub FROM ${b.PUB()}.cad_clie c JOIN ${b.PUB()}.clientes_subregiao cs ON cs.CLIENTE = c.CODIGO`;
	for (const parte of lotes(documentos, 500)) {
		(await b.consultar(`${base} WHERE c.CPF IN (:parte)`, { parte: parte.flatMap((d) => [d, formatado(d)]) }, t)).forEach((r) => porDocumento.push([regras.digitos(r.doc), Number(r.sub)]));
	}
	for (const parte of lotes(nomes, 500)) {
		(await b.consultar(`${base} WHERE c.NOME IN (:parte)`, { parte }, t)).forEach((r) => porNome.push([regras.chave(r.nome), Number(r.sub)]));
	}
	return {
		existentes, subregioes, porCodigo: new Map(subregioes.map((s) => [String(s.codigo), Number(s.codigo)])),
		porNomeSub: semAmbiguos(subregioes.map((s) => [regras.chave(s.nome), Number(s.codigo)])),
		nomeDe: new Map(subregioes.map((s) => [Number(s.codigo), s.nome])),
		porCidade: semAmbiguos(cidades.map((c) => [Number(c.ibge), Number(c.sub)])),
		porSubgrupo: semAmbiguos(subgrupos.map((s) => [regras.chave(s.descricao), Number(s.codigo)])),
		porDocumento: semAmbiguos(porDocumento), porNome: semAmbiguos(porNome),
	};
}

function acharSubregiao(l, ref) {
	if (l.subregiao) {
		const s = ref.porCodigo.get(l.subregiao) || ref.porNomeSub.get(regras.chave(l.subregiao));
		if (s) return s;
		l.avisos.push(`Sub-região "${l.subregiao.slice(0, 40)}" não encontrada.`);
	}
	const achada = ref.porDocumento.get(regras.digitos(l.dados.documento)) || ref.porNome.get(regras.chave(l.dados.proprietario)) || ref.porCidade.get(l.dados.codigo_municipio);
	return achada && ref.nomeDe.has(achada) ? achada : null;
}

/** Confere sem gravar: { colunas, totais, linhas: [{ linha, chassi, ..., resultado: novo|existe|erro, problemas, avisos }] }. */
async function conferir({ cabecalho, linhas, numeros } = {}, t = null) {
	if (!Array.isArray(linhas) || !linhas.length) throw regras.erro(422, 'A planilha não tem linhas abaixo do cabeçalho.');
	if (linhas.length > MAX_LINHAS) throw regras.erro(422, `Importe até ${MAX_LINHAS.toLocaleString('pt-BR')} linhas por vez. Divida a planilha.`);
	const colunas = regras.mapearCabecalho(cabecalho);
	if (colunas.faltam.length) throw regras.erro(422, `A planilha não tem a coluna ${colunas.faltam.map((c) => `"${c}"`).join(' nem ')}. Baixe o modelo e confira os títulos da primeira linha.`);
	const lidas = linhas.map((l, i) => regras.lerLinha(Array.isArray(l) ? l : [], colunas.mapa, Number(numeros && numeros[i]) || i + 2));
	const ref = await referencias(lidas, t);
	const vistos = new Map();
	const semSubgrupo = new Map();
	for (const l of lidas) {
		const chassi = l.dados.chassi;
		if (chassi && vistos.has(chassi)) l.problemas.push(`Chassi repetido na planilha (linha ${vistos.get(chassi)}).`);
		else if (chassi) vistos.set(chassi, l.linha);
		l.resultado = l.problemas.length ? 'erro' : ref.existentes.has(chassi) ? 'existe' : 'novo';
		if (l.resultado !== 'novo') continue;
		l.dados.subregiao_id = acharSubregiao(l, ref);
		l.subregiao_nome = l.dados.subregiao_id ? ref.nomeDe.get(l.dados.subregiao_id) : '';
		l.dados.subgrupo_id = ref.porSubgrupo.get(regras.chave(l.dados.produto)) || null;
		if (l.dados.produto && !l.dados.subgrupo_id) semSubgrupo.set(l.dados.produto, (semSubgrupo.get(l.dados.produto) || 0) + 1);
	}
	const conta = (r) => lidas.filter((l) => l.resultado === r).length;
	return {
		lidas,
		colunas: { reconhecidas: Object.keys(colunas.mapa).length, ignoradas: colunas.ignoradas },
		totais: {
			linhas: lidas.length, novo: conta('novo'), existe: conta('existe'), erro: conta('erro'), com_avisos: lidas.filter((l) => l.avisos.length).length,
			sem_subregiao: lidas.filter((l) => l.resultado === 'novo' && !l.dados.subregiao_id).length,
		},
		meses: unicos(lidas.filter((l) => l.resultado === 'novo').map((l) => l.dados.mes_emplacamentos.slice(0, 7))).sort(),
		produtos_sem_subgrupo: [...semSubgrupo].map(([produto, quantidade]) => ({ produto, quantidade })).sort((x, y) => y.quantidade - x.quantidade).slice(0, 50),
	};
}

/** Conferência no formato da tela (sem os dados que ela não mostra). */
function paraTela({ lidas, ...resto }) {
	return {
		...resto,
		linhas: lidas.map((l) => ({
			linha: l.linha, chassi: l.dados.chassi || '', mes: l.dados.mes_emplacamentos || '', produto: l.dados.produto || '', proprietario: l.dados.proprietario || '',
			cidade: [l.dados.cidade, l.dados.estado].filter(Boolean).join('/'), subregiao: l.subregiao_nome || '', resultado: l.resultado, problemas: l.problemas, avisos: l.avisos,
		})),
	};
}

/** Grava as linhas novas numa transação. Devolve a conferência com { gravados }. */
async function importar(corpo) {
	return b.emTransacao(null, async (t) => {
		const r = await conferir(corpo, t);
		const novos = r.lidas.filter((l) => l.resultado === 'novo').map((l) => l.dados);
		if (!novos.length) throw regras.erro(422, 'Nenhum emplacamento novo na planilha.');
		const campos = [...regras.COLUNAS.filter((c) => c.tipo !== 'subregiao').map((c) => c.campo), 'subregiao_id', 'subgrupo_id'];
		let gravados = 0;
		for (const parte of lotes(novos, LOTE)) {
			const repl = {};
			const valores = parte.map((d, i) => `(${campos.map((c) => { repl[`${c}_${i}`] = d[c] ?? null; return `:${c}_${i}`; }).join(', ')})`);
			// IGNORE: outro usuário pode ter gravado o mesmo chassi entre a conferência e a gravação
			gravados += await b.executar(`INSERT IGNORE INTO ${cat.TABELA()} (${campos.join(', ')}) VALUES ${valores.join(', ')}`, repl, t);
		}
		return { ...r, gravados };
	});
}

module.exports = { MAX_LINHAS, conferir, paraTela, importar };
