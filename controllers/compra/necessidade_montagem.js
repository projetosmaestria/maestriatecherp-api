const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const nm = require('../../services/compras/necessidade_montagem');
const movimentacao = require('./movimentacao_estoque');
const loteMontagem = require('./lote_montagem');
const filtrosMontagem = require('./necessidade_montagem_filtros');
const colunasGrid = require('../../utils/colunas_grid');
const { nomeTipo } = require('../../utils/produto_tipos');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { avaliador } = require('../../utils/filtro_avancado_memoria');

/*
 * Compras e Estoque > Montagem > Necessidades de montagem (SAX Web; desktop VENDAS/NecProducao.pas, permissão 335).
 * Uma linha por item de pedido de venda (pedido × sequência) de produto a montar, com o não faturado, o estoque real no
 * setor do pedido, o que está montando, o mínimo, o que já está em lote para o item e a necessidade. A conta fica em
 * services/compras/necessidade_montagem.js; decisões em docs/necessidade_montagem/.
 *
 *   GET /necessidade_montagem                       lista calculada (335.01): setor, empresa (número | qualquer), cliente,
 *                                                   vendedor, data_pedido_inicial/final, data_cadastro_inicial/final,
 *                                                   situacao (aberto,parcial,orcamento), destacados (S), acabados (S | N),
 *                                                   considerar (S | N), texto, linhas (pedido:sequencia,...), ordem,
 *                                                   offset, limit (-1 = todos), somente_total=1, recalcular=1 (sem cache),
 *                                                   avancado (filtro avançado, JSON) e colunas (grid do usuário)
 *   GET /necessidade_montagem/filtros               campos do filtro avançado e filtros prontos (necessidade_montagem_filtros.js)
 *   GET /necessidade_montagem/opcoes                setores, empresas, fórmula e permissões da tela
 *   GET /necessidade_montagem/item/:pedido/:seq     prévia do item: pedido, conta passo a passo, composição com o estoque de
 *                                                   cada componente no setor e os lotes abertos do produto
 *
 * Gerar o lote e acrescentar a um lote aberto não têm rota própria: a tela abre o formulário do lote já preenchido e
 * grava pelo POST/PUT /lote_montagem (063.02 / 063.03), que aplica a composição do pedido (comp_orca) e as regras do lote.
 *
 * "Criar Montagem" (itens marcados viram um produto montado): controllers/compra/criar_montagem.js.
 *
 * Sem tabela própria: a conta é feita em memória e fica 60 s em cache por usuário e opções da conta, para a paginação,
 * a prévia e a exportação não recalcularem. Visibilidade: pedidos dos setores liberados ao usuário (empresas liberadas
 * e setores vinculados, como a Movimentação de estoque) e das empresas liberadas; pedidos sem setor só sem o filtro de
 * setor (o estoque não entra neles).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Montagem
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Montagem';
const PERMISSAO = {
	consultar: { codigo: '335.01', nome: 'Acessar', item: '335 - Necessidades de montagem' },
	lotes: { codigo: '063.01', nome: 'Consultar', item: '063 - Lotes de montagem' },
	gerar: { codigo: '063.02', nome: 'Novo', item: '063 - Lotes de montagem' },
	alterar: { codigo: '063.03', nome: 'Alterar', item: '063 - Lotes de montagem' },
	relatorio: { codigo: '063.05', nome: 'Relatórios', item: '063 - Lotes de montagem' },
};
const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
async function exigir(req, res, chave, acao) {
	if (await pode(req, chave)) return true;
	res.status(403).json({ message: mensagemPermissao(acao, PERMISSAO[chave]), permissao: PERMISSAO[chave].codigo });
	return false;
}

const SITUACAO_TEXTO = { AI: 'Em aberto', AP: 'Em aberto', FP: 'Faturado parcial', EA: 'Orçamento' };
const { ORDENS } = filtrosMontagem;

/** Filtros da tela. */
function lerFiltros(q = {}) {
	const situacao = String(q.situacao ?? nm.SITUACOES_PADRAO.join(',')).split(',').filter((s) => nm.SITUACOES[s]);
	const empresa = q.empresa === 'qualquer' ? 'qualquer' : inteiro(q.empresa) || '';
	const linhas = String(q.linhas || '').split(',').map((x) => x.split(':').map((n) => inteiro(n))).filter(([p, s]) => p > 0 && s > 0).map(([p, s]) => nm.chave(p, s));
	return {
		setor: inteiro(q.setor), empresa, cliente: inteiro(q.cliente), vendedor: inteiro(q.vendedor),
		data_pedido_inicial: dataIso(q.data_pedido_inicial), data_pedido_final: dataIso(q.data_pedido_final),
		data_cadastro_inicial: dataIso(q.data_cadastro_inicial), data_cadastro_final: dataIso(q.data_cadastro_final),
		situacao: situacao.length ? situacao : nm.SITUACOES_PADRAO.slice(), destacados: q.destacados === 'S',
		acabados: q.acabados !== 'N', considerar: q.considerar !== 'N', texto: String(q.texto || '').trim().slice(0, 100),
		linhas: linhas.length ? new Set(linhas) : null,
		recalcular: q.recalcular === '1',
	};
}

