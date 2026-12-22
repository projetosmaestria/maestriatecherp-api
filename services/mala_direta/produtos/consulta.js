/*
 * Mala direta de produtos: leitura no banco. A listagem da tela e a geração das etiquetas montam as linhas pelo mesmo
 * caminho (carregarLinhas): o produto, a unidade, o preço da tabela, a série/lote, a referência, o local no setor e,
 * quando a linha veio de um documento, os dados do documento e do item. Na geração tudo é lido de novo pelos códigos
 * (preço, tabela do documento etc. nunca vêm da tela).
 *
 * Setores e tabelas de preço do usuário: as mesmas regras das telas de estoque (controllers/compra/planilha_estoque.js):
 * setores liberados ao colaborador nas empresas liberadas; tabelas do vendedor (supervisor: todas) e a padrão dele.
 * Tabela diferente da padrão exige a 017.36 (Alterar Tabela de Preços), como o botão da tabela no desktop.
 */
const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');
const unidades = require('../../estoque/unidades');
const { ErroMalaDireta, limpo } = require('../comum');
const regras = require('./regras');

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const numero = (v) => Number(v) || 0;
const planilha = () => require('../../../controllers/compra/planilha_estoque');

const PERMISSAO_TABELA = { codigo: '017.36', caminho: 'Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço &gt; Marcar Alterar Tabela de Preços (017.36)' };
// Unidade de fator 1 na quantidade e no valor (a unidade base do desktop)
const FATOR_UM = (a) => `(ABS(IFNULL(NULLIF(${a}.FATOR_QTDE, 0), 1) - 1) < 0.0000001 AND ABS(IFNULL(NULLIF(${a}.FATOR_VAL, 0), 1) - 1) < 0.0000001)`;
const dt = (col) => `IF(${col} IS NULL OR ${col} < '1900-01-02', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const hojeIso = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ contexto do usuário
/** Índice dos indexados (parametros.INDICE; 0 vale 1), setores e tabelas liberados, setor padrão e a 017.36. */
async function contexto(req) {
	const [par, setores, tabelas, vend, podeTrocarTabela] = await Promise.all([
		consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`).catch(() => []),
		planilha().setoresLiberados(req, 0),
		planilha().tabelasDoUsuario(req),
		consultar(`SELECT SETOR FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: numero(req.userId) }).catch(() => []),
		helper.verificarPermissao(PERMISSAO_TABELA.codigo, req.userId),
	]);
	const doVendedor = numero(vend[0] && vend[0].SETOR);
	return {
		indice: numero(par[0] && par[0].INDICE) || 1,
		setores,
		tabelas,
		// Setor do local do produto sem escolha: o do cadastro do colaborador (como o desktop), se liberado
		setorPadrao: setores.some((s) => s.codigo === doVendedor) ? doVendedor : 0,
		podeTrocarTabela,
		hoje: hojeIso(),
	};
}

/** Setor escolhido (precisa estar liberado) ou o padrão do colaborador. */
function setorDoLocal(ctx, setor) {
	if (!setor) return ctx.setorPadrao;
	if (!ctx.setores.some((s) => s.codigo === setor)) throw new ErroMalaDireta('Você não tem acesso ao setor escolhido.', 403);
	return setor;
}

/** Tabela de uma linha sem documento: a escolhida (liberada; outra que não a padrão exige 017.36) ou a padrão. */
function tabelaLivre(ctx, tabela) {
	const escolhida = tabela || ctx.tabelas.padrao;
	if (!ctx.tabelas.tabelas.some((t) => t.codigo === escolhida)) throw new ErroMalaDireta(`A tabela de preços ${escolhida} não está liberada para você.`, 403);
	if (escolhida !== ctx.tabelas.padrao && !ctx.podeTrocarTabela) {
		throw new ErroMalaDireta(`Você não tem permissão para usar outra tabela de preços.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${PERMISSAO_TABELA.caminho}</small>`, 403, { permissao: PERMISSAO_TABELA.codigo });
	}
	return escolhida;
}

// ------------------------------------------------------------------ documentos
const NOME_DOC = { ORCAMENTO: 'Orçamento', PEDIDO: 'Pedido', FATURAMENTO: 'Faturamento', LOTE_MONTAGEM: 'Lote de montagem' };
const SITUACAO = { EA: 'em aberto', RE: 'reaberto', BM: 'bloqueado', AI: 'em análise', AP: 'aprovado', FI: 'faturado', FP: 'faturado parcial', CA: 'cancelado', PE: 'perdido' };

/**
 * Itens de documentos (um tipo por vez) com os dados do documento em cada linha. `docs` = códigos; `condFilial` = a
 * condição das empresas liberadas já montada para a coluna da filial.
 */
async function lerItensDocumentos(req, origem, docs) {
	if (!docs.length) return [];
	const cliente = (a) => `${a}.CODIGO CLI_CODIGO, ${a}.NOME CLI_NOME, ${a}.CIDADE CLI_CIDADE, ${a}.ESTADO CLI_UF`;
	if (origem === 'ORCAMENTO' || origem === 'PEDIDO') {
		return consultar(`SELECT PO.ORCAMENTO DOC, PO.SEQUENCIA ITEM, PO.PRODUTO, PO.QUANTIDADE, TRIM(PO.UNIDADE) UNIDADE, PO.TABELA, PO.LIG_PROD_REFERENCIA REFERENCIA,
				PO.COMPLEMENTO, O.FILIAL, O.CODIGO NUMERO, O.CODIGO PEDIDO, ${cliente('C')}, TR.RAZAO_SOCIAL TRANSP, TP.TIPO TIPO_PEDIDO, 0 LOTE_MONTAGEM
			FROM ${PRI()}.pro_orca PO
			JOIN ${PRI()}.cad_orca O ON O.CODIGO = PO.ORCAMENTO
			LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE
			LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = O.TRANSPORTADORA AND O.TRANSPORTADORA > 0
			LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = O.TIPO_PEDIDO AND O.TIPO_PEDIDO > 0
			WHERE PO.ORCAMENTO IN (:docs) AND PO.PRODUTO > 0${await filiais.condicao(req, 'O.FILIAL')}
			ORDER BY PO.ORCAMENTO, PO.SEQUENCIA, PO.CODIGO`, { docs });
	}
	if (origem === 'FATURAMENTO') {
		// Destinatário cliente ou fornecedor (CLI_FOR = 'F'); tabela do item ou, sem ela, a padrão (zero aqui)
		const dest = (c, f) => `IF(N.CLI_FOR = 'F', ${f}, ${c})`;
		return consultar(`SELECT M.CHAVE_MVTO DOC, M.ITEM, M.PRODUTO, M.QUANTIDADE, TRIM(M.UNIDADE) UNIDADE, M.COD_TABELA TABELA, M.LIG_PROD_REFERENCIA REFERENCIA,
				M.COMPLEMENTO, N.FILIAL, N.NUMERO_NF NUMERO, N.PEDIDO, N.CODIGO_CLI_FOR CLI_CODIGO, ${dest('C.NOME', 'F.RAZAO_SOCIAL')} CLI_NOME,
				${dest('C.CIDADE', 'F.CIDADE')} CLI_CIDADE, ${dest('C.ESTADO', 'F.ESTADO')} CLI_UF, TR.RAZAO_SOCIAL TRANSP, TP.TIPO TIPO_PEDIDO, 0 LOTE_MONTAGEM
			FROM ${PRI()}.mvto_produtos M
			JOIN ${PRI()}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
			LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR <> 'F'
			LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
			LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0
			LEFT JOIN ${PRI()}.cad_orca O ON O.CODIGO = N.PEDIDO AND N.PEDIDO > 0
			LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = O.TIPO_PEDIDO AND O.TIPO_PEDIDO > 0
			WHERE M.TIPO = 'F' AND M.CHAVE_MVTO IN (:docs) AND M.PRODUTO > 0${await filiais.condicao(req, 'N.FILIAL')}
			ORDER BY M.CHAVE_MVTO, M.ITEM, M.CODIGO`, { docs });
	}
	// Lote de montagem: cada item tem o pedido dele (cliente, transportadora e a tabela do pedido)
	return consultar(`SELECT PL.LOTE DOC, PL.ITEM, PL.PRODUTO, PL.QTDE QUANTIDADE, '' UNIDADE, CO.TABELA_PRECO_ID TABELA, PL.LIG_PROD_REFERENCIA REFERENCIA,
			PL.OBSERVACAO COMPLEMENTO, CO.FILIAL, PL.LOTE NUMERO, PL.PEDIDO, ${cliente('C')}, TR.RAZAO_SOCIAL TRANSP, TP.TIPO TIPO_PEDIDO, PL.LOTE LOTE_MONTAGEM
		FROM ${PRI()}.pro_lote PL
		LEFT JOIN ${PRI()}.cad_orca CO ON CO.CODIGO = PL.PEDIDO
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = CO.CLIENTE
		LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = CO.TRANSPORTADORA AND CO.TRANSPORTADORA > 0
		LEFT JOIN ${PUB()}.tipos_pedidos TP ON TP.CODIGO = CO.TIPO_PEDIDO AND CO.TIPO_PEDIDO > 0
		WHERE PL.LOTE IN (:docs) AND PL.PRODUTO > 0${await filiais.condicao(req, 'COALESCE(CO.FILIAL, 0)')}
		ORDER BY PL.LOTE, PL.ITEM, PL.CODIGO`, { docs });
}

/** Confere o documento da listagem (existe, empresa liberada, situação, nota de saída) e devolve o resumo e os avisos. */
async function conferirDocumento(req, origem, doc) {
	const nome = NOME_DOC[origem];
	const naoAchou = () => new ErroMalaDireta(`${nome} ${doc} não encontrado (ou de empresa não liberada para você).`, 404);
	const avisos = [];
	if (origem === 'ORCAMENTO' || origem === 'PEDIDO') {
		const [o] = await consultar(`SELECT O.CODIGO, O.SITUACAO, O.CLIENTE, C.NOME FROM ${PRI()}.cad_orca O LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE
			WHERE O.CODIGO = :doc${await filiais.condicao(req, 'O.FILIAL')}`, { doc });
		if (!o) throw naoAchou();
		const aceitas = regras.SITUACOES_DOCUMENTO[origem];
		if (!aceitas.includes(o.SITUACAO)) {
			throw new ErroMalaDireta(`${nome} ${doc} está ${SITUACAO[o.SITUACAO] || `na situação ${o.SITUACAO}`}: aqui entram só ${origem === 'ORCAMENTO' ? 'orçamentos' : 'pedidos'} ${aceitas.map((s) => SITUACAO[s]).join(', ')}.`);
		}
		return { resumo: `${nome} ${doc} · cliente ${o.CLIENTE} - ${limpo(o.NOME)}`, avisos };
	}
	if (origem === 'FATURAMENTO') {
		const [n] = await consultar(`SELECT N.CODIGO, N.NUMERO_NF, N.CANCELADA, S.SERIE, T.ENT_SAI FROM ${PRI()}.cad_nf N
			LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			WHERE N.CODIGO = :doc${await filiais.condicao(req, 'N.FILIAL')}`, { doc });
		if (!n) throw naoAchou();
		if (n.ENT_SAI === 'E') throw new ErroMalaDireta(`O faturamento ${doc} é uma nota de entrada: aqui entram só as notas de saída.`);
		if (n.CANCELADA === 'S') avisos.push(`O faturamento ${doc} está cancelado.`);
		return { resumo: `Faturamento ${doc} · nota ${limpo(n.SERIE) ? `${limpo(n.SERIE)}-` : ''}${String(numero(n.NUMERO_NF)).padStart(6, '0')}`, avisos };
	}
	const [l] = await consultar(`SELECT L.CODIGO, ${dt('L.DATA_ABERTURA')} ABERTURA, ${dt('L.DATA_FECHAMENTO')} FECHAMENTO FROM ${PRI()}.cad_lote L WHERE L.CODIGO = :doc`, { doc });
	if (!l) throw naoAchou();
	const br = (d) => (d ? d.split('-').reverse().join('/') : '');
	return { resumo: `Lote de montagem ${doc} · aberto em ${br(l.ABERTURA) || '—'}${l.FECHAMENTO ? ` · finalizado em ${br(l.FECHAMENTO)}` : ''}`, avisos };
}

// ------------------------------------------------------------------ linhas (produto + unidade + preço + extras)
async function lerProdutos(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`SELECT P.CODIGO, P.DESCRICAO, P.DESCR_REDUZ, P.NUM_FABRICANTE, P.NUM_ORIGINAL, P.OUTRO_COD,
			TRIM(CONVERT(P.APLICACAO USING latin1)) APLICACAO, P.INDEXADO, P.ATIVO, P.CONTR_LOTE_SERIE, P.VOLUMES, P.CUSTO_MEDIO, P.ULT_CUSTO,
			P.GRUPO, G.NOME GRUPO_NOME, SG.DESCRICAO SUBGRUPO_NOME, MA.DESCRICAO MARCA_NOME, CL.NCM,
			IF(P.GRADE > 0, CONCAT(P.GRADE, '/', IFNULL(GR.DESCRICAO, '')), '') GRADE
		FROM ${PUB()}.cad_prod P
		LEFT JOIN ${PUB()}.cad_pgru G ON G.CODIGO = P.GRUPO
		LEFT JOIN ${PUB()}.subgrupos SG ON SG.CODIGO = P.SUBGRUPO AND SG.COD_GRUPO = P.GRUPO AND P.SUBGRUPO > 0
		LEFT JOIN ${PUB()}.cad_pmar MA ON MA.CODIGO = P.MARCA AND P.MARCA > 0
		LEFT JOIN ${PUB()}.class_fiscal CL ON CL.CODIGO = P.CLASS_FISCAL AND P.CLASS_FISCAL > 0
		LEFT JOIN ${PUB()}.grades GR ON GR.CODIGO = P.GRADE AND P.GRADE > 0
		WHERE P.CODIGO IN (:produtos)`, { produtos });
	return new Map(linhas.map((l) => [numero(l.CODIGO), l]));
}

/** Unidades dos produtos (a base primeiro: fator 1, depois a ordem do cadastro). */
async function lerUnidades(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`SELECT U.CODIGO, U.PRODUTO, TRIM(U.SIGLA) SIGLA, U.CODIGO_BARRAS, U.FRACIONAVEL, ${FATOR_UM('U')} BASE
		FROM ${PUB()}.unid_prod U WHERE U.PRODUTO IN (:produtos) ORDER BY U.PRODUTO, BASE DESC, U.ITEM, U.CODIGO`, { produtos });
	const mapa = new Map();
	for (const u of linhas) {
		const p = numero(u.PRODUTO);
		if (!mapa.has(p)) mapa.set(p, []);
		mapa.get(p).push(u);
	}
	return mapa;
}

/** Preços dos produtos nas tabelas (todas as referências; a escolha da linha fica em precoDaLinha). */
async function lerPrecos(produtos, tabelas) {
	if (!produtos.length || !tabelas.length) return new Map();
	const linhas = await consultar(`SELECT PT.PRODUTO, PT.TABELA, IFNULL(PT.LIG_PROD_REFERENCIA, 0) REFERENCIA, PT.PRECO, PT.PROMOCAO, ${dt('PT.VALID_PROM')} VALIDADE, PT.PRECO_MINIMO
		FROM ${PUB()}.prod_tabprecos PT WHERE PT.PRODUTO IN (:produtos) AND PT.TABELA IN (:tabelas) ORDER BY PT.CODIGO`, { produtos, tabelas });
	const mapa = new Map();
	for (const l of linhas) {
		const chave = `${numero(l.PRODUTO)}:${numero(l.TABELA)}`;
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push(l);
	}
	return mapa;
}

/** Preço da referência (cad_prod_referencia) quando a tabela tem; senão o do produto (referência 0); senão o primeiro. */
function precoDaLinha(precos, referencia) {
	if (!precos || !precos.length) return null;
	return precos.find((p) => numero(p.REFERENCIA) === referencia && referencia) || precos.find((p) => !numero(p.REFERENCIA)) || precos[0];
}

async function lerPorCodigo(sql, codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultar(sql, { codigos });
	return new Map(linhas.map((l) => [numero(l.CODIGO), l]));
}

async function lerLocais(produtos, setor) {
	if (!produtos.length || !setor) return new Map();
	const linhas = await consultar(`SELECT PS.PRODUTO, TRIM(PS.LOCAL_PRODUTO) LOCAL_PRODUTO FROM ${PRI()}.prod_setor PS
		WHERE PS.PRODUTO IN (:produtos) AND PS.SETOR = :setor AND IFNULL(PS.LIG_COD_REFERENCIA, 0) = 0 AND TRIM(IFNULL(PS.LOCAL_PRODUTO, '')) <> ''`, { produtos, setor });
	return new Map(linhas.map((l) => [numero(l.PRODUTO), l.LOCAL_PRODUTO]));
}

const unicos = (lista) => [...new Set(lista.filter(Boolean))];

/**
 * Linhas completas a partir dos registros normalizados (regras.registroDaGeracao, sem o `documento` já resolvido em
 * `doc`): [{ registro, produto, unidade, preco, tabela, lote, referencia, local, doc }]. Produto inexistente = produto null.
 */
async function carregarLinhas(ctx, registros, setorLocal) {
	const produtos = unicos(registros.map((r) => r.produto));
	const tabelas = unicos(registros.map((r) => r.tabela));
	const [prods, unids, precos, lotes, refs, locais, nomesTabelas] = await Promise.all([
		lerProdutos(produtos),
		lerUnidades(produtos),
		lerPrecos(produtos, tabelas),
		lerPorCodigo(`SELECT LS.CODIGO, LS.PRODUTO, TRIM(LS.LOTE) LOTE, TRIM(LS.SERIE) SERIE, ${dt('LS.DATA_VALID')} VALIDADE, ${dt('LS.DATA_FABRIC')} FABRICACAO,
				LS.FORNECEDOR, TRIM(F.RAZAO_SOCIAL) FORNECEDOR_NOME
			FROM ${PUB()}.lotes_series LS LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = LS.FORNECEDOR AND LS.FORNECEDOR > 0
			WHERE LS.CODIGO IN (:codigos)`, unicos(registros.map((r) => r.lote))),
		lerPorCodigo(`SELECT COD_PROD_REFERENCIA CODIGO, LIG_COD_PRODUTO PRODUTO, TRIM(REFERENCIA) REFERENCIA, TRIM(COD_BARRAS) COD_BARRAS FROM ${PUB()}.cad_prod_referencia WHERE COD_PROD_REFERENCIA IN (:codigos)`, unicos(registros.map((r) => r.referencia))),
		lerLocais(produtos, setorLocal),
		lerPorCodigo(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO FROM ${PUB()}.tab_precos WHERE CODIGO IN (:codigos)`, tabelas),
	]);
	return registros.map((r) => {
		const produto = prods.get(r.produto) || null;
		const lista = unids.get(r.produto) || [];
		const unidade = (r.unidade && lista.find((u) => u.SIGLA.toUpperCase() === r.unidade)) || lista[0] || null;
		// Série/lote e referência só valem se forem do mesmo produto
		const lote = lotes.get(r.lote);
		const ref = refs.get(r.referencia);
		return {
			registro: r, produto, unidade,
			preco: precoDaLinha(precos.get(`${r.produto}:${r.tabela}`), r.referencia),
			tabela: { codigo: r.tabela, descricao: (nomesTabelas.get(r.tabela) || {}).DESCRICAO || '' },
			lote: lote && numero(lote.PRODUTO) === r.produto ? lote : null,
			referencia: ref && numero(ref.PRODUTO) === r.produto ? ref : null,
			local: locais.get(r.produto) || '',
			doc: r.doc || null,
		};
	});
}

