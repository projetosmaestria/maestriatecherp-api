const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { analisar } = require('./analise');
const { PERMISSOES, NOMES_PERMISSOES } = require('./tabelas');

/*
 * Gravação da importação (btnGravarClick do desktop), numa transação só: grupos, subgrupos, marcas e unidades que
 * faltam, depois os produtos novos (cad_prod) com a unidade base (unid_prod), com os mesmos valores do desktop.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Tudo ou nada: o desktop gravava produto a produto e, se um falhava, os anteriores ficavam e os cadastros
 *   auxiliares também. Linhas com erro ou já cadastradas não são importadas, e a tela mostra o motivo antes.
 * - O tipo de produto (coluna K) é gravado (o desktop lia a coluna, mas gravava sempre 0).
 * - A descrição reduzida do subgrupo criado é o nome dele (o desktop gravava o nome do grupo).
 * Mantido: custo médio e preço de venda da planilha não são gravados, como no desktop (custo e preços só pelo
 * cadastro do produto / serviço único de preços).
 */

const negar = (chave) => new ErroBaixa(403, `A planilha cria cadastros que pedem a permissão ${NOMES_PERMISSOES[PERMISSOES[chave]]} (${PERMISSOES[chave]}). Peça a liberação a um supervisor ou cadastre antes pelo SAX.`);

/** Confere as permissões de criar grupo, subgrupo e marca, só quando a planilha precisa criar. */
function conferirPermissoes(criar, pode) {
	if (criar.grupos.length && !pode.grupo) throw negar('grupo');
	if (criar.subgrupos.length && !pode.subgrupo) throw negar('subgrupo');
	if (criar.marcas.length && !pode.marca) throw negar('marca');
}

async function criarCadastros(criar, tr) {
	const PUB = b.PUB();
	const hoje = b.agora().data;
	const grupos = new Map();
	for (const g of criar.grupos) {
		grupos.set(g.nome, await b.inserir(`INSERT INTO ${PUB}.cad_pgru (NOME, DATA_CADASTRO, NOME_REDUZIDO, ATIVO) VALUES (:nome, :hoje, :nome, 'S')`, { nome: g.nome, hoje }, tr));
	}
	const marcas = new Map();
	for (const m of criar.marcas) {
		marcas.set(m.nome, await b.inserir(`INSERT INTO ${PUB}.cad_pmar (DESCRICAO, DATA_CADASTRO, ATIVO) VALUES (:nome, :hoje, 'S')`, { nome: m.nome, hoje }, tr));
	}
	const unidades = new Map();
	for (const u of criar.unidades) {
		unidades.set(u.sigla, await b.inserir(`INSERT INTO ${PUB}.cad_unid (SIGLA, DESCRICAO, DATA_CADASTRO) VALUES (:sigla, :descricao, :hoje)`, { ...u, hoje }, tr));
	}
	return { grupos, marcas, unidades, hoje };
}