/* ---------------------------------------------------------------- setores e apoio */

/** Setores liberados ao usuário (empresas liberadas e setores vinculados), com nome, empresa e ativo. */
async function setoresDoUsuario(req) {
	const base = await movimentacao.comum.lerFiltros({}, req.userId);
	if (!base.setores.length) return [];
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, IF(s.ATIVO = 'N', 'N', 'S') ativo, s.EST_ATUAL est_atual,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		FROM ${PRI()}.setores s LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO IN (:setores) ORDER BY s.FILIAL, s.NOME`, { setores: base.setores });
	return linhas.map((s) => ({ codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), ativo: s.ativo, estoque_atual: s.est_atual === 'X', empresa: s.empresa || '' }));
}

const SQL_NAO_FATURADO = `IF(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1)`;

/**
 * Itens de pedido que entram na conta (o universo): pedidos de venda que não são devolução, em aberto ou faturados em
 * parte (e os orçamentos, quando escolhidos), itens aprovados (A, C, G, P) com não faturado > 0, dos setores. Sem
 * filtro de setor, também os pedidos sem setor.
 */
async function universo({ setores, comSemSetor, orcamentos, acabados }) {
	const situacoes = [...nm.SITUACOES_RESERVA, ...(orcamentos ? nm.SITUACOES.orcamento : [])];
	const setor = setores.length ? `(O.SETOR IN (:setores)${comSemSetor ? ' OR O.SETOR = 0' : ''})` : (comSemSetor ? 'O.SETOR = 0' : '1 = 0');
	return consultar(`SELECT PO.ORCAMENTO pedido, PO.SEQUENCIA sequencia, PO.PRODUTO produto, TRIM(IFNULL(PO.COMPLEMENTO, '')) complemento,
			${SQL_NAO_FATURADO} nao_faturado, O.SETOR setor, O.FILIAL filial, O.CLIENTE cliente, O.VENDEDOR vendedor, O.SITUACAO situacao,
			IF(O.DESTACAR = 'S', 'S', 'N') destacar, NULLIF(TRIM(O.ID_INTERNA), '') id_interna, O.TRANSPORTADORA transportadora,
			IF(O.PRONTA_ENTREGA = 'S', 'S', 'N') pronta_entrega,
			IF(O.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(O.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao,
			IF(O.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(O.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
			IF(O.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(O.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro,
			TRIM(P.DESCRICAO) descricao, TRIM(IFNULL(P.NUM_ORIGINAL, '')) referencia, P.TIPO tipo_produto, P.ESTOQUE_MIN estoque_min,
			TRIM(IFNULL(P.DESCR_REDUZ, '')) descr_reduz, P.GRUPO grupo, TRIM(IFNULL(g.NOME, '')) grupo_nome, P.SUBGRUPO subgrupo, TRIM(IFNULL(sg.DESCRICAO, '')) subgrupo_nome,
			P.MARCA marca, TRIM(IFNULL(m.DESCRICAO, '')) marca_nome,
			IF(UPPER(P.CONTR_LOTE_SERIE) = 'S', 'S', 'N') controla_lote,
			IF(cl.APELIDO REGEXP '[0-9A-Za-z]', TRIM(cl.APELIDO), TRIM(cl.NOME)) cliente_nome, TRIM(cl.NOME) cliente_razao,
			TRIM(IFNULL(cl.CIDADE, '')) cidade, TRIM(IFNULL(cl.ESTADO, '')) uf, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa_nome,
			COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
			IF(t.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(t.NOME_FANTASIA), TRIM(t.RAZAO_SOCIAL)) transportadora_nome
		FROM ${PRI()}.cad_orca O
		JOIN ${PRI()}.pro_orca PO ON PO.ORCAMENTO = O.CODIGO
		JOIN ${PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
		LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = P.GRUPO
		LEFT JOIN ${PUB()}.subgrupos sg ON sg.COD_GRUPO = P.GRUPO AND sg.CODIGO = P.SUBGRUPO
		LEFT JOIN ${PUB()}.cad_pmar m ON m.CODIGO = P.MARCA
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = O.FILIAL AND O.FILIAL > 0
		LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = O.CLIENTE
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = O.VENDEDOR AND O.VENDEDOR > 0
		LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = O.TRANSPORTADORA AND O.TRANSPORTADORA > 0
		WHERE O.TIPO <> '5' AND PO.APROVADO IN ('A', 'C', 'G', 'P') AND O.SITUACAO IN (:situacoes) AND ${setor}${acabados ? ' AND P.TIPO = 7' : ''}
		HAVING nao_faturado > 0`, { situacoes, setores: setores.length ? setores : [0] });
}

/** Itens dos lotes de montagem abertos dos produtos, com o que falta produzir (QTDE − PRODUZIDO). */
async function lotesAbertos(produtos) {
	if (!produtos.length) return [];
	return consultar(`SELECT PL.LOTE lote, PL.ITEM item, PL.PRODUTO produto, L.ORIGEM setor, PL.PEDIDO pedido, IFNULL(PL.SEQUENCIA, 0) sequencia,
			PL.QTDE - PL.PRODUZIDO resto
		FROM ${PRI()}.pro_lote PL JOIN ${PRI()}.cad_lote L ON L.CODIGO = PL.LOTE
		WHERE L.SITUACAO = 'A' AND PL.PRODUTO IN (:produtos) AND PL.QTDE > PL.PRODUZIDO`, { produtos });
}

/** Mínimo de cada produto nos setores (prod_setor.ESTOQUE_MINIMO > 0): Map(`setor|produto` => mínimo). */
async function minimosDosSetores(setores, produtos) {
	if (!setores.length || !produtos.length) return new Map();
	const linhas = await consultar(`SELECT SETOR setor, PRODUTO produto, MAX(ESTOQUE_MINIMO) minimo FROM ${PRI()}.prod_setor
		WHERE SETOR IN (:setores) AND PRODUTO IN (:produtos) AND LIG_COD_REFERENCIA = 0 AND ESTOQUE_MINIMO > 0 GROUP BY SETOR, PRODUTO`, { setores, produtos });
	return new Map(linhas.map((l) => [`${numero(l.setor)}|${numero(l.produto)}`, numero(l.minimo)]));
}

/** Composição dos itens: produtos com engenharia (com_prod) e itens de pedido com composição personalizada (comp_orca). */
async function composicoes(produtos, pedidos) {
	if (!produtos.length) return { engenharia: new Set(), personalizados: new Set() };
	const [eng, doPedido] = await Promise.all([
		consultar(`SELECT DISTINCT PRODUTO produto FROM ${PUB()}.com_prod WHERE PRODUTO IN (:produtos)`, { produtos }),
		consultar(`SELECT DISTINCT ORCAMENTO pedido, SEQUENCIA sequencia FROM ${PRI()}.comp_orca WHERE ORCAMENTO IN (:pedidos) AND SUBPRODUTO > 0`, { pedidos }),
	]);
	return { engenharia: new Set(eng.map((l) => numero(l.produto))), personalizados: new Set(doPedido.map((l) => nm.chave(l.pedido, l.sequencia))) };
}

/** Lote aberto de "Criar Montagem" que usa cada linha como componente: Map('pedido|produto|quantidade' => lote). */
async function lotesCriarMontagem(pedidos) {
	if (!pedidos.length) return new Map();
	const linhas = await consultar(`SELECT PL.LOTE lote, PL.PEDIDO pedido, CL.SUBPRODUTO produto, CL.QUANTIDADE quantidade
		FROM ${PRI()}.pro_lote PL JOIN ${PRI()}.cad_lote L ON L.CODIGO = PL.LOTE JOIN ${PRI()}.comp_lote CL ON CL.LOTE = PL.LOTE AND CL.ITEM = PL.ITEM
		WHERE L.SITUACAO = 'A' AND PL.CRIAR_MONTAGEM = 'S' AND PL.PRODUZIDO < PL.QTDE AND PL.PEDIDO IN (:pedidos)`, { pedidos });
	return new Map(linhas.map((l) => [`${numero(l.pedido)}|${numero(l.produto)}|${nm.arred(l.quantidade, 5)}`, numero(l.lote)]));
}

/* ---------------------------------------------------------------- a conta (com cache curto) */

const cache = bancoEmpresa.porEmpresa(() => new Map());
const SEGUNDOS_CACHE = 60;

/**
 * Conta de todos os itens do universo. Devolve { linhas (unidade base, já montadas), contexto, posicoes (Map setor =>
 * componentes por produto), setores }.
 */
async function calcularTudo(req, f) {
	const setoresUsuario = await setoresDoUsuario(req);
	const liberados = setoresUsuario.map((s) => s.codigo);
	const setores = f.setor ? liberados.filter((s) => s === f.setor) : liberados;
	const chave = JSON.stringify([req.userId, setores, f.setor ? 0 : 1, f.situacao.includes('orcamento'), f.acabados, f.considerar]);
	const mapa = cache();
	const guardado = mapa.get(chave);
	if (guardado && !f.recalcular && Date.now() - guardado.em < SEGUNDOS_CACHE * 1000) return guardado.valor;
	for (const [k, v] of mapa) if (Date.now() - v.em > SEGUNDOS_CACHE * 1000) mapa.delete(k);

	const inicio = Date.now();
	const formula = await movimentacao.estoqueReal.lerFormula();
	const itens = setores.length || !f.setor
		? await universo({ setores, comSemSetor: !f.setor, orcamentos: f.situacao.includes('orcamento'), acabados: f.acabados })
		: [];
	const produtos = [...new Set(itens.map((i) => numero(i.produto)))];
	const setoresUsados = [...new Set(itens.map((i) => numero(i.setor)).filter(Boolean))];
	const [lotes, minimos, cadastro, comp, criando, posicoesLista] = await Promise.all([
		lotesAbertos(produtos),
		minimosDosSetores(setoresUsados, produtos),
		loteMontagem.interno.lerProdutos(produtos),
		composicoes(produtos, [...new Set(itens.map((i) => numero(i.pedido)))]),
		lotesCriarMontagem([...new Set(itens.map((i) => numero(i.pedido)))]),
		f.considerar ? Promise.all(setoresUsados.map((s) => movimentacao.estoqueReal.calcularPosicao({ setores: [s], produto: null }, formula))) : Promise.resolve([]),
	]);
	const posicoes = new Map(setoresUsados.map((s, i) => [s, posicoesLista[i] || new Map()]));
	const nomesSetor = new Map(setoresUsuario.map((s) => [s.codigo, s]));
	const filiaisSetor = [...new Set(setoresUsados.map((s) => (nomesSetor.get(s) || {}).filial).filter(Boolean))];
	const casasPorFilial = new Map(await Promise.all(filiaisSetor.map(async (fl) => [fl, (await loteMontagem.interno.parametrosEmpresa(fl)).casas])));
	const minimoProduto = new Map(itens.map((i) => [numero(i.produto), numero(i.estoque_min)]));

	const conta = nm.calcular({
		itens: itens.map((i) => ({ pedido: numero(i.pedido), sequencia: numero(i.sequencia), produto: numero(i.produto), setor: numero(i.setor), previsao: i.previsao, data_pedido: i.data_pedido, nao_faturado: numero(i.nao_faturado) })),
		lotes: lotes.map((l) => ({ ...l, pedido: numero(l.pedido), sequencia: numero(l.sequencia), produto: numero(l.produto), setor: numero(l.setor), resto: numero(l.resto) })),
		posicao: (setor, produto) => { const p = posicoes.get(setor); const x = p && p.get(produto); return x ? x.componentes : {}; },
		formula,
		minimos: (setor, produto) => ({ produto: minimoProduto.get(produto) || 0, setor: minimos.get(`${setor}|${produto}`) || 0 }),
		opcoes: { considerar: f.considerar, orcamentos: f.situacao.includes('orcamento') },
	});

	const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
	const linhas = itens.map((i) => {
		const k = nm.chave(i.pedido, i.sequencia);
		const r = conta.get(k);
		const setor = numero(i.setor);
		const s = nomesSetor.get(setor);
		const prod = cadastro.get(numero(i.produto)) || { unidade: 'UN', fracionavel: 'S', ativo: 'S' };
		const casas = s && casasPorFilial.has(s.filial) ? casasPorFilial.get(s.filial) : 7;
		const semEstoque = !setor; // pedido sem setor: o estoque não entra
		return {
			chave: k, pedido: numero(i.pedido), sequencia: numero(i.sequencia), id_interna: i.id_interna || '', situacao: i.situacao, situacao_texto: SITUACAO_TEXTO[i.situacao] || i.situacao,
			destacar: i.destacar, pronta_entrega: i.pronta_entrega === 'S' ? 'S' : 'N', filial: numero(i.filial), empresa_nome: i.empresa_nome || '', setor, setor_nome: setor ? (s ? s.nome : `Setor ${setor}`) : '',
			cliente: numero(i.cliente), cliente_nome: i.cliente_nome || '', cliente_razao: i.cliente_razao || '',
			cidade: i.cidade || '', uf: i.uf || '', cidade_uf: [i.cidade, i.uf].filter(Boolean).join('/'), vendedor: numero(i.vendedor), vendedor_nome: i.vendedor_nome || '',
			transportadora: numero(i.transportadora), transportadora_nome: i.transportadora_nome || '',
			previsao: i.previsao, previsao_vencida: i.previsao && i.previsao < hoje ? 'S' : 'N', data_pedido: i.data_pedido, data_cadastro: i.data_cadastro,
			produto: numero(i.produto), descricao: i.descricao || `Produto ${i.produto}`, referencia: i.referencia || '', complemento: i.complemento || '',
			descr_reduz: i.descr_reduz || '', grupo: numero(i.grupo), grupo_nome: i.grupo_nome || '', subgrupo: numero(i.subgrupo), subgrupo_nome: i.subgrupo_nome || '',
			marca: numero(i.marca), marca_nome: i.marca_nome || '', tipo_produto: numero(i.tipo_produto), tipo_nome: nomeTipo(numero(i.tipo_produto)),
			tem_composicao: comp.personalizados.has(k) || comp.engenharia.has(numero(i.produto)) ? 'S' : 'N', composicao_personalizada: comp.personalizados.has(k) ? 'S' : 'N',
			// Componente de um "Criar Montagem" em aberto: ao finalizar esse lote, o item sai do pedido
			lote_criar_montagem: criando.get(`${numero(i.pedido)}|${numero(i.produto)}|${nm.arred(i.nao_faturado, 5)}`) || 0,
			controla_lote: i.controla_lote, ativo: prod.ativo, unidade: prod.unidade, fracionavel: prod.fracionavel, casas,
			nao_faturado: r.nao_faturado, em_lote: r.em_lote, falta: r.falta,
			estoque_real: semEstoque ? null : r.estoque_real, livre: semEstoque ? null : r.livre, montando: semEstoque ? null : r.montando, montando_livre: semEstoque ? null : r.montando_livre,
			minimo: semEstoque ? null : r.minimo, minimo_origem: r.minimo_origem, disponivel: semEstoque ? null : r.disponivel,
			necessidade: r.necessidade, montar: nm.sugerirMontar(r.necessidade, { casas, fracionavel: prod.fracionavel !== 'N' }),
		};
	});
	const valor = {
		linhas,
		posicoes,
		contexto: {
			setores: setores.map((c) => nomesSetor.get(c)).filter(Boolean), considerar: f.considerar,
			formula: formula.componentes.filter((c) => c.ativo).map(({ chave: ch, nome, sinal }) => ({ chave: ch, nome, sinal })), formula_texto: formula.texto,
			itens_calculados: linhas.length, ms: Date.now() - inicio,
		},
	};
	mapa.set(chave, { em: Date.now(), valor });
	return valor;
}

/** Filtros de exibição (não mudam a conta): empresa, cliente, vendedor, datas, situação, destacados, texto e seleção. */
function filtrarExibicao(linhas, f, permitidas) {
	const sit = new Set(f.situacao.flatMap((s) => nm.SITUACOES[s]));
	const texto = f.texto.toLocaleLowerCase('pt-BR');
	const numeroTexto = /^\d+$/.test(f.texto) ? Number(f.texto) : -1;
	const exato = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(f.texto);
	return linhas.filter((l) => {
		if (permitidas && l.filial && !permitidas.includes(l.filial)) return false;
		if (f.linhas && !f.linhas.has(l.chave)) return false;
		if (!sit.has(l.situacao)) return false;
		if (f.empresa === 'qualquer' ? l.filial !== 0 : f.empresa && l.filial !== f.empresa) return false;
		if (f.cliente && l.cliente !== f.cliente) return false;
		if (f.vendedor && l.vendedor !== f.vendedor) return false;
		if (f.destacados && l.destacar !== 'S') return false;
		if (f.data_pedido_inicial && !(l.data_pedido && l.data_pedido >= f.data_pedido_inicial)) return false;
		if (f.data_pedido_final && !(l.data_pedido && l.data_pedido <= f.data_pedido_final)) return false;
		if (f.data_cadastro_inicial && !(l.data_cadastro && l.data_cadastro >= f.data_cadastro_inicial)) return false;
		if (f.data_cadastro_final && !(l.data_cadastro && l.data_cadastro <= f.data_cadastro_final)) return false;
		if (exato) return l.produto === Number(exato[1]);
		if (texto) {
			const alvo = [l.descricao, l.referencia, l.complemento, l.cliente_nome, l.cliente_razao, l.id_interna].join(' ').toLocaleLowerCase('pt-BR');
			if (!(alvo.includes(texto) || l.pedido === numeroTexto || l.produto === numeroTexto)) return false;
		}
		return true;
	});
}

function ordenar(lista, q) {
	let campo = 'previsao';
	let dir = 1;
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		if (o && ORDENS[o.campo]) { campo = o.campo; dir = String(o.ordem).toLowerCase() === 'desc' ? -1 : 1; }
	} catch (e) { /* ordem inválida: a padrão (consumo) */ }
	const valor = ORDENS[campo];
	return [...lista].sort((a, b) => {
		const x = valor(a);
		const y = valor(b);
		const c = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'pt-BR') : (x < y ? -1 : x > y ? 1 : 0);
		return c * dir || nm.ordemConsumo(a, b);
	});
}

async function listaFinal(req, q) {
	const f = lerFiltros(q);
	const [calc, permitidas] = await Promise.all([calcularTudo(req, f), filiais.permitidas(req)]);
	let linhas = filtrarExibicao(calc.linhas, f, permitidas);
	// Filtro avançado sobre a linha calculada: esconde linhas, sem mudar a conta (o pedido escondido consome o estoque)
	if (q.avancado) linhas = linhas.filter(avaliador(q.avancado, filtrosMontagem.campos(), { permitido: await filtrosMontagem.permitido(req) }));
	return { f, linhas: ordenar(linhas, q), contexto: calc.contexto, calc };
}

/* ---------------------------------------------------------------- rotas */

/** GET /necessidade_montagem */
async function index(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar as necessidades de montagem'))) return;
		const { linhas, contexto } = await listaFinal(req, req.query);
		const colunas = colunasGrid.colunasValidas(filtrosMontagem.colunas(), req.query.colunas, await filtrosMontagem.permitido(req));
		if (String(req.query.somente_total) === '1') return res.json({ total: linhas.length });
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const pagina = limit > 0 ? linhas.slice(offset, offset + Math.min(limit, 500)) : linhas;
		const totais = { nao_faturado: 0, necessidade: 0, montar: 0, com_necessidade: 0 };
		for (const l of linhas) { totais.nao_faturado += l.nao_faturado; totais.necessidade += l.necessidade; totais.montar += l.montar; if (l.necessidade > 0) totais.com_necessidade++; }
		res.json({ total: linhas.length, totais: { ...totais, nao_faturado: nm.arred(totais.nao_faturado, 4), necessidade: nm.arred(totais.necessidade, 4), montar: nm.arred(totais.montar, 4) }, contexto, colunas, data: pagina });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao calcular as necessidades de montagem:', erro);
		res.status(500).json({ message: 'Não foi possível calcular as necessidades de montagem agora. Tente novamente.' });
	}
}

/** GET /necessidade_montagem/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar as necessidades de montagem'))) return;
		const [setores, formula, permitidas, valores] = await Promise.all([
			setoresDoUsuario(req), movimentacao.estoqueReal.lerFormula(), filiais.permitidas(req),
			Promise.all(['lotes', 'gerar', 'alterar', 'relatorio'].map((k) => pode(req, k))),
		]);
		const empresas = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) nome FROM ${PRI()}.empresas
			${permitidas ? `WHERE FILIAL IN (${permitidas.length ? permitidas.map(Number).join(',') : 0})` : ''} ORDER BY FILIAL`).catch(() => []);
		const ativos = setores.filter((s) => s.ativo !== 'N');
		const padrao = ativos.find((s) => s.estoque_atual) || ativos[0] || null;
		res.json({
			setores: ativos, padrao_setor: padrao ? padrao.codigo : 0,
			empresas: empresas.map((e) => ({ filial: numero(e.filial), nome: e.nome || `Empresa ${e.filial}` })),
			formula: formula.componentes.filter((c) => c.ativo).map(({ chave, nome, sinal }) => ({ chave, nome, sinal })), formula_texto: formula.texto,
			permissoes: { lotes: valores[0], gerar: valores[1], alterar: valores[2], relatorio: valores[3] },
			mensagens: Object.fromEntries(['lotes', 'gerar', 'alterar', 'relatorio'].map((k) => [k, mensagemPermissao({ lotes: 'consultar os lotes de montagem abertos', gerar: 'gerar lotes de montagem', alterar: 'acrescentar itens a um lote de montagem aberto', relatorio: 'emitir relatórios e exportar as necessidades de montagem' }[k], PERMISSAO[k])])),
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções das necessidades de montagem:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

/** Passos da conta do item, para a prévia. */
function passos(l) {
	const p = [{ rotulo: 'Não faturado', valor: l.nao_faturado, origem: 'máximo entre o separado e (quantidade − faturado), na unidade base' }];
	if (l.em_lote > 0) p.push({ rotulo: '− Já em lote para este item', valor: l.em_lote, origem: 'lotes de montagem abertos com este pedido e item (a produzir)' });
	p.push({ rotulo: 'Falta do item', valor: l.falta, origem: 'não faturado − já em lote' });
	if (l.disponivel !== null) {
		p.push({ rotulo: 'Estoque real no setor', valor: l.estoque_real, origem: 'fórmula do estoque real (Parâmetros do sistema)' });
		if (l.livre !== l.estoque_real) p.push({ rotulo: 'Livre para os pedidos', valor: l.livre, origem: 'estoque real com os pedidos de venda devolvidos e sem a montagem (cada pedido consome uma vez, item a item)' });
		if (l.montando_livre) p.push({ rotulo: '+ Montando (sem pedido)', valor: l.montando_livre, origem: 'lotes abertos do setor que não são de um item de pedido' });
		if (l.minimo) p.push({ rotulo: '− Estoque mínimo', valor: l.minimo, origem: l.minimo_origem === 'setor' ? 'mínimo do produto no setor' : 'mínimo do cadastro do produto' });
		p.push({ rotulo: 'Disponível para este item', valor: l.disponivel, origem: 'o que sobra depois dos pedidos com previsão anterior' });
	}
	p.push({ rotulo: 'Necessidade', valor: l.necessidade, origem: l.disponivel === null ? 'falta do item (sem considerar o estoque)' : 'falta do item − disponível (nunca negativa)' });
	return p;
}

/** GET /necessidade_montagem/item/:pedido/:sequencia — prévia do item. */
async function previa(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar as necessidades de montagem'))) return;
		const pedido = inteiro(req.params.pedido);
		const sequencia = inteiro(req.params.sequencia);
		const f = lerFiltros(req.query);
		const [calc, permitidas] = await Promise.all([calcularTudo(req, f), filiais.permitidas(req)]);
		const l = calc.linhas.find((x) => x.pedido === pedido && x.sequencia === sequencia && (!permitidas || !x.filial || permitidas.includes(x.filial)));
		if (!l) return res.status(404).json({ message: `O item ${sequencia} do pedido ${pedido} não está na conta (já faturado, de outro setor, de empresa não liberada ou fora das opções da tela).` });
		// Composição para o Montar digitado na grid, a sugestão ou, sem necessidade, 1 unidade
		const montar = Number(req.query.montar) > 0 ? Number(req.query.montar) : (l.montar > 0 ? l.montar : 1);

		const doPedido = await loteMontagem.interno.composicaoDoPedido([{ pedido, sequencia }]);
		const item = doPedido.get(nm.chave(pedido, sequencia));
		const personalizada = !!(item && item.componentes.length);
		const base = personalizada ? item.componentes : ((await loteMontagem.interno.engenharia([l.produto])).get(l.produto) || []);
		const cadastro = await loteMontagem.interno.lerProdutos(base.map((c) => c.subproduto));
		const pos = l.setor ? calc.posicoes.get(l.setor) : null;
		const posicaoSetor = pos || (l.setor && base.length ? await movimentacao.estoqueReal.calcularPosicao({ setores: [l.setor], produto: null }, await movimentacao.estoqueReal.lerFormula()) : new Map());
		const composicao = base.map((c) => {
			const p = cadastro.get(c.subproduto) || {};
			const x = posicaoSetor.get(c.subproduto);
			const quantidade = nm.arred(c.quantidade * montar);
			const estoque = x ? nm.arred(x.componentes.estoque_geral || 0, 4) : 0;
			const real = x ? nm.arred(x.estoque_real, 4) : 0;
			return { subproduto: c.subproduto, descricao: p.descricao || `Produto ${c.subproduto}`, unidade: p.unidade || 'UN', controla_lote: p.controla_lote || 'N', por_unidade: nm.arred(c.quantidade), quantidade, estoque, estoque_real: real, falta: nm.arred(Math.max(quantidade - estoque, 0), 4) };
		});

		const cond = await filiais.condicao(req, 's.FILIAL');
		const lotes = await consultar(`SELECT L.CODIGO lote, L.ORIGEM setor, TRIM(s.NOME) setor_nome, DATE_FORMAT(L.DATA_ABERTURA, '%Y-%m-%d') data_abertura,
				PL.ITEM item, PL.QTDE qtde, PL.PRODUZIDO produzido, PL.PEDIDO pedido, IFNULL(PL.SEQUENCIA, 0) sequencia
			FROM ${PRI()}.pro_lote PL JOIN ${PRI()}.cad_lote L ON L.CODIGO = PL.LOTE LEFT JOIN ${PRI()}.setores s ON s.CODIGO = L.ORIGEM
			WHERE L.SITUACAO = 'A' AND PL.PRODUTO = :produto AND (L.ORIGEM = 0 OR 1 = 1${cond})
			ORDER BY L.CODIGO DESC LIMIT 20`, { produto: l.produto });
		res.json({
			...l, montar_previa: montar, passos: passos(l),
			composicao, composicao_origem: personalizada ? 'pedido' : 'engenharia',
			lotes_abertos: lotes.map((x) => ({ ...x, lote: numero(x.lote), setor: numero(x.setor), item: numero(x.item), qtde: nm.arred(x.qtde, 4), produzido: nm.arred(x.produzido, 4), pedido: numero(x.pedido), sequencia: numero(x.sequencia), deste_item: numero(x.pedido) === pedido && numero(x.sequencia) === sequencia })),
			contexto: calc.contexto,
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da necessidade de montagem:', erro);
		res.status(500).json({ message: 'Não foi possível montar a prévia agora. Tente novamente.' });
	}
}

module.exports = { index, opcoes, previa, filtros: filtrosMontagem.catalogo, _teste: { lerFiltros, filtrarExibicao, ordenar, passos, PERMISSAO, mensagemPermissao } };