/** Valores de preço da linha (com o índice dos indexados). */
function precos(l, ctx) {
	const idx = (v) => regras.indexar(v, l.produto && l.produto.INDEXADO, ctx.indice);
	const p = l.preco || {};
	const preco = idx(p.PRECO);
	const promocao = idx(p.PROMOCAO);
	return { preco, promocao, validade: p.VALIDADE || '', minimo: idx(p.PRECO_MINIMO), vigente: regras.precoVigente({ preco, promocao, validade: p.VALIDADE }, ctx.hoje), custo_medio: idx(l.produto && l.produto.CUSTO_MEDIO), ultimo_custo: idx(l.produto && l.produto.ULT_CUSTO) };
}

/** Texto da série/lote: "lote / série" (só o que existir). */
const textoLote = (lote) => (lote ? [limpo(lote.LOTE), limpo(lote.SERIE)].filter(Boolean).join(' / ') : '');

// ------------------------------------------------------------------ listagem da tela
async function idsDoCadastro(f, ctx, setorLocal) {
	const { sql, replacements } = regras.condicoesCadastro(f);
	const ordenaLocal = f.ordem === 'LOCAL';
	const local = ordenaLocal ? `, IFNULL((SELECT TRIM(PS.LOCAL_PRODUTO) FROM ${PRI()}.prod_setor PS WHERE PS.PRODUTO = P.CODIGO AND PS.SETOR = :setor_local
		AND IFNULL(PS.LIG_COD_REFERENCIA, 0) = 0 AND TRIM(IFNULL(PS.LOCAL_PRODUTO, '')) <> '' LIMIT 1), '') LOCAL_PRODUTO` : '';
	let estoque = '';
	const r = { ...replacements, setor_local: setorLocal || -1 };
	if (f.copias === 'ESTOQUE_ATUAL' || f.copias === 'ESTOQUE_GERAL') {
		// Estoque atual: setores do estoque atual (EST_ATUAL = 'X'); geral: todos os liberados; com setor escolhido, só ele
		const setores = f.setor ? [f.setor] : ctx.setores.filter((s) => f.copias === 'ESTOQUE_GERAL' || s.compoe_atual).map((s) => s.codigo);
		r.setores_estoque = setores.length ? setores : [-1];
		estoque = `, (SELECT SUM(${unidades.sql.saldoBase('PS', 'UPS')}) FROM ${PRI()}.prod_setor PS LEFT JOIN ${PUB()}.unid_prod UPS ON UPS.CODIGO = PS.ID_UNID_PROD
			WHERE PS.PRODUTO = P.CODIGO AND PS.SETOR IN (:setores_estoque) AND IFNULL(PS.LIG_COD_REFERENCIA, 0) = 0)
			/ IFNULL((SELECT NULLIF(US.FATOR_QTDE, 0) FROM ${PUB()}.unid_prod US WHERE US.PRODUTO = P.CODIGO AND US.PADR_SAI = 'S' LIMIT 1), 1) ESTOQUE`;
	}
	const linhas = await consultar(`SELECT P.CODIGO${local}${estoque} FROM ${PUB()}.cad_prod P
		WHERE ${sql}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${regras.MAX_LISTAGEM + 1}`, r);
	return linhas.map((l) => ({ produto: numero(l.CODIGO), estoque: l.ESTOQUE === undefined ? null : Number(l.ESTOQUE) || 0 }));
}

