const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('./movimento');
const lotesEstoque = require('./lotes');
const unidades = require('./unidades');
const { ErroEstoque } = require('./erro');

/*
 * BALANÇO DE INVENTÁRIO (Compra e Estoque > Estoque > Balanços; desktop VENDAS/BALANCOS.pas, form_cadastro/u_cadastroBalanco.pas
 * e VENDAS/Digit.pas). Decisões aprovadas em 09/12/2026 (api/docs/balanco/01_levantamento.md).
 *
 * Tabelas (banco principal, as mesmas do desktop):
 *   balancos              cabeçalho: SITUACAO A (aberto) / E (encerrado) / R (falha, só do desktop); SETOR obrigatório no
 *                         SAX Web; MARCA, GRUPO e SUBGRUPO nulos = todos (as colunas têm chave estrangeira); LIG_ID_CORRETOR
 *   itens_balanco         foto do estoque por produto e setor, na unidade da linha do setor (prod_setor.ID_UNID_PROD):
 *                         ESTOQUE (foto; no encerramento, o saldo de antes do ajuste), CUSTO (custo médio × índice no
 *                         indexado), DIGIT (contagem), REDIGIT (recontagem; no encerramento, a quantidade que valeu),
 *                         QUANTIDADE_SEPARADA_PEDIDO (separado em pedidos e ainda não faturado)
 *   lotes_series_balanco  lotes contados: DIG_REDIG D (contagem) / R (recontagem), QTDE na unidade do setor, ESTOQUE (foto)
 *   balanco_colaboradores quem participa da contagem
 *   corretor_estoque      o desktop exige um corretor por balanço: o SAX Web cria um (TIPO_CORRECAO Z, LIG_BALANCO) com os
 *                         mesmos filtros e a lista de produtos (corretor_produtos), encerra junto e apaga ao excluir
 *
 * Regras:
 *   - abertura: setor ativo de empresa liberada; grupo, subgrupo e marca opcionais ou uma lista de produtos; entram os
 *     produtos ativos do setor e os inativos com saldo, fora os que já estão em outro balanço aberto do setor; não pode
 *     haver outro balanço aberto com o mesmo setor, grupo, subgrupo e marca (desktop);
 *   - contagem (089) grava DIGIT e recontagem (090) grava REDIGIT, somando ou substituindo, na unidade escolhida
 *     convertida para a unidade do setor; produto com lote/série conta por lote (a soma dos lotes é a quantidade);
 *   - quantidade que vale no encerramento: a recontagem quando há (REDIGIT ≠ 0), senão a contagem; produto não contado
 *     fica com saldo zero; produto sem lote soma o separado em pedidos ainda não faturados do setor e da empresa
 *     (pedidos marcados em "Separação do pedido completo", pedido_separado, como o desktop);
 *   - encerramento numa transação, pela rotina única de estoque: movimento TIPO B (CHAVE_MVTO = nº do balanço, ITEM
 *     sequencial) só nos itens com diferença; lotes por movimentos de entrada e de saída dos lotes que mudaram;
 *   - estorno: desfaz os movimentos B pela rotina (estornar), só no último balanço encerrado do setor e só se ele foi
 *     encerrado pelo SAX Web (o do desktop gravava o saldo direto, sem movimento que o desfaça); o balanço volta a A;
 *   - exclusão: só balanço aberto.
 */

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const igual = (a, b) => Math.abs(numero(a) - numero(b)) < 0.0000001;
const texto = (v) => String(v ?? '').trim();
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const TIPO_MVTO = 'B';
const MAX_ITENS_ABERTURA = 50000;

class ErroBalanco extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

function ambiente(transaction) {
	if (!transaction || !transaction.sequelize) throw new Error('O balanço exige uma transação.');
	const seq = transaction.sequelize;
	const prefixo = bancoEmpresa.prefixo();
	return {
		transaction,
		PRI: `\`${prefixo}_principal\``,
		PUB: `\`${prefixo}_publico\``,
		q: (sql, replacements = {}) => seq.query(sql, { replacements, type: QueryTypes.SELECT, transaction }),
		exec: (sql, replacements = {}) => seq.query(sql, { replacements, transaction }),
		inserir: async (sql, replacements = {}) => {
			const [id] = await seq.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
			return id;
		},
	};
}

