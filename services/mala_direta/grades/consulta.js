/*
 * Mala direta de grades: leitura no banco. A listagem e a geração montam as linhas pelo mesmo caminho (carregarLinhas): a
 * grade, os preços nas tabelas padrão, consulta 1 e consulta 2 e, quando a linha veio de um documento, os dados dele. Na
 * geração tudo é lido de novo pelos códigos (o preço nunca vem da tela).
 */
const filiais = require('../../../utils/filiais_usuario');
const { PUB, PRI, consultar, numero, dataIso } = require('../banco');
const { ErroMalaDireta, MAX_LISTAGEM, limitar, limpo, copiasDaLinha } = require('../comum');
const { documentosPorOrigem } = require('../origem');
const produtos = require('../produtos/consulta');
const { indexar } = require('../produtos/regras');
const regras = require('./regras');

const unicos = (lista) => [...new Set(lista.filter(Boolean))];

/** Índice, data de hoje e as três tabelas de preço da etiqueta (0 = o cliente não tem a tabela marcada). */
async function contexto(req) {
	const [ctx, tabelas] = await Promise.all([
		produtos.contexto(req),
		consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, CONSULTA1, CONSULTA2 FROM ${PUB()}.tab_precos ORDER BY CODIGO`),
	]);
	const marcada = (coluna) => numero((tabelas.find((t) => t[coluna] === 'S') || {}).CODIGO);
	const nome = (codigo) => limpo((tabelas.find((t) => numero(t.CODIGO) === codigo) || {}).DESCRICAO);
	const tabela = (codigo) => ({ codigo, nome: codigo ? nome(codigo) : '' });
	return { indice: ctx.indice, hoje: ctx.hoje, tabelas: { padrao: tabela(ctx.tabelas.padrao), consulta1: tabela(marcada('CONSULTA1')), consulta2: tabela(marcada('CONSULTA2')) } };
}

// ------------------------------------------------------------------ documentos
/** Grades de documentos (um tipo por vez) com os dados do documento em cada linha, só das empresas liberadas. */
async function lerGradesDocumentos(req, origem, docs) {
	if (!docs.length) return [];
	if (origem === 'FATURAMENTO') {
		// A nota grava os produtos das variações: uma linha por grade, com a quantidade somada
		const dest = (c, f) => `IF(N.CLI_FOR = 'F', ${f}, ${c})`;
		return consultar(`SELECT M.CHAVE_MVTO DOC, 0 ITEM, M.GRADE, SUM(M.QUANTIDADE) QUANTIDADE, N.FILIAL, N.NUMERO_NF NUMERO, N.PEDIDO, N.CODIGO_CLI_FOR CLI_CODIGO,
				${dest('C.NOME', 'F.RAZAO_SOCIAL')} CLI_NOME, ${dest('C.CIDADE', 'F.CIDADE')} CLI_CIDADE, ${dest('C.ESTADO', 'F.ESTADO')} CLI_UF,
				TR.RAZAO_SOCIAL TRANSP, TP.TIPO TIPO_PEDIDO
			FROM ${PRI()}.mvto_produtos M
			JOIN ${PRI()}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
			JOIN ${PUB()}.grades G ON G.CODIGO = M.GRADE
			LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR <> 'F'
			LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
			LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0
			LEFT JOIN ${PRI()}.cad_orca O ON O.CODIGO = N.PEDIDO AND N.PEDIDO > 0
			LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = O.TIPO_PEDIDO AND O.TIPO_PEDIDO > 0
			WHERE M.TIPO = 'F' AND M.CHAVE_MVTO IN (:docs) AND M.GRADE > 0${await filiais.condicao(req, 'N.FILIAL')}
			GROUP BY M.CHAVE_MVTO, M.GRADE
			ORDER BY M.CHAVE_MVTO, G.DESCRICAO, M.GRADE`, { docs });
	}
	return consultar(`SELECT GO.ORCAMENTO DOC, GO.SEQUENCIA ITEM, GO.GRADE, GO.QUANTIDADE, O.FILIAL, O.CODIGO NUMERO, O.CODIGO PEDIDO, O.CLIENTE CLI_CODIGO,
			C.NOME CLI_NOME, C.CIDADE CLI_CIDADE, C.ESTADO CLI_UF, TR.RAZAO_SOCIAL TRANSP, TP.TIPO TIPO_PEDIDO
		FROM ${PRI()}.grad_orca GO
		JOIN ${PRI()}.cad_orca O ON O.CODIGO = GO.ORCAMENTO
		JOIN ${PUB()}.grades G ON G.CODIGO = GO.GRADE
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE
		LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = O.TRANSPORTADORA AND O.TRANSPORTADORA > 0
		LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = O.TIPO_PEDIDO AND O.TIPO_PEDIDO > 0
		WHERE GO.ORCAMENTO IN (:docs) AND GO.GRADE > 0${await filiais.condicao(req, 'O.FILIAL')}
		ORDER BY GO.ORCAMENTO, G.DESCRICAO, GO.SEQUENCIA, GO.CODIGO`, { docs });
}

const chaveItem = (origem, doc, item, grade) => [origem, numero(doc), numero(item), numero(grade)].join(':');

// ------------------------------------------------------------------ linhas
async function lerGrades(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultar(`SELECT G.CODIGO, G.DESCRICAO, G.DESCR_REDUZ, G.NUM_ORIGINAL, G.NUM_FABRICANTE, G.OUTRO_COD, G.LOCAL_PRODUTO, G.INDEXADO, G.ATIVO,
			G.CUSTO_MEDIO, G.ULT_CUSTO, PG.NOME GRUPO_NOME, SG.DESCRICAO SUBGRUPO_NOME, MA.DESCRICAO MARCA_NOME
		FROM ${PUB()}.grades G
		LEFT JOIN ${PUB()}.cad_pgru PG ON PG.CODIGO = G.GRUPO AND G.GRUPO > 0
		LEFT JOIN ${PUB()}.subgrupos SG ON SG.CODIGO = G.SUBGRUPO AND SG.COD_GRUPO = G.GRUPO AND G.SUBGRUPO > 0
		LEFT JOIN ${PUB()}.cad_pmar MA ON MA.CODIGO = G.MARCA AND G.MARCA > 0
		WHERE G.CODIGO IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [numero(l.CODIGO), l]));
}