/** Estoque real (fórmula do sistema, uma conta por produto) no setor escolhido. */
async function estoqueReal(produtos, setor, ctx) {
	const setorSvc = require('../../compras/setor');
	const filial = (ctx.setores.find((s) => s.codigo === setor) || {}).filial || 0;
	const saida = new Map();
	for (const p of produtos) saida.set(p, Number(await setorSvc.getEstoqueReal(p, setor, filial, 'S')) || 0);
	return saida;
}

/** Linha do banco → linha da grid (o que a etiqueta imprime e o que volta na geração). */
function linhaDaGrid(l, ctx, extra = {}) {
	const p = l.produto;
	const v = precos(l, ctx);
	const doc = l.doc;
	return {
		chave: extra.chave,
		id: l.registro.produto,
		codigo: l.registro.produto,
		descricao: limpo(l.referencia && limpo(l.referencia.REFERENCIA) ? `${limpo(p.DESCRICAO)} / ${limpo(l.referencia.REFERENCIA)}` : p.DESCRICAO),
		codigo_barras: limpo(p.NUM_FABRICANTE),
		referencia: limpo(p.NUM_ORIGINAL),
		grade: limpo(p.GRADE),
		unidade: l.unidade ? l.unidade.SIGLA : '',
		tabela: l.tabela.codigo,
		tabela_nome: l.tabela.descricao,
		preco: v.preco, promocao: v.promocao, validade_promocao: v.validade, preco_vigente: v.vigente,
		local: l.local,
		estoque: extra.estoque ?? null,
		quantidade: l.registro.quantidade,
		copias: l.registro.copias,
		ativo: p.ATIVO === 'S' ? 'S' : 'N',
		controla_lote: p.CONTR_LOTE_SERIE === 'S' ? 'S' : 'N',
		lote: l.lote ? { id: numero(l.lote.CODIGO), texto: textoLote(l.lote) } : null,
		referencia_produto: l.referencia ? { id: numero(l.referencia.CODIGO), texto: limpo(l.referencia.REFERENCIA) } : null,
		complemento: doc ? limpo(doc.COMPLEMENTO) : '',
		documento: doc ? { origem: doc.ORIGEM, id: numero(doc.DOC), item: numero(doc.ITEM), numero: numero(doc.NUMERO) } : null,
	};
}