function agoraLocal() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { dia: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

/* ------------------------------------------------------------------ regras puras (testadas sem banco) */

/** Quantidade que vale no encerramento: a recontagem quando há, senão a contagem. */
function quantidadeFinal(item) {
	return igual(item.redigit ?? item.REDIGIT, 0) ? arred(item.digit ?? item.DIGIT) : arred(item.redigit ?? item.REDIGIT);
}

/** Converte a quantidade da unidade escolhida (fator fu) para a unidade da linha do setor (fator fs). */
function paraUnidadeSetor(quantidade, fatorUnidade, fatorSetor) {
	const fu = numero(fatorUnidade) || 1;
	const fs = numero(fatorSetor) || 1;
	return arred((numero(quantidade) * fu) / fs);
}

/** Nova quantidade do item depois de um lançamento (somar ou substituir); nunca negativa. */
function aplicarLancamento(atual, quantidade, modo) {
	const novo = modo === 'substituir' ? arred(quantidade) : arred(numero(atual) + numero(quantidade));
	if (novo < -0.0000001) throw new ErroBalanco(422, `A quantidade do produto ficaria negativa (${qtd(novo)}): confira o lançamento.`);
	return Math.max(0, novo);
}

/** Chave de um lote contado (código do lote/série ou texto do lote e da série). */
const chaveLote = (l) => (numero(l.lote_serie) ? `id:${numero(l.lote_serie)}` : `t:${texto(l.lote).toLowerCase()}|${texto(l.serie).toLowerCase()}`);

/** Junta os lotes de um lançamento aos já contados (somar) ou os troca (substituir). */
function aplicarLotes(atuais, novos, modo) {
	const mapa = new Map();
	if (modo !== 'substituir') for (const l of atuais || []) mapa.set(chaveLote(l), { ...l, quantidade: arred(l.quantidade) });
	for (const l of novos || []) {
		const k = chaveLote(l);
		const antes = mapa.get(k);
		const quantidade = arred((antes ? antes.quantidade : 0) + numero(l.quantidade));
		if (quantidade < -0.0000001) throw new ErroBalanco(422, `O lote ${[l.lote, l.serie].filter(Boolean).join(' / ') || l.lote_serie} ficaria com quantidade negativa.`);
		mapa.set(k, { ...(antes || {}), ...l, quantidade: Math.max(0, quantidade) });
	}
	return [...mapa.values()].filter((l) => l.quantidade > 0.0000001);
}

/**
 * Diferenças por lote entre o saldo atual dos lotes no setor e o contado (que é o saldo final).
 * atuais: [{ lote_serie, estoque }]; contados: [{ lote_serie, lote, serie, validade, fabricacao, quantidade }]
 * Devolve { entradas: [{ ...lote, quantidade }], saidas: [{ lote_serie, quantidade }] } (quantidades positivas).
 */
function diferencasLotes(atuais, contados) {
	const entradas = [];
	const saidas = [];
	const porId = new Map((atuais || []).map((a) => [numero(a.lote_serie), arred(a.estoque)]));
	const vistos = new Set();
	for (const c of contados || []) {
		const id = numero(c.lote_serie);
		const atual = id ? numero(porId.get(id)) : 0;
		if (id) vistos.add(id);
		const d = arred(numero(c.quantidade) - atual);
		if (d > 0.0000001) entradas.push(id ? { loteSerie: id, quantidade: d } : { lote: texto(c.lote), serie: texto(c.serie), validade: c.validade || null, fabricacao: c.fabricacao || null, quantidade: d });
		else if (d < -0.0000001) saidas.push({ loteSerie: id, quantidade: -d });
	}
	for (const [id, saldo] of porId) {
		if (!vistos.has(id) && saldo > 0.0000001) saidas.push({ loteSerie: id, quantidade: saldo });
		// Lote com saldo negativo no setor e não contado: volta a zero por entrada
		if (!vistos.has(id) && saldo < -0.0000001) entradas.push({ loteSerie: id, quantidade: -saldo });
	}
	return { entradas, saidas };
}

/* ------------------------------------------------------------------ leitura */

async function lerBalanco(amb, codigo, trava = '') {
	const [b] = await amb.q(`SELECT b.CODIGO codigo, b.SITUACAO situacao, b.SETOR setor, b.GRUPO grupo, b.SUBGRUPO subgrupo, b.MARCA marca,
			DATE_FORMAT(b.DATA_ABERT, '%Y-%m-%d') data_abertura, TIME_FORMAT(b.HORA_ABERT, '%H:%i:%s') hora_abertura,
			IF(b.DATA_ENCER > '1900-01-01', DATE_FORMAT(b.DATA_ENCER, '%Y-%m-%d'), NULL) data_encerramento, TIME_FORMAT(b.HORA_ENCER, '%H:%i:%s') hora_encerramento,
			b.LIG_ID_CORRETOR corretor, s.FILIAL filial, TRIM(s.NOME) setor_nome
		FROM ${amb.PRI}.balancos b LEFT JOIN ${amb.PRI}.setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO = :codigo ${trava}`, { codigo: numero(codigo) });
	return b || null;
}

/** Unidade da linha do setor (sigla, fator) de cada produto; sem linha, a unidade padrão de entrada. */
async function unidadesDoSetor(amb, setor, produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const linhas = await amb.q(`SELECT ps.PRODUTO produto, ps.ID_UNID_PROD id, TRIM(u.SIGLA) sigla, u.ITEM item, u.FATOR_QTDE fator, u.FATOR_VAL fator_val, u.FRACIONAVEL fracionavel
		FROM ${amb.PRI}.prod_setor ps LEFT JOIN ${amb.PUB}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
		WHERE ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0 AND ps.PRODUTO IN (:produtos)`, { setor, produtos });
	for (const l of linhas) if (l.sigla) mapa.set(numero(l.produto), { id: numero(l.id), sigla: l.sigla, item: numero(l.item), fator: numero(l.fator) || 1, fator_val: numero(l.fator_val) || 1, fracionavel: l.fracionavel || 'S' });
	const faltam = produtos.filter((p) => !mapa.has(numero(p)));
	if (faltam.length) {
		const ent = await amb.q(`SELECT PRODUTO produto, CODIGO id, TRIM(SIGLA) sigla, ITEM item, FATOR_QTDE fator, FATOR_VAL fator_val, FRACIONAVEL fracionavel
			FROM ${amb.PUB}.unid_prod WHERE PRODUTO IN (:faltam) AND PADR_ENT = 'S' ORDER BY ITEM`, { faltam });
		for (const u of ent) if (!mapa.has(numero(u.produto))) mapa.set(numero(u.produto), { id: numero(u.id), sigla: u.sigla || 'UND', item: numero(u.item), fator: numero(u.fator) || 1, fator_val: numero(u.fator_val) || 1, fracionavel: u.fracionavel || 'S' });
	}
	for (const p of produtos) if (!mapa.has(numero(p))) mapa.set(numero(p), { id: 0, sigla: 'UND', item: 0, fator: 1, fator_val: 1, fracionavel: 'S' });
	return mapa;
}

/**
 * Separado em pedidos ainda não faturados, por produto, na unidade base (desktop u_cadastroBalanco: pedido_separado +
 * cad_orca + pro_orca). Correções: só a quantidade ainda não movimentada (QUANTIDADE − QTDE_MOV, × fator) dos pedidos
 * aprovados ou faturados em parte (AI/AP/FP, sem devolução TIPO 5), do setor do balanço (ou sem setor, da mesma empresa);
 * o desktop somava a quantidade inteira dos pedidos de qualquer setor e empresa.
 */
async function separadoBase(amb, { setor, filial, produtos }) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const linhas = await amb.q(`SELECT po.PRODUTO produto,
			SUM(GREATEST(po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0), 0) * IF(po.FATOR_QTDE > 0, po.FATOR_QTDE, 1)) base
		FROM ${amb.PRI}.pedido_separado ps
		JOIN ${amb.PRI}.cad_orca co ON co.CODIGO = ps.PEDIDO_ID
		JOIN ${amb.PRI}.pro_orca po ON po.ORCAMENTO = co.CODIGO
		WHERE co.SITUACAO IN ('AI', 'AP', 'FP') AND co.TIPO <> '5' AND po.PRODUTO IN (:produtos)
			AND (co.SETOR = :setor OR (IFNULL(co.SETOR, 0) = 0 AND co.FILIAL = :filial))
		GROUP BY po.PRODUTO`, { setor, filial: numero(filial), produtos }).catch((erro) => {
		// Banco sem a tabela da separação de pedido completo: nada separado
		if ((erro.parent || erro.original || erro).code === 'ER_NO_SUCH_TABLE') return [];
		throw erro;
	});
	for (const l of linhas) mapa.set(numero(l.produto), arred(l.base));
	return mapa;
}

async function lotesContados(amb, balanco, produtos = null) {
	const filtro = produtos ? ' AND l.PRODUTO IN (:produtos)' : '';
	const linhas = await amb.q(`SELECT l.PRODUTO produto, l.DIG_REDIG etapa, l.LOTE_SERIE lote_serie, TRIM(l.LOTE) lote, TRIM(l.SERIE) serie,
			IF(l.DATA_VALID > '1900-01-01', DATE_FORMAT(l.DATA_VALID, '%Y-%m-%d'), NULL) validade,
			IF(l.DATA_FABRIC > '1900-01-01', DATE_FORMAT(l.DATA_FABRIC, '%Y-%m-%d'), NULL) fabricacao, l.ESTOQUE estoque, l.QTDE quantidade, l.SETOR setor
		FROM ${amb.PRI}.lotes_series_balanco l WHERE l.BALANCO = :balanco${filtro} ORDER BY l.PRODUTO, l.CODIGO`, { balanco, produtos });
	const mapa = new Map();
	for (const l of linhas) {
		const k = `${numero(l.produto)}|${l.etapa}`;
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({ lote_serie: numero(l.lote_serie), lote: l.lote || '', serie: l.serie || '', validade: l.validade, fabricacao: l.fabricacao, estoque: arred(l.estoque), quantidade: arred(l.quantidade) });
	}
	return mapa;
}