/** Preço de cada grade por tabela ("grade:tabela" → linha); havendo referências, vale o preço da grade (referência 0). */
async function lerPrecos(codigos, tabelas) {
	if (!codigos.length || !tabelas.length) return new Map();
	// precos-somente-leitura: só lê o preço das tabelas para a etiqueta
	const linhas = await consultar(`SELECT GP.GRADE, GP.TABELA, GP.PRECO, GP.PROMOCAO, ${dataIso('GP.VALID_PROM')} VALIDADE
		FROM ${PUB()}.grade_tabprecos GP WHERE GP.GRADE IN (:codigos) AND GP.TABELA IN (:tabelas)
		ORDER BY IFNULL(GP.LIG_PROD_REFERENCIA, 0) <> 0, GP.CODIGO`, { codigos, tabelas });
	const mapa = new Map();
	for (const l of linhas) {
		const chave = `${numero(l.GRADE)}:${numero(l.TABELA)}`;
		if (!mapa.has(chave)) mapa.set(chave, l);
	}
	return mapa;
}

/** Linhas completas dos registros: [{ registro, grade, precos: { padrao, consulta1, consulta2 }, custos, doc }] (grade null = não existe). */
async function carregarLinhas(ctx, registros) {
	const codigos = unicos(registros.map((r) => r.codigo));
	const [grades, precos] = await Promise.all([lerGrades(codigos), lerPrecos(codigos, unicos(Object.values(ctx.tabelas).map((t) => t.codigo)))]);
	return registros.map((registro) => {
		const grade = grades.get(registro.codigo) || null;
		if (!grade) return { registro, grade };
		const custo = (v) => indexar(v, grade.INDEXADO, ctx.indice);
		return {
			registro, grade, doc: registro.doc || null,
			precos: Object.fromEntries(Object.entries(ctx.tabelas).map(([nome, t]) => [nome, regras.precoDaTabela(precos.get(`${registro.codigo}:${t.codigo}`), grade, ctx)])),
			custos: { medio: custo(grade.CUSTO_MEDIO), ultimo: custo(grade.ULT_CUSTO) },
		};
	});
}