/** Subgrupo novo: código seguinte dentro do grupo (subgrupos é chaveado por CODIGO + COD_GRUPO), como o desktop. */
async function criarSubgrupo(grupo, nome, hoje, tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) + 1 proximo FROM ${b.PUB()}.subgrupos WHERE COD_GRUPO = :grupo FOR UPDATE`, { grupo }, tr);
	const codigo = Number(r.proximo) || 1;
	await b.inserir(`INSERT INTO ${b.PUB()}.subgrupos (CODIGO, COD_GRUPO, DESCRICAO, DESCRICAO_REDUZIDA, DATA_CADASTRO, ATIVO)
		VALUES (:codigo, :grupo, :nome, :nome, :hoje, 'S')`, { codigo, grupo, nome, hoje }, tr);
	return codigo;
}

async function inserirProduto(l, tr, hoje) {
	const codigo = await b.inserir(`INSERT INTO ${b.PUB()}.cad_prod (GRUPO, SUBGRUPO, DESCRICAO, DESCR_REDUZ, NUM_FABRICANTE, NUM_ORIGINAL, OUTRO_COD,
			DATA_CADASTRO, DATA_LANCAMENTO, ATIVO, MSG_PRODUTO, OBSERVACOES1, OBSERVACOES2, OBSERVACOES3, CLASS_FISCAL, APLICACAO, NIVEL, MARCA, TIPO)
		VALUES (:grupo, :subgrupo, :descricao, :reduzida, :barras, :ident1, :ident2, :hoje, :hoje, 'S', '', '', '', '', :ncm, '', 'A', :marca, :tipo)`, {
		grupo: l.grupo_codigo, subgrupo: l.subgrupo_codigo, descricao: l.descricao, reduzida: l.descricao_reduzida, barras: l.codigo_barras,
		ident1: l.identificacao1, ident2: l.identificacao2, hoje, ncm: l.ncm_id, marca: l.marca_codigo, tipo: l.tipo,
	}, tr);
	await b.inserir(`INSERT INTO ${b.PUB()}.unid_prod (PRODUTO, ITEM, DESCRICAO, SIGLA, CODUNID, FRACIONAVEL, FATOR_VAL, FATOR_QTDE, PADR_ENT, PADR_SAI,
			CODIGO_BARRAS, SINCRONIZADO, SIGLA_UNIDADE_TRIBUTARIA, CONVERSAO_UNIDADE_TRIBUTARIA)
		VALUES (:produto, 1, :descricao, :sigla, :unidade, 'N', 1, 1, 'S', 'S', '', 0, '', 0)`,
	{ produto: codigo, descricao: l.unidade_descricao, sigla: l.unidade, unidade: l.unidade_codigo }, tr);
	return codigo;
}

/**
 * Importa as linhas novas da planilha. `pode`: { grupo, subgrupo, marca } (permissões de criar). Devolve os produtos
 * criados, os cadastros auxiliares criados e as linhas ignoradas (já cadastradas ou com erro).
 */
async function importar(body, pode, { transaction = null } = {}) {
	const linhas = regras.lerLinhas(body);
	return b.emTransacao(transaction, async (tr) => {
		const previa = await analisar(linhas, tr);
		const novas = previa.linhas.filter((l) => l.situacao === 'novo');
		if (!novas.length) throw new ErroBaixa(422, 'Nenhum produto novo para importar: as linhas já estão cadastradas ou têm erro. Confira a prévia.');
		conferirPermissoes(previa.criar, pode);
		const criados = await criarCadastros(previa.criar, tr);
		const subgrupos = new Map();
		const produtos = [];
		for (const l of novas) {
			l.grupo_codigo = l.grupo_codigo || criados.grupos.get(l.grupo);
			if (l.subgrupo && !l.subgrupo_codigo) {
				const k = `${l.grupo_codigo}|${l.subgrupo}`;
				if (!subgrupos.has(k)) subgrupos.set(k, await criarSubgrupo(l.grupo_codigo, l.subgrupo, criados.hoje, tr));
				l.subgrupo_codigo = subgrupos.get(k);
			}
			l.marca_codigo = l.marca_codigo || (l.marca ? criados.marcas.get(l.marca) : 0) || 0;
			l.unidade_codigo = l.unidade_codigo || criados.unidades.get(l.unidade);
			produtos.push({ linha: l.linha, codigo: await inserirProduto(l, tr, criados.hoje), descricao: l.descricao });
		}
		return {
			produtos,
			criados: {
				grupos: [...criados.grupos.keys()], subgrupos: previa.criar.subgrupos.map((s) => `${s.grupo} › ${s.nome}`),
				marcas: [...criados.marcas.keys()], unidades: [...criados.unidades.keys()],
			},
			ignorados: previa.linhas.filter((l) => l.situacao !== 'novo').map((l) => ({ linha: l.linha, descricao: l.descricao, situacao: l.situacao, erros: l.erros })),
		};
	});
}

/** Prévia (sem gravar). */
async function previa(body) {
	return analisar(regras.lerLinhas(body));
}

module.exports = { importar, previa, conferirPermissoes };