/* ------------------------------------------------------------------ abertura */

function condicaoFiltros({ grupo, subgrupo, marca, produtos }, repl) {
	const partes = [];
	if (produtos && produtos.length) { partes.push('ps.PRODUTO IN (:produtos)'); repl.produtos = produtos; }
	else {
		if (grupo) { partes.push('p.GRUPO = :grupo'); repl.grupo = grupo; }
		if (subgrupo) { partes.push('p.SUBGRUPO = :subgrupo'); repl.subgrupo = subgrupo; }
		if (marca) { partes.push('p.MARCA = :marca'); repl.marca = marca; }
	}
	return partes.length ? ` AND ${partes.join(' AND ')}` : '';
}

/** Produtos que entram na foto: linhas do setor, ativos ou inativos com saldo, fora dos que estão em outro balanço aberto. */
async function produtosDaFoto(amb, filtros, { contar = false } = {}) {
	const repl = { setor: filtros.setor };
	const cond = condicaoFiltros(filtros, repl);
	const sql = `FROM ${amb.PRI}.prod_setor ps JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = ps.PRODUTO
		WHERE ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0 AND (IFNULL(p.ATIVO, 'S') <> 'N' OR ps.ESTOQUE <> 0)${cond}
			AND NOT EXISTS (SELECT 1 FROM ${amb.PRI}.itens_balanco i JOIN ${amb.PRI}.balancos b ON b.CODIGO = i.BALANCO
				WHERE b.SITUACAO = 'A' AND i.PRODUTO = ps.PRODUTO AND i.SETOR = ps.SETOR)`;
	if (contar) {
		const [c] = await amb.q(`SELECT COUNT(DISTINCT ps.PRODUTO) total, SUM(IFNULL(p.ATIVO, 'S') = 'N') inativos ${sql}`, repl);
		const [fora] = await amb.q(`SELECT COUNT(DISTINCT ps.PRODUTO) total FROM ${amb.PRI}.prod_setor ps JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = ps.PRODUTO
			JOIN ${amb.PRI}.itens_balanco i ON i.PRODUTO = ps.PRODUTO AND i.SETOR = ps.SETOR JOIN ${amb.PRI}.balancos b ON b.CODIGO = i.BALANCO AND b.SITUACAO = 'A'
			WHERE ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0${cond}`, repl);
		return { total: numero(c && c.total), inativos: numero(c && c.inativos), em_outro_balanco: numero(fora && fora.total) };
	}
	return amb.q(`SELECT ps.PRODUTO produto, ps.ESTOQUE estoque, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado,
			IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote ${sql} GROUP BY ps.PRODUTO ORDER BY ps.PRODUTO`, repl);
}

/** Outro balanço aberto com o mesmo setor, grupo, subgrupo e marca (desktop u_cadastroBalanco:194-209). */
async function balancoIgualAberto(amb, { setor, grupo, subgrupo, marca }) {
	const [b] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.balancos WHERE SITUACAO = 'A' AND SETOR = :setor
		AND IFNULL(GRUPO, 0) = :grupo AND IFNULL(SUBGRUPO, 0) = :subgrupo AND IFNULL(MARCA, 0) = :marca LIMIT 1`,
	{ setor, grupo: numero(grupo), subgrupo: numero(subgrupo), marca: numero(marca) });
	return b ? numero(b.CODIGO) : null;
}

/** Prévia da abertura: quantos produtos entram e os impedimentos (sem gravar). */
async function previaAbertura(filtros, { transaction }) {
	const amb = ambiente(transaction);
	const contagem = await produtosDaFoto(amb, filtros, { contar: true });
	const igualAberto = filtros.produtos && filtros.produtos.length ? null : await balancoIgualAberto(amb, filtros);
	return { ...contagem, balanco_igual_aberto: igualAberto };
}

/**
 * Abre o balanço: cabeçalho, corretor ligado, foto dos itens e dos lotes. Tudo na transação recebida.
 * dados: { setor, filial, grupo, subgrupo, marca, produtos, previsao: { data, hora }, colaboradores, usuario, indice, observacao }
 */
async function abrir(dados, { transaction }) {
	const amb = ambiente(transaction);
	const setor = numero(dados.setor);
	// Trava o setor: duas aberturas ao mesmo tempo no mesmo setor não pegam os mesmos produtos
	await amb.q(`SELECT CODIGO FROM ${amb.PRI}.setores WHERE CODIGO = :setor FOR UPDATE`, { setor });
	const temLista = !!(dados.produtos && dados.produtos.length);
	if (!temLista) {
		const igual = await balancoIgualAberto(amb, dados);
		if (igual) throw new ErroBalanco(409, `Já existe o balanço nº ${igual} aberto para este setor com o mesmo grupo, subgrupo e marca: encerre ou exclua esse balanço antes de abrir outro.`, { balanco: igual });
	}
	const itens = await produtosDaFoto(amb, dados);
	if (!itens.length) throw new ErroBalanco(422, 'Nenhum produto entra neste balanço: o setor não tem produtos ativos (ou inativos com saldo) com esses filtros, ou todos já estão em outro balanço aberto.');
	if (itens.length > MAX_ITENS_ABERTURA) throw new ErroBalanco(422, `O balanço teria ${itens.length} produtos: o limite é ${MAX_ITENS_ABERTURA}. Divida por grupo ou marca.`);

	const agora = agoraLocal();
	const previsao = dados.previsao || {};
	const codigo = await amb.inserir(`INSERT INTO ${amb.PRI}.balancos (DATA_ABERT, HORA_ABERT, MARCA, GRUPO, SUBGRUPO, SETOR, SITUACAO,
			DATA_PREVISTA_ENCERRAMENTO, HORA_PREVISTA_ENCERRAMENTO)
		VALUES (:dia, :hora, :marca, :grupo, :subgrupo, :setor, 'A', :prevData, :prevHora)`, {
		dia: agora.dia, hora: agora.hora, setor,
		marca: temLista ? null : (numero(dados.marca) || null), grupo: temLista ? null : (numero(dados.grupo) || null), subgrupo: temLista ? null : (numero(dados.subgrupo) || null),
		prevData: previsao.data || '0000-00-00', prevHora: previsao.hora || '00:00:00',
	});

	// Corretor ligado (o desktop exige um para abrir e o usa nos relatórios)
	const corretor = await amb.inserir(`INSERT INTO ${amb.PRI}.corretor_estoque (DATA_ABERT, HORA_ABERT, SITUACAO, FILTRO_PRODUTO, FILTRO_GRUPO, FILTRO_SETOR,
			FILTRO_BALANCO, TIPO_CORRECAO, OBSERVACAO, RESPONSAVEL, LIG_BALANCO, FILTRO_SUBGRUPO, FILTRO_MARCA)
		VALUES (:dia, :hora, 'A', 0, :grupo, :setor, 0, 'Z', :obs, :responsavel, :balanco, :subgrupo, :marca)`, {
		dia: agora.dia, hora: agora.hora, setor, balanco: codigo, responsavel: numero(dados.usuario),
		grupo: temLista ? 0 : numero(dados.grupo), subgrupo: temLista ? 0 : numero(dados.subgrupo), marca: temLista ? 0 : numero(dados.marca),
		obs: `MaestriaTech: balanço ${codigo}${dados.observacao ? ` - ${texto(dados.observacao)}` : ''}`.slice(0, 255),
	});
	if (temLista) {
		for (const p of itens) await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.corretor_produtos (LIG_ID_CORRETOR, PRODUTO) VALUES (:corretor, :produto)`, { corretor, produto: numero(p.produto) });
	}
	await amb.exec(`UPDATE ${amb.PRI}.balancos SET LIG_ID_CORRETOR = :corretor WHERE CODIGO = :codigo`, { corretor, codigo });

	const separados = await separadoBase(amb, { setor, filial: dados.filial, produtos: itens.map((i) => numero(i.produto)) });
	const unids = await unidadesDoSetor(amb, setor, itens.map((i) => numero(i.produto)));
	const indice = numero(dados.indice);
	for (let i = 0; i < itens.length; i += 500) {
		const lote = itens.slice(i, i + 500);
		const valores = [];
		const repl = { balanco: codigo, setor };
		lote.forEach((p, n) => {
			const custo = unidades.custoDoMovimento(p, { indice });
			const fator = unids.get(numero(p.produto)).fator;
			repl[`p${n}`] = numero(p.produto);
			repl[`e${n}`] = arred(p.estoque);
			repl[`c${n}`] = custo.custoMedio;
			repl[`s${n}`] = p.controla_lote === 'S' ? 0 : arred(numero(separados.get(numero(p.produto))) / (fator || 1));
			valores.push(`(:balanco, :p${n}, :setor, :e${n}, :c${n}, 0, 0, :s${n})`);
		});
		await amb.exec(`INSERT INTO ${amb.PRI}.itens_balanco (BALANCO, PRODUTO, SETOR, ESTOQUE, CUSTO, DIGIT, REDIGIT, QUANTIDADE_SEPARADA_PEDIDO) VALUES ${valores.join(', ')}`, repl);
	}
	// Foto dos lotes com saldo no setor (contagem com quantidade zero, como o desktop)
	await lotesEstoque.balanco.foto(amb, { balanco: codigo, setor });

	for (const c of [...new Set((dados.colaboradores || []).map(numero).filter(Boolean))]) {
		await amb.exec(`INSERT INTO ${amb.PRI}.balanco_colaboradores (BALANCO_ID, COLABORADOR_ID) VALUES (:balanco, :c)`, { balanco: codigo, c });
	}
	return { codigo, corretor, itens: itens.length };
}