function linhaDaGrid({ registro, grade, precos, doc }) {
	const item = doc ? numero(doc.ITEM) : 0;
	return {
		chave: doc ? `d${numero(doc.DOC)}-${item}-${registro.codigo}` : `g${registro.codigo}`,
		id: registro.codigo, codigo: registro.codigo, descricao: limpo(grade.DESCRICAO), descricao_reduzida: limpo(grade.DESCR_REDUZ), referencia: limpo(grade.NUM_ORIGINAL),
		grupo: limpo(grade.GRUPO_NOME), marca: limpo(grade.MARCA_NOME), local: limpo(grade.LOCAL_PRODUTO), ativo: grade.ATIVO === 'S' ? 'S' : 'N',
		preco: precos.padrao.preco, promocao: precos.padrao.promocao, validade_promocao: precos.padrao.validade, preco_vigente: precos.padrao.vigente,
		preco_consulta1: precos.consulta1.vigente, preco_consulta2: precos.consulta2.vigente,
		quantidade: registro.quantidade, copias: registro.copias, dados_adicionais: registro.dados_adicionais,
		documento: doc ? { origem: doc.ORIGEM, id: numero(doc.DOC), item, numero: numero(doc.NUMERO) } : null,
	};
}

// ------------------------------------------------------------------ listagem da tela
async function registrosDoCadastro(f) {
	const { sql, replacements } = regras.condicoesCadastro(f);
	const achadas = await consultar(`SELECT G.CODIGO FROM ${PUB()}.grades G
		WHERE ${sql}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${MAX_LISTAGEM + 1}`, replacements);
	const { linhas, truncado, avisos } = limitar(achadas, 'grades');
	return { truncado, avisos, resumo: '', registros: linhas.map((l) => ({ codigo: numero(l.CODIGO), quantidade: 1, copias: f.copias_fixo, dados_adicionais: '' })) };
}

async function registrosDoDocumento(req, f) {
	const { resumo, avisos } = await produtos.conferirDocumento(req, f.origem, f.documento);
	const itens = await lerGradesDocumentos(req, f.origem, [f.documento]);
	if (!itens.length) avisos.push(`${produtos.NOME_DOC[f.origem]} ${f.documento} não tem grades.`);
	return {
		truncado: false, avisos, resumo,
		registros: itens.map((i) => ({
			codigo: numero(i.GRADE), quantidade: Number(i.QUANTIDADE) || 0, copias: copiasDaLinha(f, i.QUANTIDADE), dados_adicionais: '', doc: { ...i, ORIGEM: f.origem },
		})),
	};
}

/** Grades do cadastro (filtros) ou de um documento, com as cópias calculadas e os preços das três tabelas. */
async function listar(req, f) {
	const [ctx, { registros, ...resultado }] = await Promise.all([contexto(req), f.origem === 'CADASTRO' ? registrosDoCadastro(f) : registrosDoDocumento(req, f)]);
	const data = (await carregarLinhas(ctx, registros)).filter((l) => l.grade).map(linhaDaGrid);
	return { data, total: data.length, ...resultado, tabelas: ctx.tabelas };
}

/** Uma grade avulsa (botão Acrescentar grade). */
async function linhaAvulsa(req, registro) {
	const [l] = await carregarLinhas(await contexto(req), [registro]);
	if (!l.grade) throw new ErroMalaDireta('Grade não encontrada.', 404);
	return linhaDaGrid(l);
}

// ------------------------------------------------------------------ geração das etiquetas
/** Linhas para a etiqueta (origem GRADE), na ordem dos registros; grade null quando ela ou o item do documento não existe. */
async function linhasDaEtiqueta(req, registros) {
	const itens = new Map();
	for (const [origem, docs] of documentosPorOrigem(registros)) {
		for (const i of await lerGradesDocumentos(req, origem, docs)) itens.set(chaveItem(origem, i.DOC, i.ITEM, i.GRADE), { ...i, ORIGEM: origem });
	}
	const comDocumento = registros.map((r) => {
		if (!r.documento) return r;
		const doc = itens.get(chaveItem(r.documento.origem, r.documento.id, r.documento.item, r.codigo));
		return doc ? { ...r, doc } : { ...r, codigo: 0 };
	});
	const ctx = await contexto(req);
	return { linhas: await carregarLinhas(ctx, comDocumento), ctx };
}

async function opcoes(req) {
	const [cadastro, ctx] = await Promise.all([produtos.opcoesDoCadastro(), contexto(req)]);
	return { ...cadastro, tabelas: ctx.tabelas };
}

module.exports = { listar, linhaAvulsa, linhasDaEtiqueta, opcoes };