/**
 * Listagem da tela: os produtos do cadastro (filtros) ou os itens do documento, com as cópias calculadas. Linhas com
 * zero cópias ficam de fora (como o desktop; avisa quantas). A tela edita cópias, quantidade e dados adicionais e manda
 * as marcadas para POST /etiquetas/gerar (origem PRODUTO).
 */
async function listar(req, f) {
	const ctx = await contexto(req);
	const setorLocal = setorDoLocal(ctx, f.setor);
	const avisos = [];
	let base;
	let resumo = '';
	let tabela = null;
	if (f.origem === 'CADASTRO') {
		tabela = tabelaLivre(ctx, f.tabela);
		const ids = await idsDoCadastro(f, ctx, setorLocal);
		if (ids.length > regras.MAX_LISTAGEM) avisos.push(`Mais de ${regras.MAX_LISTAGEM.toLocaleString('pt-BR')} produtos: só os primeiros foram listados. Refine os filtros.`);
		const lista = ids.slice(0, regras.MAX_LISTAGEM);
		if (f.copias === 'ESTOQUE_REAL') {
			if (lista.length > regras.MAX_ESTOQUE_REAL) {
				throw new ErroMalaDireta(`O filtro trouxe ${lista.length.toLocaleString('pt-BR')} produtos; as cópias pelo estoque real são calculadas para até ${regras.MAX_ESTOQUE_REAL} por vez. Refine os filtros.`);
			}
			const reais = await estoqueReal(lista.map((x) => x.produto), f.setor, ctx);
			lista.forEach((x) => { x.estoque = reais.get(x.produto); });
		}
		base = lista.map((x) => ({
			registro: { produto: x.produto, tabela, quantidade: 1, copias: regras.copiasDaLinha(f.copias, { estoque: x.estoque, fixo: f.copias_fixo }), unidade: '', lote: 0, referencia: 0, dados_adicionais: '' },
			estoque: x.estoque, chave: `p${x.produto}`,
		}));
	} else {
		const doc = await conferirDocumento(req, f.origem, f.documento);
		resumo = doc.resumo;
		avisos.push(...doc.avisos);
		const itens = await lerItensDocumentos(req, f.origem, [f.documento]);
		if (!itens.length) avisos.push(`${NOME_DOC[f.origem]} ${f.documento} não tem produtos${f.origem === 'LOTE_MONTAGEM' ? ' de empresa liberada para você' : ''}.`);
		base = itens.map((i) => ({
			registro: {
				produto: numero(i.PRODUTO), tabela: numero(i.TABELA) || ctx.tabelas.padrao, quantidade: Number(i.QUANTIDADE) || 0,
				copias: regras.copiasDaLinha(f.copias, { quantidade: i.QUANTIDADE, fixo: f.copias_fixo }), unidade: String(i.UNIDADE || '').toUpperCase(),
				lote: 0, referencia: numero(i.REFERENCIA), dados_adicionais: '', doc: { ...i, ORIGEM: f.origem },
			},
			estoque: null, chave: `d${f.documento}-${numero(i.ITEM)}`,
		}));
	}
	const semCopia = base.filter((b) => b.registro.copias <= 0).length;
	if (semCopia) avisos.push(`${semCopia} produto${semCopia === 1 ? ' ficou' : 's ficaram'} de fora por ter${semCopia === 1 ? '' : 'em'} zero cópias${f.copias.startsWith('ESTOQUE') ? ' (sem estoque)' : ''}.`);
	const comCopia = base.filter((b) => b.registro.copias > 0);
	const linhas = await carregarLinhas(ctx, comCopia.map((b) => b.registro), setorLocal);
	const data = linhas.map((l, i) => (l.produto ? linhaDaGrid(l, ctx, comCopia[i]) : null)).filter(Boolean);
	return { data, total: data.length, truncado: avisos.some((a) => a.startsWith('Mais de')), avisos, resumo, setor: setorLocal, tabela };
}