/* ------------------------------------------------------------------ contagem */

/** Item do balanço aberto travado para o lançamento (ou erro). */
async function itemParaContar(amb, balanco, produto) {
	const b = await lerBalanco(amb, balanco, 'LOCK IN SHARE MODE');
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	if (b.situacao !== 'A') throw new ErroBalanco(409, `O balanço ${balanco} não está aberto: a contagem só pode ser lançada em balanço aberto.`);
	const [i] = await amb.q(`SELECT i.CODIGO codigo, i.PRODUTO produto, i.SETOR setor, i.ESTOQUE estoque, i.DIGIT digit, i.REDIGIT redigit,
			TRIM(p.DESCRICAO) descricao, IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote
		FROM ${amb.PRI}.itens_balanco i LEFT JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = i.PRODUTO
		WHERE i.BALANCO = :balanco AND i.PRODUTO = :produto FOR UPDATE`, { balanco: b.codigo, produto });
	return { balanco: b, item: i || null };
}

/**
 * Inclui no balanço aberto um produto que ficou de fora da foto (ex.: achado na prateleira), se ele cabe nos filtros do
 * balanço e não está em outro balanço aberto do setor. Devolve o item.
 */
async function incluirProduto(amb, b, produto, { indice = 0 } = {}) {
	const [p] = await amb.q(`SELECT CODIGO, GRUPO, SUBGRUPO, MARCA, CUSTO_MEDIO custo_medio, ULT_CUSTO ult_custo, INDEXADO indexado, IF(CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote,
			TRIM(DESCRICAO) descricao FROM ${amb.PUB}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!p) throw new ErroBalanco(422, `O produto ${produto} não existe.`);
	const fora = [];
	if (numero(b.grupo) && numero(p.GRUPO) !== numero(b.grupo)) fora.push('grupo');
	if (numero(b.subgrupo) && numero(p.SUBGRUPO) !== numero(b.subgrupo)) fora.push('subgrupo');
	if (numero(b.marca) && numero(p.MARCA) !== numero(b.marca)) fora.push('marca');
	if (fora.length) throw new ErroBalanco(422, `O produto ${produto} - ${p.descricao} não é do ${fora.join(', ')} deste balanço e não pode ser incluído nele.`);
	const [outro] = await amb.q(`SELECT b.CODIGO FROM ${amb.PRI}.itens_balanco i JOIN ${amb.PRI}.balancos b ON b.CODIGO = i.BALANCO
		WHERE b.SITUACAO = 'A' AND i.PRODUTO = :produto AND i.SETOR = :setor AND b.CODIGO <> :balanco LIMIT 1`, { produto, setor: b.setor, balanco: b.codigo });
	if (outro) throw new ErroBalanco(409, `O produto ${produto} - ${p.descricao} já está no balanço aberto nº ${outro.CODIGO} deste setor.`);
	const [ps] = await amb.q(`SELECT ESTOQUE FROM ${amb.PRI}.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor AND LIG_COD_REFERENCIA = 0`, { produto, setor: b.setor });
	const custo = unidades.custoDoMovimento(p, { indice });
	await amb.exec(`INSERT INTO ${amb.PRI}.itens_balanco (BALANCO, PRODUTO, SETOR, ESTOQUE, CUSTO, DIGIT, REDIGIT, QUANTIDADE_SEPARADA_PEDIDO)
		VALUES (:balanco, :produto, :setor, :estoque, :custo, 0, 0, 0)`, { balanco: b.codigo, produto, setor: b.setor, estoque: arred(ps && ps.ESTOQUE), custo: custo.custoMedio });
	const corretor = numero(b.corretor);
	if (corretor) {
		const [tem] = await amb.q(`SELECT COUNT(*) n FROM ${amb.PRI}.corretor_produtos WHERE LIG_ID_CORRETOR = :corretor`, { corretor });
		if (numero(tem && tem.n)) await amb.exec(`INSERT IGNORE INTO ${amb.PRI}.corretor_produtos (LIG_ID_CORRETOR, PRODUTO) VALUES (:corretor, :produto)`, { corretor, produto });
	}
	const [i] = await amb.q(`SELECT i.CODIGO codigo, i.PRODUTO produto, i.SETOR setor, i.ESTOQUE estoque, i.DIGIT digit, i.REDIGIT redigit, :descricao descricao, :controla controla_lote
		FROM ${amb.PRI}.itens_balanco i WHERE i.BALANCO = :balanco AND i.PRODUTO = :produto FOR UPDATE`, { balanco: b.codigo, produto, descricao: p.descricao, controla: p.controla_lote });
	return i;
}

/** Resolve o código do lote/série pelo texto (mesmo produto), sem criar: lotes novos são criados no encerramento. */
async function resolverLotes(amb, produto, lotes) {
	const saida = [];
	for (const l of lotes) {
		let id = numero(l.lote_serie || l.loteSerie || l.lote_serie_id);
		let r = null;
		if (id) [r] = await amb.q(`SELECT CODIGO, PRODUTO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, IF(DATA_VALID > '1900-01-01', DATE_FORMAT(DATA_VALID, '%Y-%m-%d'), NULL) validade FROM ${amb.PUB}.lotes_series WHERE CODIGO = :id`, { id });
		else if (texto(l.lote) || texto(l.serie)) {
			[r] = await amb.q(`SELECT CODIGO, PRODUTO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, IF(DATA_VALID > '1900-01-01', DATE_FORMAT(DATA_VALID, '%Y-%m-%d'), NULL) validade FROM ${amb.PUB}.lotes_series
				WHERE PRODUTO = :produto AND LOWER(TRIM(IFNULL(LOTE, ''))) = :lote AND LOWER(TRIM(IFNULL(SERIE, ''))) = :serie LIMIT 1`,
			{ produto, lote: texto(l.lote).toLowerCase(), serie: texto(l.serie).toLowerCase() });
		}
		if (id && !r) throw new ErroBalanco(422, `O lote/série ${id} não existe.`);
		if (r && numero(r.PRODUTO) !== numero(produto)) throw new ErroBalanco(422, `O lote/série ${[r.LOTE, r.SERIE].filter(Boolean).join(' / ')} é do produto ${r.PRODUTO}, não deste.`);
		if (!r && !texto(l.lote) && !texto(l.serie)) throw new ErroBalanco(422, 'Informe o lote ou a série de cada linha dos lotes.');
		id = r ? numero(r.CODIGO) : 0;
		saida.push({
			lote_serie: id, lote: r ? r.LOTE || '' : texto(l.lote), serie: r ? r.SERIE || '' : texto(l.serie),
			validade: r ? r.validade : (l.validade || null), fabricacao: l.fabricacao || null, quantidade: numero(l.quantidade),
		});
	}
	return saida;
}

async function gravarLotesContados(amb, dados) {
	return lotesEstoque.balanco.gravarContados(amb, dados);
}

/**
 * Lança uma contagem ou recontagem. l = { produto, etapa: 'contagem' | 'recontagem', modo: 'somar' | 'substituir',
 * quantidade (na unidade escolhida), unidade: { fator, sigla, fracionavel }, casas, lotes, incluir, indice }.
 * Devolve { item, antes, depois, incluido }.
 */
async function lancar(balanco, l, { transaction }) {
	const amb = ambiente(transaction);
	const produto = numero(l.produto);
	let { balanco: b, item } = await itemParaContar(amb, numero(balanco), produto);
	let incluido = false;
	if (!item) {
		if (!l.incluir) {
			throw new ErroBalanco(404, `O produto ${produto} não está neste balanço.`, { fora_do_balanco: true, produto });
		}
		item = await incluirProduto(amb, b, produto, { indice: l.indice });
		incluido = true;
	}
	const unidadeSetor = (await unidadesDoSetor(amb, b.setor, [produto])).get(produto);
	const modo = l.modo === 'substituir' ? 'substituir' : 'somar';
	const quantidade = numero(l.quantidade);
	if (!Number.isFinite(quantidade) || (modo === 'somar' && igual(quantidade, 0)) || (modo === 'substituir' && quantidade < 0)) {
		throw new ErroBalanco(422, modo === 'somar' ? 'Informe a quantidade contada (diferente de zero).' : 'A quantidade não pode ser negativa.');
	}
	const unidade = l.unidade || unidadeSetor;
	const msg = unidades.conferirQuantidade({ quantidade: Math.abs(quantidade), unidade: { sigla: unidade.sigla, fracionavel: unidade.fracionavel }, casas: l.casas ?? 7 });
	if (msg) throw new ErroBalanco(422, msg);
	const coluna = l.etapa === 'recontagem' ? 'REDIGIT' : 'DIGIT';
	const atual = l.etapa === 'recontagem' ? item.redigit : item.digit;
	const qSetor = paraUnidadeSetor(quantidade, unidade.fator, unidadeSetor.fator);
	let depois;
	if (item.controla_lote === 'S') {
		const lista = Array.isArray(l.lotes) ? l.lotes : [];
		if (!lista.length && !(modo === 'substituir' && igual(quantidade, 0))) {
			throw new ErroBalanco(422, `O produto ${produto} - ${item.descricao} controla lote/série: informe os lotes da quantidade contada.`, { lotes_necessarios: true });
		}
		const soma = arred(lista.reduce((s, x) => s + numero(x.quantidade), 0));
		if (!igual(soma, quantidade)) throw new ErroBalanco(422, `A soma dos lotes (${qtd(soma)}) é diferente da quantidade contada (${qtd(quantidade)}).`);
		const resolvidos = (await resolverLotes(amb, produto, lista)).map((x) => ({ ...x, quantidade: paraUnidadeSetor(x.quantidade, unidade.fator, unidadeSetor.fator) }));
		const etapa = l.etapa === 'recontagem' ? 'R' : 'D';
		const atuais = (await lotesContados(amb, b.codigo, [produto])).get(`${produto}|${etapa}`) || [];
		const novos = aplicarLotes(atuais.filter((x) => x.quantidade > 0), resolvidos, modo);
		await gravarLotesContados(amb, { balanco: b.codigo, setor: item.setor, produto, etapa: l.etapa, lotes: novos });
		depois = arred(novos.reduce((s, x) => s + x.quantidade, 0));
	} else {
		if (Array.isArray(l.lotes) && l.lotes.length) throw new ErroBalanco(422, `O produto ${produto} não controla lote/série: retire os lotes.`);
		depois = aplicarLancamento(atual, qSetor, modo);
	}
	await amb.exec(`UPDATE ${amb.PRI}.itens_balanco SET ${coluna} = :depois WHERE CODIGO = :codigo`, { depois, codigo: item.codigo });
	return { balanco: b, item: { ...item, [coluna.toLowerCase()]: depois }, antes: arred(atual), depois, incluido, unidade: unidadeSetor };
}

/** Zera a contagem (ou a recontagem) de um produto e os lotes dela (desfazer). */
async function zerar(balanco, { produto, etapa }, { transaction }) {
	const amb = ambiente(transaction);
	const { balanco: b, item } = await itemParaContar(amb, numero(balanco), numero(produto));
	if (!item) throw new ErroBalanco(404, `O produto ${produto} não está neste balanço.`);
	const coluna = etapa === 'recontagem' ? 'REDIGIT' : 'DIGIT';
	const antes = etapa === 'recontagem' ? item.redigit : item.digit;
	await amb.exec(`UPDATE ${amb.PRI}.itens_balanco SET ${coluna} = 0 WHERE CODIGO = :codigo`, { codigo: item.codigo });
	await lotesEstoque.balanco.zerarContados(amb, { balanco: b.codigo, produto: item.produto, dr: etapa === 'recontagem' ? 'R' : 'D' });
	return { balanco: b, item, antes: arred(antes) };
}

/**
 * Resolve divergências entre contagem e recontagem: usar = 'contagem' copia a contagem para a recontagem (como o
 * desktop no encerramento) e 'recontagem' copia a recontagem para a contagem. Inclui os lotes.
 */
async function resolverDivergencias(balanco, { produtos, usar }, { transaction }) {
	const amb = ambiente(transaction);
	const b = await lerBalanco(amb, numero(balanco), 'FOR UPDATE');
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	if (b.situacao !== 'A') throw new ErroBalanco(409, `O balanço ${balanco} não está aberto.`);
	const lista = [...new Set((produtos || []).map(numero).filter(Boolean))];
	if (!lista.length) throw new ErroBalanco(422, 'Escolha os produtos.');
	const [de, para] = usar === 'recontagem' ? ['REDIGIT', 'DIGIT'] : ['DIGIT', 'REDIGIT'];
	const [drDe, drPara] = usar === 'recontagem' ? ['R', 'D'] : ['D', 'R'];
	const antes = await amb.q(`SELECT PRODUTO produto, DIGIT digit, REDIGIT redigit FROM ${amb.PRI}.itens_balanco WHERE BALANCO = :balanco AND PRODUTO IN (:lista) FOR UPDATE`, { balanco: b.codigo, lista });
	await amb.exec(`UPDATE ${amb.PRI}.itens_balanco SET ${para} = ${de} WHERE BALANCO = :balanco AND PRODUTO IN (:lista)`, { balanco: b.codigo, lista });
	await lotesEstoque.balanco.copiarContados(amb, { balanco: b.codigo, lista, drDe, drPara });
	return { balanco: b, antes };
}

/* ------------------------------------------------------------------ apuração (prévia e encerramento) */

/**
 * Apura o que o encerramento fará em cada item, com o saldo atual do setor (o desktop também refaz a foto no
 * encerramento). Com trava = true, as linhas de prod_setor ficam travadas até o fim da transação.
 */
async function apurar(amb, b, { trava = false } = {}) {
	const itens = await amb.q(`SELECT i.CODIGO codigo, i.PRODUTO produto, i.SETOR setor, i.ESTOQUE foto, i.CUSTO custo, i.DIGIT digit, i.REDIGIT redigit,
			TRIM(p.DESCRICAO) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, NULLIF(TRIM(p.NUM_FABRICANTE), '') codigo_barras,
			IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado, IFNULL(p.ATIVO, 'S') ativo
		FROM ${amb.PRI}.itens_balanco i LEFT JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = i.PRODUTO
		WHERE i.BALANCO = :balanco ORDER BY i.PRODUTO, i.SETOR`, { balanco: b.codigo });
	const produtos = [...new Set(itens.map((i) => numero(i.produto)))];
	const saldos = new Map();
	if (produtos.length) {
		const linhas = await amb.q(`SELECT PRODUTO produto, SETOR setor, ESTOQUE estoque FROM ${amb.PRI}.prod_setor
			WHERE SETOR = :setor AND LIG_COD_REFERENCIA = 0 AND PRODUTO IN (:produtos) ORDER BY PRODUTO ${trava ? 'FOR UPDATE' : ''}`, { setor: b.setor, produtos });
		for (const l of linhas) saldos.set(numero(l.produto), arred(l.estoque));
	}
	const unids = await unidadesDoSetor(amb, b.setor, produtos);
	const separados = await separadoBase(amb, { setor: b.setor, filial: b.filial, produtos });
	const lotes = await lotesContados(amb, b.codigo);
	const lotesSetor = new Map();
	const comLote = itens.filter((i) => i.controla_lote === 'S').map((i) => numero(i.produto));
	if (comLote.length) {
		const linhas = await amb.q(`SELECT PRODUTO produto, LOTE_SERIE lote_serie, ESTOQUE estoque FROM ${amb.PRI}.lote_serie_setor
			WHERE SETOR = :setor AND PRODUTO IN (:comLote) ${trava ? 'FOR UPDATE' : ''}`, { setor: b.setor, comLote });
		for (const l of linhas) {
			if (!lotesSetor.has(numero(l.produto))) lotesSetor.set(numero(l.produto), []);
			lotesSetor.get(numero(l.produto)).push({ lote_serie: numero(l.lote_serie), estoque: arred(l.estoque) });
		}
	}
	return itens.map((i) => {
		const produto = numero(i.produto);
		const u = unids.get(produto);
		const contado = !igual(i.digit, 0) || !igual(i.redigit, 0) || (lotes.get(`${produto}|D`) || []).some((l) => l.quantidade > 0);
		const final = quantidadeFinal(i);
		const separado = i.controla_lote === 'S' ? 0 : arred(numero(separados.get(produto)) / (u.fator || 1));
		const alvo = arred(final + separado);
		const saldo = numero(saldos.get(produto));
		const r = {
			codigo: numero(i.codigo), produto, setor: numero(i.setor), descricao: i.descricao || `Produto ${produto}`, referencia: i.referencia, codigo_barras: i.codigo_barras,
			ativo: i.ativo, controla_lote: i.controla_lote, unidade: u, foto: arred(i.foto), saldo, digit: arred(i.digit), redigit: arred(i.redigit),
			contado, final, separado, alvo, diferenca: arred(alvo - saldo), custo: arred(i.custo) || unidades.custoDoMovimento(i, {}).custoMedio,
			custo_medio: i.custo_medio, ult_custo: i.ult_custo, indexado: i.indexado,
			divergente: !igual(i.redigit, 0) && !igual(i.digit, i.redigit),
		};
		if (i.controla_lote === 'S') {
			const etapa = igual(i.redigit, 0) ? 'D' : 'R';
			const contados = (lotes.get(`${produto}|${etapa}`) || []).filter((l) => l.quantidade > 0);
			const atuais = lotesSetor.get(produto) || [];
			r.lotes = contados;
			r.lotes_diferencas = diferencasLotes(atuais, contados);
			const somaLotesSetor = arred(atuais.reduce((s, l) => s + l.estoque, 0));
			// prod_setor fora de sincronia com os lotes: o ajuste pelos lotes não chega ao contado
			r.saldo_lotes = somaLotesSetor;
			if (!igual(somaLotesSetor, saldo)) {
				r.aviso_lotes = `O saldo do produto no setor (${qtd(saldo)}) é diferente da soma dos lotes (${qtd(somaLotesSetor)}): o encerramento acerta os lotes e o saldo fica em ${qtd(arred(saldo + final - somaLotesSetor))}. Corrija a diferença pelo Corretor de estoque.`;
			}
			r.diferenca = arred(final - somaLotesSetor);
		}
		return r;
	});
}

/** Resumo da apuração (contadores, valores e listas para a prévia do encerramento). */
function resumir(apurados, { limite = 200 } = {}) {
	const comDiferenca = apurados.filter((a) => !igual(a.diferenca, 0) || (a.lotes_diferencas && (a.lotes_diferencas.entradas.length || a.lotes_diferencas.saidas.length)));
	const naoContados = apurados.filter((a) => !a.contado);
	const zerados = naoContados.filter((a) => !igual(a.saldo, 0));
	const divergentes = apurados.filter((a) => a.divergente);
	const valor = (lista, f) => arred(lista.reduce((s, a) => s + f(a) * numero(a.custo) * (numero(a.unidade && a.unidade.fator) || 1), 0), 2);
	return {
		itens: apurados.length,
		contados: apurados.length - naoContados.length,
		nao_contados: naoContados.length,
		zerados: zerados.length,
		divergentes: divergentes.length,
		com_diferenca: comDiferenca.length,
		entradas: comDiferenca.filter((a) => a.diferenca > 0).length,
		saidas: comDiferenca.filter((a) => a.diferenca < 0).length,
		valor_entradas: valor(comDiferenca.filter((a) => a.diferenca > 0), (a) => a.diferenca),
		valor_saidas: valor(comDiferenca.filter((a) => a.diferenca < 0), (a) => -a.diferenca),
		valor_zerados: valor(zerados, (a) => a.saldo),
		avisos: apurados.filter((a) => a.aviso_lotes).map((a) => `${a.produto} - ${a.descricao}: ${a.aviso_lotes}`),
		lista_diferencas: comDiferenca.slice(0, limite),
		lista_zerados: zerados.slice(0, limite),
		lista_divergentes: divergentes.slice(0, limite),
	};
}

async function previaEncerramento(balanco, { transaction }) {
	const amb = ambiente(transaction);
	const b = await lerBalanco(amb, numero(balanco));
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	if (b.situacao !== 'A') throw new ErroBalanco(409, `O balanço ${balanco} não está aberto.`);
	return { balanco: b, ...resumir(await apurar(amb, b)) };
}

/**
 * Encerra o balanço: movimento B dos itens com diferença pela rotina única, lotes, foto e situação. Recusa com
 * divergências entre contagem e recontagem que não foram resolvidas, salvo aceitar_divergencias (vale a recontagem).
 */
async function encerrar(balanco, { aceitarDivergencias = false, indice = 0, req } = {}, { transaction }) {
	const amb = ambiente(transaction);
	const b = await lerBalanco(amb, numero(balanco), 'FOR UPDATE');
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	if (b.situacao !== 'A') throw new ErroBalanco(409, `O balanço ${balanco} não está aberto: ${b.situacao === 'E' ? 'já foi encerrado' : 'está com falha no encerramento do desktop'}.`);
	const apurados = await apurar(amb, b, { trava: true });
	const resumo = resumir(apurados);
	if (resumo.divergentes && !aceitarDivergencias) {
		throw new ErroBalanco(409, `${resumo.divergentes} produto(s) com a recontagem diferente da contagem: confira a lista de divergências e escolha qual vale, ou confirme que vale a recontagem.`, { divergentes: resumo.lista_divergentes.map((a) => ({ produto: a.produto, descricao: a.descricao, digit: a.digit, redigit: a.redigit })) });
	}
	const agora = agoraLocal();
	const opcoes = { transaction, req, documento: { tipo: 'BALANCO', chave: b.codigo }, observacao: `Balanço ${b.codigo}` };
	let item = 0;
	const movimentos = [];
	for (const a of apurados) {
		const custo = unidades.custoDoMovimento(a, { indice });
		const base = {
			tipo: TIPO_MVTO, chave: b.codigo, produto: a.produto, setor: b.setor, dia: agora.dia, hora: agora.hora,
			fatorQtde: a.unidade.fator || 1, fatorVal: a.unidade.fator_val || 1, unidade: a.unidade.sigla, itemUnid: a.unidade.item,
			custoMedio: custo.custoMedio, ultCusto: custo.ultCusto, ignorarNegativo: true,
			// Quantidade em unidade do setor: o fator do movimento é o da linha, a fórmula aplica sem conversão
		};
		if (a.controla_lote === 'S') {
			const { entradas, saidas } = a.lotes_diferencas;
			const qE = arred(entradas.reduce((s, l) => s + l.quantidade, 0));
			const qS = arred(saidas.reduce((s, l) => s + l.quantidade, 0));
			if (qE > 0) movimentos.push({ ...base, item: ++item, entSai: 'E', quantidade: qE, lotes: entradas, documento: { tipo: 'BALANCO', chave: b.codigo, item } });
			if (qS > 0) movimentos.push({ ...base, item: ++item, entSai: 'S', quantidade: qS, lotes: saidas, documento: { tipo: 'BALANCO', chave: b.codigo, item } });
		} else if (!igual(a.diferenca, 0)) {
			movimentos.push({ ...base, item: ++item, entSai: a.diferenca > 0 ? 'E' : 'S', quantidade: Math.abs(a.diferenca), documento: { tipo: 'BALANCO', chave: b.codigo, item } });
		}
	}
	const gravados = movimentos.length ? await estoque.movimentarVarios(movimentos, opcoes) : [];

	// Foto do encerramento: saldo antes do ajuste, quantidade que valeu e o separado somado
	for (const a of apurados) {
		await amb.exec(`UPDATE ${amb.PRI}.itens_balanco SET ESTOQUE = :saldo, REDIGIT = :final, QUANTIDADE_SEPARADA_PEDIDO = :separado WHERE CODIGO = :codigo`,
			{ saldo: a.saldo, final: a.final, separado: a.separado, codigo: a.codigo });
		if (a.controla_lote === 'S' && igual(a.redigit, 0)) {
			// Lotes que valeram ficam também na recontagem (o desktop lê R nos relatórios)
			await gravarLotesContados(amb, { balanco: b.codigo, setor: b.setor, produto: a.produto, etapa: 'recontagem', lotes: a.lotes });
		}
	}
	await amb.exec(`UPDATE ${amb.PRI}.balancos SET SITUACAO = 'E', DATA_ENCER = :dia, HORA_ENCER = :hora WHERE CODIGO = :codigo`, { ...agora, codigo: b.codigo });
	if (numero(b.corretor)) {
		await amb.exec(`UPDATE ${amb.PRI}.corretor_estoque SET SITUACAO = 'E', DATA_ENCER = :dia, HORA_ENCER = :hora WHERE CODIGO = :corretor AND LIG_BALANCO = :codigo`,
			{ ...agora, corretor: numero(b.corretor), codigo: b.codigo });
	}
	return { balanco: b, resumo, movimentos: gravados.length, encerrado_em: `${agora.dia} ${agora.hora}`, avisos: [...resumo.avisos, ...gravados.flatMap((g) => g.avisos || [])] };
}

/* ------------------------------------------------------------------ estorno e exclusão */

/** Motivo que impede o estorno (ou null). */
async function impedimentoEstorno(amb, b) {
	if (b.situacao !== 'E') return `O balanço ${b.codigo} não está encerrado.`;
	const [depois] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.balancos WHERE SETOR = :setor AND SITUACAO = 'E' AND CODIGO <> :codigo
		AND CONCAT(DATA_ENCER, ' ', HORA_ENCER) > :momento ORDER BY DATA_ENCER DESC LIMIT 1`, { setor: b.setor, codigo: b.codigo, momento: `${b.data_encerramento} ${b.hora_encerramento}` });
	if (depois) return `Só o último balanço encerrado do setor pode ser estornado: o balanço ${depois.CODIGO} foi encerrado depois deste.`;
	const [aberto] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.balancos WHERE SETOR = :setor AND SITUACAO = 'A' AND CODIGO <> :codigo LIMIT 1`, { setor: b.setor, codigo: b.codigo });
	if (aberto) return `Há o balanço ${aberto.CODIGO} aberto neste setor: encerre ou exclua esse balanço antes de estornar.`;
	const prefixo = bancoEmpresa.prefixo();
	const [web] = await amb.q(`SELECT COUNT(*) n FROM \`${prefixo}_xlog\`.log_estoque WHERE DOC_TIPO = 'BALANCO' AND DOC_CHAVE = :chave AND OPERACAO IN ('GRAVAR', 'DEFINIR_SALDO')`, { chave: String(b.codigo) }).catch(() => [{ n: 0 }]);
	const [mvtos] = await amb.q(`SELECT COUNT(*) n FROM ${amb.PRI}.mvto_produtos WHERE TIPO = :tipo AND CHAVE_MVTO = :chave AND ENT_SAI IN ('E', 'S') AND QUANTIDADE <> 0`, { tipo: TIPO_MVTO, chave: b.codigo });
	if (numero(mvtos && mvtos.n) && !numero(web && web.n)) return `O balanço ${b.codigo} foi encerrado pelo MaestriaTech desktop, que grava o saldo direto, sem movimento que o desfaça: o estorno dele só pode ser feito no desktop.`;
	return null;
}

async function estornar(balanco, { req } = {}, { transaction }) {
	const amb = ambiente(transaction);
	const b = await lerBalanco(amb, numero(balanco), 'FOR UPDATE');
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	const motivo = await impedimentoEstorno(amb, b);
	if (motivo) throw new ErroBalanco(409, motivo);
	const mvtos = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.mvto_produtos WHERE TIPO = :tipo AND CHAVE_MVTO = :chave ORDER BY CODIGO`, { tipo: TIPO_MVTO, chave: b.codigo });
	const resultados = mvtos.length ? await estoque.estornarVarios(mvtos.map((m) => numero(m.CODIGO)), { transaction, req, documento: { tipo: 'BALANCO', chave: b.codigo }, observacao: `Estorno do balanço ${b.codigo}` }) : [];
	await amb.exec(`UPDATE ${amb.PRI}.balancos SET SITUACAO = 'A', DATA_ENCER = '0000-00-00', HORA_ENCER = '00:00:00' WHERE CODIGO = :codigo`, { codigo: b.codigo });
	if (numero(b.corretor)) await amb.exec(`UPDATE ${amb.PRI}.corretor_estoque SET SITUACAO = 'A', DATA_ENCER = '0000-00-00', HORA_ENCER = '00:00:00' WHERE CODIGO = :corretor AND LIG_BALANCO = :codigo`, { corretor: numero(b.corretor), codigo: b.codigo });
	return { balanco: b, movimentos: resultados.length };
}

async function excluir(balanco, { transaction }) {
	const amb = ambiente(transaction);
	const b = await lerBalanco(amb, numero(balanco), 'FOR UPDATE');
	if (!b) throw new ErroBalanco(404, `Balanço ${balanco} não encontrado.`);
	if (b.situacao === 'E') throw new ErroBalanco(409, `O balanço ${b.codigo} está encerrado e não pode ser excluído: para desfazê-lo, use Estornar.`);
	const [contados] = await amb.q(`SELECT COUNT(*) itens, SUM(DIGIT <> 0 OR REDIGIT <> 0) contados FROM ${amb.PRI}.itens_balanco WHERE BALANCO = :codigo`, { codigo: b.codigo });
	await lotesEstoque.balanco.apagar(amb, b.codigo);
	await amb.exec(`DELETE FROM ${amb.PRI}.itens_balanco WHERE BALANCO = :codigo`, { codigo: b.codigo });
	await amb.exec(`DELETE FROM ${amb.PRI}.balanco_colaboradores WHERE BALANCO_ID = :codigo`, { codigo: b.codigo });
	if (numero(b.corretor)) {
		const [c] = await amb.q(`SELECT CODIGO, OBSERVACAO FROM ${amb.PRI}.corretor_estoque WHERE CODIGO = :corretor`, { corretor: numero(b.corretor) });
		if (c && String(c.OBSERVACAO || '').startsWith(`MaestriaTech: balanço ${b.codigo}`)) {
			// Corretor criado pelo SAX Web só para este balanço
			await amb.exec(`DELETE FROM ${amb.PRI}.corretor_produtos WHERE LIG_ID_CORRETOR = :corretor`, { corretor: numero(b.corretor) });
			await amb.exec(`DELETE FROM ${amb.PRI}.corretor_estoque WHERE CODIGO = :corretor`, { corretor: numero(b.corretor) });
		} else if (c) {
			await amb.exec(`UPDATE ${amb.PRI}.corretor_estoque SET LIG_BALANCO = 0 WHERE CODIGO = :corretor`, { corretor: numero(b.corretor) });
		}
	}
	await amb.exec(`DELETE FROM ${amb.PRI}.balancos WHERE CODIGO = :codigo`, { codigo: b.codigo });
	return { balanco: b, itens: numero(contados && contados.itens), contados: numero(contados && contados.contados) };
}

module.exports = {
	abrir, previaAbertura, lancar, zerar, resolverDivergencias, apurar, resumir, previaEncerramento, encerrar, estornar, excluir,
	impedimentoEstorno, lerBalanco, unidadesDoSetor, separadoBase, lotesContados, ambiente, ErroBalanco, ErroEstoque,
	_teste: { quantidadeFinal, paraUnidadeSetor, aplicarLancamento, aplicarLotes, diferencasLotes, chaveLote },
};