/** Uma linha avulsa (botão Acrescentar produto): produto, unidade, tabela, série/lote, referência, quantidade e cópias. */
async function linhaAvulsa(req, r, setor) {
	const ctx = await contexto(req);
	const setorLocal = setorDoLocal(ctx, setor);
	const registro = { ...r, tabela: tabelaLivre(ctx, r.tabela), doc: null };
	const [l] = await carregarLinhas(ctx, [registro], setorLocal);
	if (!l.produto) throw new ErroMalaDireta('Produto não encontrado.', 404);
	if (r.lote && !l.lote) throw new ErroMalaDireta('A série/lote escolhida não é deste produto.');
	if (l.produto.CONTR_LOTE_SERIE !== 'S' && r.lote) throw new ErroMalaDireta('Este produto não controla série/lote.');
	return linhaDaGrid(l, ctx, { chave: `a${r.produto}-${r.unidade || ''}-${r.tabela || ''}-${r.lote || ''}-${r.referencia || ''}` });
}

/** Opções de um produto para a linha avulsa: unidades, séries/lotes ativos (se controla) e referências. */
async function opcoesDoProduto(produto) {
	const [p] = await consultar(`SELECT CODIGO, DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!p) throw new ErroMalaDireta('Produto não encontrado.', 404);
	const [unids, lotes, refs] = await Promise.all([
		lerUnidades([produto]),
		p.CONTR_LOTE_SERIE === 'S'
			? consultar(`SELECT CODIGO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, ${dt('DATA_VALID')} VALIDADE FROM ${PUB()}.lotes_series
				WHERE PRODUTO = :produto AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY DATA_VALID IS NULL, DATA_VALID, CODIGO LIMIT 500`, { produto })
			: [],
		consultar(`SELECT COD_PROD_REFERENCIA CODIGO, TRIM(REFERENCIA) REFERENCIA FROM ${PUB()}.cad_prod_referencia WHERE LIG_COD_PRODUTO = :produto ORDER BY REFERENCIA LIMIT 500`, { produto }),
	]);
	return {
		produto: numero(p.CODIGO), descricao: limpo(p.DESCRICAO), controla_lote: p.CONTR_LOTE_SERIE === 'S' ? 'S' : 'N',
		unidades: (unids.get(produto) || []).map((u) => ({ sigla: u.SIGLA, base: Number(u.BASE) === 1, fracionavel: u.FRACIONAVEL !== 'N' })),
		lotes: lotes.map((l) => ({ id: numero(l.CODIGO), texto: textoLote(l), validade: l.VALIDADE })),
		referencias: refs.map((r) => ({ id: numero(r.CODIGO), texto: limpo(r.REFERENCIA) })).filter((r) => r.texto),
	};
}

// ------------------------------------------------------------------ geração das etiquetas
/**
 * Linhas para a etiqueta (origem PRODUTO), na ordem dos registros. Linha de documento: o item é lido de novo (tabela,
 * unidade, referência e complemento do documento); sem documento, a tabela passa pelas mesmas regras da tela.
 * Devolve { linhas, ctx } com linha.produto = null quando o produto (ou o item do documento) não foi encontrado.
 */
async function linhasDaEtiqueta(req, registros, { setor } = {}) {
	const ctx = await contexto(req);
	const setorLocal = setor && ctx.setores.some((s) => s.codigo === Number(setor)) ? Number(setor) : ctx.setorPadrao;
	const porTipo = {};
	registros.filter((r) => r.documento && r.documento.id).forEach((r) => {
		(porTipo[r.documento.origem] = porTipo[r.documento.origem] || new Set()).add(r.documento.id);
	});
	const itens = new Map();
	for (const [origem, docs] of Object.entries(porTipo)) {
		for (const i of await lerItensDocumentos(req, origem, [...docs])) itens.set(`${origem}:${numero(i.DOC)}:${numero(i.ITEM)}`, { ...i, ORIGEM: origem });
	}
	const ausentes = new Set();
	const resolvidos = registros.map((r, n) => {
		if (!r.documento) return { ...r, tabela: tabelaLivre(ctx, r.tabela), doc: null };
		const i = itens.get(`${r.documento.origem}:${r.documento.id}:${r.documento.item}`);
		if (!i || numero(i.PRODUTO) !== r.produto) { ausentes.add(n); return { ...r, doc: null }; }
		return { ...r, tabela: numero(i.TABELA) || ctx.tabelas.padrao, unidade: String(i.UNIDADE || '').toUpperCase() || r.unidade, referencia: numero(i.REFERENCIA), doc: i };
	});
	const linhas = await carregarLinhas(ctx, resolvidos, setorLocal);
	ausentes.forEach((n) => { linhas[n].produto = null; });
	return { linhas, ctx };
}

// ------------------------------------------------------------------ opções da tela
/** Grupos com os subgrupos e marcas: os filtros do cadastro comuns a produtos, grades e séries/lotes. */
async function opcoesDoCadastro() {
	const [grupos, subgrupos, marcas] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUB()}.cad_pgru WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT CODIGO codigo, COD_GRUPO grupo, TRIM(DESCRICAO) nome FROM ${PUB()}.subgrupos WHERE CODIGO > 0 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`),
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.cad_pmar WHERE CODIGO > 0 ORDER BY DESCRICAO`),
	]);
	return {
		grupos: grupos.map((g) => ({ ...g, subgrupos: subgrupos.filter((s) => numero(s.grupo) === numero(g.codigo)).map(({ grupo, ...s }) => s) })),
		marcas,
	};
}

/** Setores liberados e ativos no formato da tela. */
const setoresDaTela = (ctx) => ctx.setores.filter((s) => s.ativo).map(({ codigo, nome, empresa, compoe_atual }) => ({ codigo, nome, empresa, compoe_atual }));

async function opcoes(req) {
	const [ctx, cadastro, grades] = await Promise.all([
		contexto(req),
		opcoesDoCadastro(),
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.grades WHERE CODIGO > 0 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO LIMIT 3000`),
	]);
	return {
		...cadastro, grades,
		setores: setoresDaTela(ctx),
		setor_padrao: ctx.setorPadrao,
		tabelas: ctx.tabelas.tabelas, tabela_padrao: ctx.tabelas.padrao, pode_trocar_tabela: ctx.podeTrocarTabela,
	};
}

module.exports = {
	contexto, listar, linhaAvulsa, opcoesDoProduto, linhasDaEtiqueta, opcoes, precos, textoLote,
	// usadas também pelas malas diretas de grades e de séries/lotes
	conferirDocumento, lerItensDocumentos, carregarLinhas, opcoesDoCadastro, setoresDaTela,
	// internos (testes)
	precoDaLinha, setorDoLocal, tabelaLivre, PERMISSAO_TABELA, NOME_DOC,
};
