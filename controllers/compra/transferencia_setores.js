const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const balanco = require('../../services/estoque/balanco');
const movinterno = require('../../services/estoque/movinterno');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./transferencia_setores_filtros');

/*
 * Compras e Estoque > Transferências entre setores (desktop VENDAS/TransferenciaEntreSetores.pas e
 * CadTransferenciaEntreSetores.pas). Cabeçalho em principal.movinterno (TIPO_MOV 'T'), itens em prod_movint (quantidade
 * na unidade escolhida) e lotes escolhidos em lotes_series_movint, gravados pelo serviço comum
 * services/estoque/movinterno.js; o ESTOQUE só pela rotina única (services/estoque/movimento.js).
 *
 *   GET  /transferencia_setores                 listagem (053.01): texto, situacao (A | E | C | X | vazio = todas), origem,
 *                                               destino, requerente, data_inicial, data_final, codigos, avancado, colunas,
 *                                               ordem, offset, limit (-1 = todos), somente_total=1
 *   GET  /transferencia_setores/filtros         catálogo do filtro avançado (053.01)
 *   GET  /transferencia_setores/setores         setores das empresas liberadas (com o ativo)
 *   GET  /transferencia_setores/centros_custo   centros de custo
 *   GET  /transferencia_setores/produtos?origem=&produtos=1,2&transferencia=   linhas do formulário: unidades, saldo e
 *                                               estoque real na origem, reservado em orçamentos, lote, inativo
 *   GET  /transferencia_setores/ops?texto=      busca de ordens de produção; /ops/:id/itens?transferencia= empenho disponível
 *   GET  /transferencia_setores/pedidos?texto=  busca de pedidos; /pedidos/:id/itens  itens e lotes separados do pedido
 *   GET  /transferencia_setores/:codigo         transferência com os itens e os lotes (053.01); /:codigo/resumo igual
 *   GET  /transferencia_setores/:codigo/relatorio?valores=custo|preco   dados do relatório (053.04; custo 053.08, preço 053.09)
 *   POST /transferencia_setores                 nova (053.02)       PUT /:codigo  alterar em aberto (053.03)
 *   POST /:codigo/efetuar   (053.06 + 053.11)   POST /:codigo/cancelar (053.05)   POST /:codigo/estornar (053.05, { motivo })
 *   POST /:codigo/copiar    (053.02)
 *   Aplicativo (corpo canal: 'APP' ou header x-origem: APP): o POST só solicita a transferência em aberto, com a data de
 *   hoje, sem pedido e sem lotes (quem efetua no SAX Web altera e escolhe os lotes da origem; efetuar sem os lotes = 422);
 *   o saldo só avisa (não bloqueia nem pede confirmação: a regra vale ao efetuar); OP como na web. As consultas de apoio
 *   (setores, centros_custo, produtos, ops, ops/:id/itens) aceitam 053.01 ou 053.02. Lista do aplicativo com as
 *   requisições e as transferências do usuário: GET /requisicoes/minhas?tipo=T|Q.
 *   Corpo da gravação: { data_mov, requerente, centro_custo, origem, destino, pedido, producao, historico,
 *     itens: [{ produto, quantidade, unidade, ordem_producao, lotes }], confirmar_saldo }
 *
 * Regras (desktop + decisões de 10/11/2026): requerente (padrão o usuário), origem e destino obrigatórios, diferentes,
 * ativos e de empresas liberadas; histórico obrigatório; ao menos um produto, sem repetir, ativo, quantidade > 0 na
 * unidade escolhida (casas de DECIMAL_PROD_QTDE da empresa da origem; unidade não fracionável = inteiro); lote/série
 * obrigatório no produto que controla (escolhido no setor de origem); OP obrigatória sem a 053.12 (quem tem a 053.12 está
 * dispensado, como no desktop) e, com OP, o produto tem de estar no empenho e a quantidade não passa do disponível
 * (empenho − transferências em aberto e efetuadas da OP). Saldo: quantidade acima do estoque real da origem bloqueia sem a
 * 053.07 e pede confirmação com ela; saldo depois abaixo do reservado em orçamentos em aberto pede confirmação (409 com
 * confirmar: 'saldo', o front reenvia com confirmar_saldo). Efetuar: só em aberto, 053.06 e 053.11 (o responsável é quem
 * efetua: o SAX Web não pede a senha de outro usuário), trava de balanço na origem e no destino. Estornar: só efetuada,
 * motivo obrigatório, lançamentos inversos. Não há exclusão (só cancelar ou estornar), como o desktop.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > Movimentação interna > 053
const P = {
	CONSULTAR: '053.01', NOVO: '053.02', ALTERAR: '053.03', RELATORIOS: '053.04', CANCELAR: '053.05', EFETUAR: '053.06',
	SEM_SALDO: '053.07', CUSTO: '053.08', PRECO: '053.09', RESPONSAVEL: '053.11', OP_DISPENSADA: '053.12',
};
const NOMES_PERMISSAO = {
	'053.01': 'Consultar', '053.02': 'Novo', '053.03': 'Alterar', '053.04': 'Relatórios', '053.05': 'Cancelar', '053.06': 'Efetuar',
	'053.07': 'Efetuar com estoque insuficiente na origem', '053.08': 'Visualizar relatório com o custo médio do produto',
	'053.09': 'Visualizar relatório com o preço de venda do produto', '053.11': 'Efetuar transferência sendo o Responsável',
	'053.12': 'Não Obrigatório informar ordem de produção para efetuar transferência entre setores',
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Movimentação interna &gt; 053 - Requisições e Transferências';
const caminho = (codigo) => `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>`;

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const PROD = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const MAX_ITENS = 500;
const pk = (v) => numero(helper.verificarDecodificarPk(v));

class ErroTransf extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

const tem = (req, codigo) => helper.verificarPermissao(codigo, req.userId);

async function exigir(req, res, codigo, acao) {
	if (await tem(req, codigo)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.${caminho(codigo)}`, permissao: codigo });
	return false;
}

/**
 * Consultas de apoio do formulário e do aplicativo (setores, centros de custo, produtos, OP e empenho): basta poder
 * consultar (053.01) ou incluir (053.02) transferências — o aplicativo só solicita (cria em aberto).
 */
async function exigirConsultaOuNovo(req, res) {
	if (await tem(req, P.CONSULTAR) || await tem(req, P.NOVO)) return true;
	res.status(403).json({ message: `Você não tem permissão para consultar nem incluir transferências entre setores.${caminho(P.NOVO)}`, permissao: P.NOVO });
	return false;
}

/**
 * Aplicativo: corpo canal = APP ou header x-origem = APP (vai para a auditoria e o log). Aqui não é o campo "origem" do
 * corpo, que na transferência é o setor de origem.
 */
function marcarOrigemApp(req) {
	const app = String((req.body && req.body.canal) || (req.headers && req.headers['x-origem']) || '').toUpperCase() === 'APP';
	if (app) req.origemAuditoria = 'APP';
	return app;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroTransf) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[transferencia_setores] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/* ------------------------------------------------------------------ apoio */

/** Visibilidade: origem e destino de empresas liberadas (Colaboradores > Liberação de filial). */
async function condicaoVisivel(req) {
	return `${await filiais.condicao(req, 'so.FILIAL')}${await filiais.condicao(req, 'sd.FILIAL')}`;
}

async function setoresDoUsuario(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, IF(s.ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores s WHERE 1 = 1${cond} ORDER BY s.NOME`);
}

async function casasDaEmpresa(filial) {
	const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(filial) }).catch(() => []);
	return unidades.casasQuantidade({ empresa: e ? { decimal_prod_qtde: e.d } : null });
}

async function indiceSistema() {
	const [p] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	return numero(p && p.INDICE);
}

/** Unidade sugerida para um produto novo na lista: a de fator 1 (como o desktop), senão a padrão de saída, senão a primeira. */
function unidadePadrao(lista) {
	const us = lista || [];
	if (!us.length) return movinterno.unidadeDoItem([], 'UND');
	return us.find((u) => Math.abs(numero(u.fator_qtde) - 1) < 1e-7) || us.find((u) => u.padr_sai === 'S') || us[0] || null;
}

/* ------------------------------------------------------------------ estoque da origem */

let estoqueRealModulo = null;
const estoqueReal = () => {
	if (!estoqueRealModulo) estoqueRealModulo = require('./movimentacao_estoque').estoqueReal;
	return estoqueRealModulo;
};

/**
 * Posição dos produtos no setor de origem, na unidade base: saldo (prod_setor), estoque real pela fórmula de Parâmetros
 * (FORMULA_ESTOQUE_REAL, como o funEstoqueReal do desktop) sem contar esta própria transferência em aberto, e o reservado
 * em orçamentos de venda em aberto (funProdOrcamentoVenda, que o desktop confere sempre na transferência).
 */
async function posicaoOrigem(origem, produtos, codigoTransferencia = 0) {
	const mapa = new Map();
	const lista = [...new Set(produtos.map(numero).filter(Boolean))];
	if (!numero(origem) || !lista.length) return mapa;
	const { lerFormula, calcularPosicao } = estoqueReal();
	const formula = await lerFormula();
	const saida = formula.componentes.find((c) => c.chave === 'transferencia_saida');
	const propria = new Map();
	if (codigoTransferencia && saida && saida.ativo) {
		const linhas = await consultar(`SELECT pm.PRODUTO produto, SUM(pm.QUANTIDADE) q FROM ${PRI()}.prod_movint pm JOIN ${PRI()}.movinterno m ON m.CODIGO = pm.CODIGO
			WHERE m.CODIGO = :c AND m.SITUACAO = 'A' AND m.ORIGEM = :o GROUP BY pm.PRODUTO`, { c: numero(codigoTransferencia), o: numero(origem) });
		linhas.forEach((l) => propria.set(numero(l.produto), numero(l.q)));
	}
	await Promise.all(lista.map(async (produto) => {
		const pos = await calcularPosicao({ setores: [numero(origem)], produto }, formula);
		const p = pos.get(produto) || pos.get(String(produto)) || { estoque_atual: 0, estoque_real: 0, componentes: {} };
		const devolver = (propria.get(produto) || 0) * (saida ? -saida.sinal : 0);
		mapa.set(produto, {
			saldo: n7(p.estoque_atual), real: n7(numero(p.estoque_real) + devolver),
			reservado: n7((p.componentes && p.componentes.orcamento) || 0),
		});
	}));
	return mapa;
}

/**
 * Confere o saldo dos itens na origem. Devolve { insuficientes, abaixoReservado } com o texto de cada produto.
 * itens: [{ produto, descricao, quantidadeBase, unidadeBase }].
 */
async function conferirSaldo(origem, itens, codigo) {
	const pos = await posicaoOrigem(origem, itens.map((i) => i.produto), codigo);
	const insuficientes = [];
	const abaixoReservado = [];
	for (const it of itens) {
		const p = pos.get(numero(it.produto)) || { real: 0, reservado: 0 };
		const nome = `${it.produto} - ${it.descricao}`;
		const depois = n7(p.real - it.quantidadeBase);
		if (it.quantidadeBase - p.real > 1e-7) insuficientes.push(`${nome}: transferir ${qtd(it.quantidadeBase)} ${it.unidadeBase} com estoque real ${qtd(p.real)} na origem (ficaria ${qtd(depois)}).`);
		else if (p.reservado > 0 && depois < p.reservado - 1e-7) abaixoReservado.push(`${nome}: o saldo da origem ficará ${qtd(depois)} ${it.unidadeBase}, menos que os ${qtd(p.reservado)} reservados em orçamentos em aberto.`);
	}
	return { insuficientes, abaixoReservado };
}

/**
 * Aplica a regra do saldo (decisão 4): sem a 053.07, estoque insuficiente bloqueia (403 com o caminho); com ela, ou com
 * saldo abaixo do reservado, pede confirmação (409, confirmar: 'saldo') até o front reenviar com confirmar_saldo.
 * Devolve true quando pode seguir com o saldo insuficiente liberado (para a rotina aceitar a saída).
 */
async function regraDoSaldo(req, { origem, itens, codigo, confirmado, acao }) {
	const { insuficientes, abaixoReservado } = await conferirSaldo(origem, itens, codigo);
	const liberado = await tem(req, P.SEM_SALDO);
	if (insuficientes.length && !liberado) {
		throw new ErroTransf(403, `Você não tem permissão para ${acao} com quantidade maior que o estoque real do setor de origem:<ul>${insuficientes.map((t) => `<li>${t}</li>`).join('')}</ul>${caminho(P.SEM_SALDO)}`, { permissao: P.SEM_SALDO, problemas: insuficientes });
	}
	const avisos = [...insuficientes.map((t) => `Estoque insuficiente: ${t}`), ...abaixoReservado];
	if (avisos.length && !confirmado) {
		throw new ErroTransf(409, insuficientes.length ? 'Há produtos com estoque insuficiente na origem. Deseja continuar?' : 'O saldo da origem não vai atender os orçamentos em aberto. Deseja continuar?', { confirmar: 'saldo', avisos });
	}
	return { liberado: insuficientes.length > 0 && liberado, avisos };
}

/* ------------------------------------------------------------------ produtos (linhas do formulário) */

async function dadosProdutos(ids, origem, codigo = 0) {
	const lista = [...new Set(ids.map(numero).filter(Boolean))].slice(0, MAX_ITENS);
	if (!lista.length) return [];
	const produtos = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, IF(p.ATIVO = 'N', 'N', 'S') ativo, IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote,
			p.MARCA marca, p.GRUPO grupo, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, NULLIF(TRIM(p.NUM_FABRICANTE), '') num_fabricante,
			p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista });
	const uns = await unidades.doProdutos(principal, lista);
	const pos = numero(origem) ? await posicaoOrigem(origem, lista, codigo) : new Map();
	const porCodigo = new Map(produtos.map((p) => [numero(p.codigo), p]));
	return lista.filter((c) => porCodigo.has(c)).map((c) => {
		const p = porCodigo.get(c);
		const us = uns.get(c) || [];
		const base = us.find((u) => Math.abs(numero(u.fator_qtde) - 1) < 1e-7) || us[0] || null;
		return {
			...p, codigo: c, unidades: us, unidade_padrao: unidadePadrao(us), unidade_base: base ? base.sigla : '',
			posicao: pos.get(c) || null,
		};
	});
}

/** Tira o custo das respostas de produtos para quem não tem a 053.08 (as telas não usam; o custo fica para a gravação). */
async function semCusto(req, lista) {
	if (await tem(req, P.CUSTO)) return lista;
	return lista.map(({ custo_medio, ult_custo, ...p }) => p); // eslint-disable-line no-unused-vars
}

module.exports.produtos = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const origem = numero(req.query.origem);
		let casas = 7;
		if (origem) {
			const [s] = await consultar(`SELECT FILIAL FROM ${PRI()}.setores WHERE CODIGO = :o`, { o: origem });
			if (s) casas = await casasDaEmpresa(s.FILIAL);
		}
		const ids = String(req.query.produtos || '').split(',').map((x) => pk(x.trim()));
		res.json({ casas, data: await semCusto(req, await dadosProdutos(ids, origem, pk(req.query.transferencia))) });
	} catch (e) {
		responderErro(res, e, 'consultar os produtos da transferência');
	}
};

module.exports.setores = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		res.json({ data: await setoresDoUsuario(req) });
	} catch (e) {
		responderErro(res, e, 'consultar os setores');
	}
};

module.exports.centrosCusto = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		res.json({ data: await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.centro_custo ORDER BY NOME`) });
	} catch (e) {
		responderErro(res, e, 'consultar os centros de custo');
	}
};

/* ------------------------------------------------------------------ OP e pedido (buscas e itens) */

const escLike = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

module.exports.ops = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const t = texto(req.query.texto).slice(0, 60);
		const repl = { t: escLike(t), n: numero(t), lim: Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100), off: Math.max(parseInt(req.query.offset, 10) || 0, 0) };
		// OP de empresa liberada (ou sem empresa gravada)
		const liberadas = await filiais.permitidas(req);
		const condFilial = liberadas === null ? '' : ` AND (IFNULL(p.FILIAL, 0) = 0${liberadas.length ? ` OR p.FILIAL IN (${liberadas.join(',')})` : ''})`;
		const cond = `${t ? ' AND (p.COD_PRODUCAO LIKE :t OR p.CODIGO = :n OR p.PRODUTO = :n OR c.DESCRICAO LIKE :t)' : ''}${condFilial}`;
		const from = `FROM ${PROD()}.producoes p LEFT JOIN ${PUB()}.cad_prod c ON c.CODIGO = p.PRODUTO WHERE 1 = 1${cond}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${from}`, repl);
		const data = await consultar(`SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(c.DESCRICAO) produto_descricao, p.QUANTIDADE quantidade,
				p.SITUACAO situacao, DATE_FORMAT(p.INICIO, '%Y-%m-%d') inicio, DATE_FORMAT(p.PREVISAO, '%Y-%m-%d') previsao
			${from} ORDER BY p.SITUACAO = 'A' DESC, p.CODIGO DESC LIMIT :lim OFFSET :off`, repl);
		res.json({ total: numero(tot.total), data: data.map((o) => ({ ...o, quantidade: n7(o.quantidade) })) });
	} catch (e) {
		responderErro(res, e, 'consultar as ordens de produção');
	}
};

/** Empenho da OP (ajuste_empenho) com o que já foi transferido (em aberto e efetuado, fora esta transferência), na unidade base. */
async function empenhoDaOp(producao, codigoTransferencia = 0) {
	const itens = await consultar(`SELECT a.PRODUTO produto, SUM(a.QUANTIDADE) empenho, MIN(a.ITEM) ordem FROM ${PROD()}.ajuste_empenho a
		WHERE a.PRODUCAO = :op GROUP BY a.PRODUTO ORDER BY ordem`, { op: numero(producao) });
	if (!itens.length) return new Map();
	const transferidos = await consultar(`SELECT pm.PRODUTO produto, SUM(pm.QUANTIDADE * IFNULL(NULLIF(u.FATOR_QTDE, 0), 1)) q
		FROM ${PRI()}.prod_movint pm JOIN ${PRI()}.movinterno m ON m.CODIGO = pm.CODIGO
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = pm.PRODUTO AND u.SIGLA = pm.UNIDADE
		WHERE m.TIPO_MOV = 'T' AND m.SITUACAO IN ('A', 'E') AND m.CODIGO <> :c AND pm.ORDEM_PRODUCAO_ID = :op GROUP BY pm.PRODUTO`, { op: numero(producao), c: numero(codigoTransferencia) });
	const ja = new Map(transferidos.map((t) => [numero(t.produto), numero(t.q)]));
	return new Map(itens.map((i) => {
		const transferido = n7(ja.get(numero(i.produto)) || 0);
		return [numero(i.produto), { produto: numero(i.produto), empenho: n7(i.empenho), transferido, disponivel: n7(numero(i.empenho) - transferido) }];
	}));
}

async function lerOp(producao) {
	const [o] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(c.DESCRICAO) produto_descricao, NULLIF(TRIM(c.NUM_ORIGINAL), '') referencia,
			p.QUANTIDADE quantidade, p.SITUACAO situacao, p.FILIAL filial
		FROM ${PROD()}.producoes p LEFT JOIN ${PUB()}.cad_prod c ON c.CODIGO = p.PRODUTO WHERE p.CODIGO = :op`, { op: numero(producao) }).catch(() => []);
	return o || null;
}

const textoOp = (o) => `Ordem de Produção: ${o.cod_producao || o.codigo}, Produto: ${o.produto}/${o.referencia || o.produto}/${o.produto_descricao || ''}`;

module.exports.itensOp = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const op = await lerOp(pk(req.params.id));
		if (!op) return res.status(404).json({ message: 'Ordem de produção não encontrada.' });
		const empenho = await empenhoDaOp(op.codigo, pk(req.query.transferencia));
		const dados = await dadosProdutos([...empenho.keys()], numero(req.query.origem), pk(req.query.transferencia));
		const itens = (await semCusto(req, dados)).map((p) => ({ ...p, ...empenho.get(p.codigo) }));
		res.json({ op: { ...op, quantidade: n7(op.quantidade), historico: textoOp(op) }, data: itens.filter((i) => i.disponivel > 0), indisponiveis: itens.filter((i) => i.disponivel <= 0).map((i) => `${i.codigo} - ${i.descricao}`) });
	} catch (e) {
		responderErro(res, e, 'consultar os itens da ordem de produção');
	}
};

module.exports.pedidos = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as transferências entre setores')) return;
		const t = texto(req.query.texto).slice(0, 60);
		const repl = { t: escLike(t), n: numero(t), lim: Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100), off: Math.max(parseInt(req.query.offset, 10) || 0, 0) };
		const from = `FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.VENDEDOR
			WHERE 1 = 1${t ? ' AND (o.CODIGO = :n OR c.NOME LIKE :t OR c.APELIDO LIKE :t)' : ''}${await filiais.condicao(req, 'o.FILIAL')}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${from}`, repl);
		const data = await consultar(`SELECT o.CODIGO codigo, o.FILIAL filial, o.CLIENTE cliente, TRIM(c.NOME) cliente_nome, TRIM(v.NOME) vendedor_nome, o.SITUACAO situacao, o.TIPO tipo,
				DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, (SELECT COUNT(*) FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = o.CODIGO) itens
			${from} ORDER BY o.CODIGO DESC LIMIT :lim OFFSET :off`, repl);
		res.json({ total: numero(tot.total), data });
	} catch (e) {
		responderErro(res, e, 'consultar os pedidos');
	}
};

async function lerPedido(req, pedido) {
	const [o] = await consultar(`SELECT o.CODIGO codigo, o.FILIAL filial, o.CLIENTE cliente, TRIM(c.NOME) cliente_nome FROM ${PRI()}.cad_orca o
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE WHERE o.CODIGO = :p${await filiais.condicao(req, 'o.FILIAL')}`, { p: numero(pedido) });
	return o || null;
}

module.exports.itensPedido = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as transferências entre setores')) return;
		const pedido = await lerPedido(req, pk(req.params.id));
		if (!pedido) return res.status(404).json({ message: 'Pedido não encontrado ou de uma empresa não liberada para você.' });
		const itens = await consultar(`SELECT po.SEQUENCIA sequencia, po.PRODUTO produto, po.QUANTIDADE quantidade, TRIM(po.UNIDADE) unidade
			FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = :p ORDER BY po.SEQUENCIA`, { p: pedido.codigo });
		const lotes = await consultar(`SELECT lso.SEQUENCIA sequencia, lso.LOTE_SERIE lote_serie_id, lso.QTDE_SEPARADA quantidade, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
				IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) validade
			FROM ${PRI()}.lotes_series_orca lso LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = lso.LOTE_SERIE
			WHERE lso.ORCAMENTO = :p AND lso.QTDE_SEPARADA > 0`, { p: pedido.codigo }).catch(() => []);
		const dados = new Map((await dadosProdutos(itens.map((i) => i.produto), numero(req.query.origem))).map((p) => [p.codigo, p]));
		// Mesmo produto em mais de uma linha do pedido vira um item só (a transferência não repete o produto)
		const porProduto = new Map();
		for (const i of itens) {
			const p = dados.get(numero(i.produto));
			if (!p) continue;
			const ls = lotes.filter((l) => numero(l.sequencia) === numero(i.sequencia)).map((l) => ({ ...l, quantidade: n7(l.quantidade) }));
			const atual = porProduto.get(p.codigo);
			if (atual && texto(atual.unidade).toUpperCase() === texto(i.unidade).toUpperCase()) {
				atual.quantidade = n7(atual.quantidade + numero(i.quantidade));
				atual.lotes.push(...ls);
			} else if (!atual) {
				porProduto.set(p.codigo, { ...p, quantidade: n7(i.quantidade), unidade: texto(i.unidade), lotes: ls });
			}
		}
		res.json({ pedido: { ...pedido, historico: `Pedido: ${pedido.codigo}` }, data: [...porProduto.values()] });
	} catch (e) {
		responderErro(res, e, 'consultar os itens do pedido');
	}
};

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.movinterno r
	LEFT JOIN ${PUB()}.cad_vend rq ON rq.CODIGO = r.REQUERENTE
	LEFT JOIN ${PUB()}.cad_vend rp ON rp.CODIGO = r.RESPONSAVEL AND r.RESPONSAVEL > 0
	LEFT JOIN ${PRI()}.setores so ON so.CODIGO = r.ORIGEM
	LEFT JOIN ${PRI()}.setores sd ON sd.CODIGO = r.DESTINO
	LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = r.CENTRO_CUSTO AND r.CENTRO_CUSTO > 0`;

async function condicoes(req, q, permitido) {
	const where = ["r.TIPO_MOV = 'T'"];
	const repl = {};
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = escLike(t);
		const ou = [`rq.NOME LIKE :t${i}`, `rq.APELIDO LIKE :t${i}`, `rp.NOME LIKE :t${i}`, `so.NOME LIKE :t${i}`, `sd.NOME LIKE :t${i}`, `r.HISTORICO LIKE :t${i}`,
			`EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmt JOIN ${PUB()}.cad_prod pt ON pt.CODIGO = pmt.PRODUTO WHERE pmt.CODIGO = r.CODIGO AND (pt.DESCRICAO LIKE :t${i} OR pt.NUM_ORIGINAL LIKE :t${i} OR pt.NUM_FABRICANTE LIKE :t${i}))`];
		if (/^\d+$/.test(t)) {
			repl[`n${i}`] = Number(t);
			ou.push(`r.CODIGO = :n${i}`, `EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmn WHERE pmn.CODIGO = r.CODIGO AND pmn.PRODUTO = :n${i})`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	const situacoes = String(q.situacao || '').split(',').filter((s) => filtros.SITUACOES[s]);
	if (situacoes.length) { where.push('r.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (numero(q.origem)) { where.push('r.ORIGEM = :origem'); repl.origem = numero(q.origem); }
	if (numero(q.destino)) { where.push('r.DESTINO = :destino'); repl.destino = numero(q.destino); }
	if (numero(q.requerente)) { where.push('r.REQUERENTE = :requerente'); repl.requerente = numero(q.requerente); }
	if (numero(q.producao)) { where.push('r.PRODUCAO_ID = :producao'); repl.producao = numero(q.producao); }
	if (dataIso(q.data_inicial)) { where.push('r.DATA_MOV >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push('r.DATA_MOV <= :data_final'); repl.data_final = q.data_final; }
	if (q.codigos) {
		const lista = String(q.codigos).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (lista.length) { where.push('r.CODIGO IN (:codigos)'); repl.codigos = lista; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.disponiveis(filtros.campos(), await colunasOpcionais()), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND ') + await condicaoVisivel(req), repl };
}

const ORDENACOES = {
	codigo: 'r.CODIGO {d}', data_mov: 'r.DATA_MOV {d}, r.CODIGO {d}', data_efetuacao: 'r.DATA_EFETUACAO {d}, r.CODIGO {d}',
	origem: `${filtros.SQL.ORIGEM} {d}, r.CODIGO DESC`, destino: `${filtros.SQL.DESTINO} {d}, r.CODIGO DESC`,
	requerente: `${filtros.SQL.REQUERENTE} {d}, r.CODIGO DESC`, responsavel: `${filtros.SQL.RESPONSAVEL} {d}, r.CODIGO DESC`,
	situacao: 'r.SITUACAO {d}, r.CODIGO DESC', empresa: 'so.FILIAL {d}, r.CODIGO DESC', centro_custo: `${filtros.SQL.CENTRO} {d}, r.CODIGO DESC`,
	producao: 'r.PRODUCAO_ID {d}, r.CODIGO DESC', pedido: 'r.PEDIDO_ID {d}, r.CODIGO DESC', itens: 'itens {d}, r.CODIGO DESC',
};

// Ordenações das colunas opcionais: só quando a empresa tem a coluna. O SQL é montado na hora (função): o do recebedor
// usa o banco da empresa da requisição, que não existe ao carregar o arquivo (montado aqui, derrubava a API na subida)
const ORDENACOES_OPCIONAIS = {
	data_requisicao: ['DATA_REQUISICAO', () => 'r.DATA_REQUISICAO {d}, r.CODIGO {d}'],
	data_impressao: ['DATA_IMPRESSAO', () => 'r.DATA_IMPRESSAO {d}, r.CODIGO {d}'],
	data_transferencia: ['DATA_TRANSFERENCIA', () => 'r.DATA_TRANSFERENCIA {d}, r.CODIGO {d}'],
	recebedor: ['RECEBEDOR_ID', () => `${filtros.SQL.RECEBEDOR()} {d}, r.CODIGO DESC`],
};

function ordemDaListagem(q, extras, opc = new Set()) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		const opcional = pedida && ORDENACOES_OPCIONAIS[pedida.campo];
		if (opcional && opc.has(opcional[0])) return opcional[1]().replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO DESC`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'r.CODIGO DESC';
}

/** Colunas opcionais da movinterno (só nas empresas que já têm; nas demais voltam nulas). */
const SQL_OPCIONAIS = {
	DATA_REQUISICAO: () => `${filtros.SQL.DATAHORA('r.DATA_REQUISICAO')} data_requisicao`,
	DATA_TRANSFERENCIA: () => `${filtros.SQL.DATAHORA('r.DATA_TRANSFERENCIA')} data_transferencia`,
	DATA_IMPRESSAO: () => `${filtros.SQL.DATAHORA('r.DATA_IMPRESSAO')} data_impressao`,
	RECEBEDOR_ID: () => `IFNULL(r.RECEBEDOR_ID, 0) recebedor, ${filtros.SQL.RECEBEDOR()} recebedor_nome`,
};
const NULOS_OPCIONAIS = {
	DATA_REQUISICAO: 'NULL data_requisicao', DATA_TRANSFERENCIA: 'NULL data_transferencia', DATA_IMPRESSAO: 'NULL data_impressao',
	RECEBEDOR_ID: '0 recebedor, NULL recebedor_nome',
};
const colunasOpcionais = () => movinterno.colunasOpcionais(principal);
const sqlOpcionais = (opc) => Object.keys(SQL_OPCIONAIS).map((c) => (opc.has(c) ? SQL_OPCIONAIS[c]() : NULOS_OPCIONAIS[c])).join(', ');

const COLUNAS_BASE = (opc = new Set()) => `${sqlOpcionais(opc)}, r.CODIGO codigo, ${filtros.SQL.DATA} data_mov, ${filtros.SQL.EFETUACAO} data_efetuacao, r.SITUACAO situacao,
	r.REQUERENTE requerente, ${filtros.SQL.REQUERENTE} requerente_nome, r.RESPONSAVEL responsavel, ${filtros.SQL.RESPONSAVEL} responsavel_nome,
	IFNULL(r.ORIGEM, 0) origem, ${filtros.SQL.ORIGEM} origem_nome, IF(so.ATIVO = 'N', 'N', 'S') origem_ativo, IFNULL(r.DESTINO, 0) destino, ${filtros.SQL.DESTINO} destino_nome,
	IF(sd.ATIVO = 'N', 'N', 'S') destino_ativo, so.FILIAL filial, r.CENTRO_CUSTO centro_custo, ${filtros.SQL.CENTRO} centro_custo_nome,
	r.HISTORICO historico, r.PRODUCAO_ID producao, r.PEDIDO_ID pedido, ${filtros.SQL.ITENS()} itens`;

const formatarLinha = (l) => ({
	...l, codigo: numero(l.codigo), historico: texto(l.historico), itens: numero(l.itens), producao: numero(l.producao), pedido: numero(l.pedido),
	situacao_texto: filtros.SITUACOES[l.situacao] || l.situacao,
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as transferências entre setores')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const [contagem] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = numero(contagem.total);
		if (q.somente_total === '1') return res.json({ total });

		const opc = await colunasOpcionais();
		const catalogo = filtros.disponiveis(filtros.colunas(), opc);
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_BASE(opc)}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras, opc)} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(formatarLinha) });
	} catch (e) {
		responderErro(res, e, 'consultar as transferências entre setores');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ------------------------------------------------------------------ uma transferência */

/** Transferência visível ao usuário (empresas liberadas), com itens e lotes; null quando não existe ou não pode ver. */
async function lerTransferencia(req, codigo) {
	const cond = await condicaoVisivel(req);
	const [cab] = await consultar(`SELECT ${COLUNAS_BASE(await colunasOpcionais())}, sd.FILIAL filial_destino ${FROM()} WHERE r.TIPO_MOV = 'T' AND r.CODIGO = :codigo${cond}`, { codigo: numero(codigo) });
	if (!cab) return null;
	const mov = await principal.transaction((transaction) => movinterno.ler(cab.codigo, { transaction }));
	return { ...formatarLinha(cab), itens: mov ? mov.itens : [] };
}

/** Itens para a tela: unidade, quantidade na base, lotes; sem custo para quem não tem a 053.08. */
function itensParaTela(itens, verCusto) {
	return itens.map((it) => {
		const u = it.unidade_info;
		const fator = u ? numero(u.fator_qtde) || 1 : 1;
		const base = (it.unidades || []).find((x) => Math.abs(numero(x.fator_qtde) - 1) < 1e-7);
		const r = {
			item: numero(it.item), produto: numero(it.produto), descricao: it.descricao || `Produto ${it.produto}`, ativo: it.ativo, controla_lote: it.controla_lote,
			quantidade: it.quantidade, unidade: it.unidade, unidade_valida: !!u, fator, quantidade_base: n7(it.quantidade * fator), unidade_base: base ? base.sigla : it.unidade,
			ordem_producao: numero(it.ordem_producao), unidades: it.unidades, lotes: it.lotes,
		};
		if (verCusto) { r.custo = it.custo; r.valor_custo = n7(r.quantidade_base * it.custo); }
		return r;
	});
}

module.exports.detalhe = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as transferências entre setores')) return;
		const t = await lerTransferencia(req, pk(req.params.codigo));
		if (!t) return res.status(404).json({ message: `Transferência ${pk(req.params.codigo)} não encontrada ou de um setor de empresa não liberada para você.` });
		const verCusto = await tem(req, P.CUSTO);
		const itens = itensParaTela(t.itens, verCusto);
		let op = null;
		if (t.producao) op = await lerOp(t.producao);
		const pedido = t.pedido ? await lerPedido(req, t.pedido) : null;
		res.json({
			...t, itens, ver_custo: verCusto, op: op ? { ...op, texto: textoOp(op) } : null, pedido_dados: pedido,
			pode: { alterar: t.situacao === 'A', efetuar: t.situacao === 'A', cancelar: t.situacao === 'A', estornar: t.situacao === 'E' },
			posicao: t.situacao === 'A' && t.origem ? Object.fromEntries(await posicaoOrigem(t.origem, itens.map((i) => i.produto), t.codigo)) : null,
		});
	} catch (e) {
		responderErro(res, e, 'consultar a transferência');
	}
};

/* ------------------------------------------------------------------ gravar (novo e alterar) */

const ROTULOS = {
	data_mov: 'Data', requerente: 'Requerente', centro_custo: 'Centro de custo', origem: 'Setor de origem', destino: 'Setor de destino',
	pedido: 'Pedido', producao: 'Ordem de produção', historico: 'Histórico', itens: 'Produtos', lotes: 'Lotes/séries', situacao: 'Situação',
	responsavel: 'Responsável', data_efetuacao: 'Data da efetuação', data_transferencia: 'Transferida em', recebedor: 'Recebido por',
};

const textoItens = (itens) => (itens || []).map((it) => `${it.produto} - ${it.descricao || ''}: ${qtd(it.quantidade)} ${it.unidade || ''}${numero(it.ordem_producao || it.ordemProducao) ? ` (OP ${numero(it.ordem_producao || it.ordemProducao)})` : ''}`).join('; ');
const textoLotes = (itens) => (itens || []).flatMap((it) => (it.lotes || []).map((l) => `${it.produto}: ${[l.lote, l.serie].filter(Boolean).join(' / ') || l.lote_serie || l.lote_serie_id} (${qtd(l.quantidade)})`)).join('; ');

/** Data AAAA-MM-DD como dd/mm/aaaa para o histórico de alterações (o que a tela mostra). */
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : (d || ''));

/** Retrato da transferência para a auditoria (mesmos nomes da tela). */
async function retrato(req, codigo) {
	const t = await lerTransferencia(req, codigo);
	if (!t) return null;
	return {
		data_mov: dataBr(t.data_mov), requerente: t.requerente ? `${t.requerente} - ${t.requerente_nome || ''}` : '', centro_custo: t.centro_custo ? `${t.centro_custo} - ${t.centro_custo_nome || ''}` : '',
		origem: t.origem ? `${t.origem} - ${t.origem_nome || ''}` : '', destino: t.destino ? `${t.destino} - ${t.destino_nome || ''}` : '',
		pedido: t.pedido || '', producao: t.producao || '', historico: t.historico, itens: textoItens(t.itens), lotes: textoLotes(t.itens),
		situacao: t.situacao_texto, responsavel: t.responsavel ? `${t.responsavel} - ${t.responsavel_nome || ''}` : '', data_efetuacao: dataBr(t.data_efetuacao),
		data_transferencia: t.data_transferencia || '', recebedor: t.recebedor ? `${t.recebedor} - ${t.recebedor_nome || ''}` : '',
	};
}

/** Confere os setores (existentes, ativos, de empresas liberadas). Devolve { origem, destino } e acrescenta os problemas. */
async function conferirSetores(req, origem, destino, problemas, contexto = 'gravar') {
	const lista = await setoresDoUsuario(req);
	const todos = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores WHERE CODIGO IN (:c)`, { c: [numero(origem) || -1, numero(destino) || -1] });
	const achar = (c) => todos.find((s) => numero(s.codigo) === numero(c));
	const saida = {};
	for (const [campo, rotulo, codigo] of [['origem', 'o setor de origem', origem], ['destino', 'o setor de destino', destino]]) {
		if (!numero(codigo)) { problemas.push(`Escolha ${rotulo}.`); continue; }
		const s = achar(codigo);
		if (!s) { problemas.push(`${rotulo[0].toUpperCase()}${rotulo.slice(1)} (${codigo}) não existe.`); continue; }
		if (!lista.some((l) => numero(l.codigo) === numero(codigo))) {
			throw new ErroTransf(403, `Você não tem acesso ao setor ${s.codigo} - ${s.nome} (empresa ${s.filial}): ele é de uma empresa não liberada para você em Colaboradores &gt; Liberação de filial.`);
		}
		if (s.ativo === 'N') problemas.push(`${rotulo[0].toUpperCase()}${rotulo.slice(1)} ${s.codigo} - ${s.nome} está inativo: ${contexto === 'efetuar' ? 'altere a transferência e escolha' : 'escolha'} um setor ativo.`);
		saida[campo] = s;
	}
	if (numero(origem) && numero(origem) === numero(destino)) problemas.push('Os setores de origem e de destino devem ser diferentes.');
	return saida;
}

/**
 * Confere os itens (produto existente, ativo, sem repetir, quantidade, unidade, casas, lotes) e a OP. Devolve as linhas
 * prontas para o serviço e acrescenta os problemas.
 */
async function conferirItens(req, { itens, casas, producao, codigo, problemas, contexto = 'gravar', semLotes = false }) {
	const ids = itens.map((it) => pk(it.produto));
	const dados = new Map((await dadosProdutos(ids, 0)).map((p) => [p.codigo, p]));
	const vistos = new Map();
	const indice = await indiceSistema();
	const linhas = [];
	itens.forEach((it, i) => {
		const n = i + 1;
		const codigoProd = pk(it.produto);
		const p = dados.get(codigoProd);
		if (!p) { problemas.push(`Produto ${n}: escolha um produto existente.`); return; }
		const rotulo = `Produto ${n} (${p.codigo} - ${p.descricao})`;
		if (vistos.has(p.codigo)) { problemas.push(`${rotulo}: o produto já está na linha ${vistos.get(p.codigo)} (o mesmo produto não se repete na transferência).`); return; }
		vistos.set(p.codigo, n);
		if (p.ativo === 'N') problemas.push(`${rotulo}: o produto está inativo (Cadastro de produtos): ${contexto === 'efetuar' ? 'tire-o da transferência ou reative o produto' : 'escolha um produto ativo'}.`);
		const quantidade = Number(String(it.quantidade ?? '').replace(',', '.'));
		if (!Number.isFinite(quantidade) || !(quantidade > 0)) { problemas.push(`${rotulo}: a quantidade deve ser maior que zero.`); return; }
		const u = texto(it.unidade) || !p.unidades.length ? movinterno.unidadeDoItem(p.unidades, it.unidade) : p.unidade_padrao;
		if (!u) { problemas.push(`${rotulo}: a unidade ${texto(it.unidade) || '(vazia)'} não é uma unidade do produto (Cadastro de produtos > Unidades de medida).`); return; }
		const msg = unidades.conferirQuantidade({ quantidade, unidade: u, casas, rotulo: `${rotulo}: a quantidade` });
		if (msg) problemas.push(msg);
		// Solicitação pelo aplicativo (semLotes): fica sem lotes; quem efetua no SAX Web altera e escolhe os lotes da origem
		const lotes = !semLotes && Array.isArray(it.lotes) && it.lotes.length ? it.lotes : null;
		if (p.controla_lote === 'S' && !lotes && !semLotes) {
			problemas.push(contexto === 'efetuar'
				? `${rotulo}: o produto controla lote/série e a transferência não tem os lotes escolhidos: altere a transferência e escolha os lotes da quantidade ${qtd(quantidade)} no setor de origem antes de efetuar.`
				: `${rotulo}: o produto controla lote/série; escolha os lotes da quantidade ${qtd(quantidade)} no setor de origem.`);
		}
		if (p.controla_lote !== 'S' && lotes) problemas.push(`${rotulo}: o produto não controla lote/série; retire os lotes.`);
		const op = numero(it.ordem_producao) || numero(producao);
		linhas.push({
			produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo, controlaLote: p.controla_lote, quantidade: n7(quantidade), unidade: u.sigla,
			fator: numero(u.fator_qtde) || 1, quantidadeBase: n7(quantidade * (numero(u.fator_qtde) || 1)), unidadeBase: p.unidade_base || u.sigla,
			custo: unidades.custoDoMovimento(p, { indice }).custoMedio, ordemProducao: op, lotes: p.controla_lote === 'S' ? lotes : undefined,
		});
	});
	// OP: produto no empenho e quantidade até o disponível (empenho − transferências em aberto e efetuadas da OP)
	const porOp = new Map();
	linhas.filter((l) => l.ordemProducao).forEach((l) => { if (!porOp.has(l.ordemProducao)) porOp.set(l.ordemProducao, []); porOp.get(l.ordemProducao).push(l); });
	for (const [op, ls] of porOp) {
		const ordem = await lerOp(op);
		if (!ordem) { problemas.push(`A ordem de produção ${op} não existe.`); continue; }
		const empenho = await empenhoDaOp(op, codigo);
		for (const l of ls) {
			const e = empenho.get(l.produto);
			if (!e) { problemas.push(`O produto ${l.produto} - ${l.descricao} não está no empenho da ordem de produção ${ordem.cod_producao || op}.`); continue; }
			if (l.quantidadeBase - e.disponivel > 1e-7) problemas.push(`O produto ${l.produto} - ${l.descricao}: a quantidade (${qtd(l.quantidadeBase)} ${l.unidadeBase}) é maior que a disponível na ordem de produção ${ordem.cod_producao || op} (${qtd(Math.max(e.disponivel, 0))}: empenho ${qtd(e.empenho)}, já transferido ${qtd(e.transferido)}).`);
		}
	}
	return linhas;
}

/** Valida o corpo da gravação e devolve os dados para o serviço (ou lança 422 com a lista). */
/**
 * app = true (solicitação pelo aplicativo): data de hoje, sem pedido e sem lotes (quem efetua no SAX Web altera e
 * escolhe os lotes da origem); a OP segue a mesma regra da web (obrigatória sem a 053.12, item no empenho e no disponível).
 */
async function prepararGravacao(req, b, codigo = 0, { app = false } = {}) {
	const problemas = [];
	const historico = texto(b.historico);
	const data = app || b.data_mov === undefined || b.data_mov === '' ? hoje() : dataIso(b.data_mov);
	if (!data) problemas.push('Informe uma data válida.');
	const requerente = pk(b.requerente) || numero(req.userId);
	const [rq] = requerente ? await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: requerente }) : [];
	if (!rq) problemas.push('Escolha o requerente (um colaborador cadastrado).');
	const centro = pk(b.centro_custo);
	if (centro) {
		const [cc] = await consultar(`SELECT CODIGO FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, { c: centro });
		if (!cc) problemas.push(`O centro de custo ${centro} não existe.`);
	}
	if (!historico) problemas.push('Informe o histórico da transferência.');
	if (historico.length > movinterno.MAX_HISTORICO) problemas.push(`O histórico aceita até ${movinterno.MAX_HISTORICO} caracteres.`);
	const setores = await conferirSetores(req, b.origem, b.destino, problemas);
	const pedido = app ? 0 : pk(b.pedido);
	if (pedido && !(await lerPedido(req, pedido))) problemas.push(`O pedido ${pedido} não existe ou é de uma empresa não liberada para você.`);
	const producao = pk(b.producao);
	if (!producao && !(await tem(req, P.OP_DISPENSADA))) {
		problemas.push(`Informe a ordem de produção: ela é obrigatória para você (sem a permissão 053.12, como no MaestriaTech desktop).`);
	}
	const itens = Array.isArray(b.itens) ? b.itens : [];
	if (!itens.length) problemas.push('Informe ao menos um produto.');
	if (itens.length > MAX_ITENS) problemas.push(`Uma transferência aceita até ${MAX_ITENS} produtos.`);
	const casas = setores.origem ? await casasDaEmpresa(setores.origem.filial) : 7;
	const linhas = itens.length && itens.length <= MAX_ITENS ? await conferirItens(req, { itens, casas, producao, codigo, problemas, semLotes: app }) : [];
	if (problemas.length) throw new ErroTransf(422, problemas.join(' '), { problemas });
	return {
		setores, linhas,
		dados: {
			codigo, tipoMov: 'T', dataMov: data, requerente, centroCusto: centro, origem: setores.origem.codigo, destino: setores.destino.codigo, pedido, producao, historico,
			itens: linhas.map((l) => ({ produto: l.produto, quantidade: l.quantidade, unidade: l.unidade, custo: l.custo, ordemProducao: l.ordemProducao, lotes: l.lotes })),
		},
	};
}

module.exports.criar = async function (req, res) {
	try {
		const app = marcarOrigemApp(req);
		if (!await exigir(req, res, P.NOVO, 'incluir transferências entre setores')) return;
		const b = req.body || {};
		const { linhas, dados } = await prepararGravacao(req, b, 0, { app });
		let saldo;
		if (app) {
			// Aplicativo: é só a solicitação; o saldo não bloqueia nem pede confirmação (a regra vale ao efetuar), só avisa
			const conf = await conferirSaldo(dados.origem, linhas, 0);
			saldo = { avisos: [...conf.insuficientes.map((t) => `Estoque insuficiente hoje: ${t}`), ...conf.abaixoReservado] };
			const semLote = linhas.filter((l) => l.controlaLote === 'S').map((l) => `${l.produto} - ${l.descricao}`);
			if (semLote.length) saldo.avisos.push(`Controla lote/série (os lotes da origem são escolhidos no MaestriaTech antes de efetuar): ${semLote.join(', ')}.`);
		} else {
			saldo = await regraDoSaldo(req, { origem: dados.origem, itens: linhas, codigo: 0, confirmado: !!b.confirmar_saldo, acao: 'gravar a transferência' });
		}
		const r = await principal.transaction((transaction) => movinterno.gravar(dados, { transaction, req, exigirLotes: !app }));
		const depois = await retrato(req, r.codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: r.codigo, acao: 'I', rotulos: ROTULOS, depois, descricao: `transferência ${r.codigo} incluída${app ? ' pelo aplicativo' : ''}` });
		res.status(201).json({ message: `Transferência ${r.codigo} gravada em aberto.`, codigo: r.codigo, situacao: 'A', avisos: [...saldo.avisos, ...r.avisos] });
	} catch (e) {
		responderErro(res, e, 'gravar a transferência');
	}
};

module.exports.alterar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.ALTERAR, 'alterar transferências entre setores')) return;
		const codigo = pk(req.params.codigo);
		const atual = await lerTransferencia(req, codigo);
		if (!atual) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		if (atual.situacao !== 'A') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[atual.situacao] || atual.situacao).toLowerCase()}: só é possível alterar uma transferência em aberto.` });
		const b = req.body || {};
		const { linhas, dados } = await prepararGravacao(req, b, codigo);
		const saldo = await regraDoSaldo(req, { origem: dados.origem, itens: linhas, codigo, confirmado: !!b.confirmar_saldo, acao: 'gravar a transferência' });
		const antes = await retrato(req, codigo);
		const r = await principal.transaction((transaction) => movinterno.gravar(dados, { transaction, req }));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois });
		res.json({ message: `Transferência ${codigo} alterada.`, codigo, avisos: [...saldo.avisos, ...r.avisos] });
	} catch (e) {
		responderErro(res, e, 'alterar a transferência');
	}
};

/* ------------------------------------------------------------------ efetuar, cancelar, estornar, copiar */

/** Balanço aberto ou encerrado depois de agora na origem e no destino, para cada produto (trava do desktop). */
async function conferirBalanco(itens, setores, transaction) {
	const problemas = [];
	for (const it of itens) {
		for (const s of setores) {
			const msg = await balanco.bloqueio({ marca: it.marca, grupo: it.grupo, setor: s, produto: it.produto }, { transaction });
			if (msg) problemas.push(`${it.produto} - ${it.descricao || ''} (setor ${s}): ${msg}`);
		}
	}
	return [...new Set(problemas)];
}

module.exports.efetuar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.EFETUAR, 'efetuar transferências entre setores')) return;
		if (!await exigir(req, res, P.RESPONSAVEL, 'efetuar a transferência sendo o responsável (o MaestriaTech não pede a senha de outro usuário)')) return;
		const codigo = pk(req.params.codigo);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		if (t.situacao !== 'A') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[t.situacao] || t.situacao).toLowerCase()}: só é possível efetuar uma transferência em aberto.` });
		await efetuarTransferencia(req, res, t, {});
	} catch (e) {
		responderErro(res, e, 'efetuar a transferência');
	}
};

/**
 * POST /transferencia_setores/bipar { codigo, confirmar_saldo }: bip do código de barras da requisição impressa (o número
 * da transferência). Efetua como o botão Efetuar (mesmas permissões, revalidação, regra do saldo, rotina única e
 * auditoria), sem a pergunta de confirmação, e grava quem recebeu (o usuário logado) em RECEBEDOR_ID, como o
 * "Bipar requisição" do SAX desktop (TransferenciaEntreSetores.pas). A empresa precisa ter a coluna
 * (scripts_banco/script_movinterno_datas_recebedor.sql).
 */
module.exports.bipar = async function (req, res) {
	try {
		marcarOrigemApp(req); // aplicativo (canal: 'APP'): vai para a auditoria e o log
		if (!await exigir(req, res, P.EFETUAR, 'efetuar transferências entre setores')) return;
		if (!await exigir(req, res, P.RESPONSAVEL, 'efetuar a transferência sendo o responsável (o MaestriaTech não pede a senha de outro usuário)')) return;
		const lido = texto((req.body || {}).codigo);
		if (!/^\d{1,10}$/.test(lido) || !numero(lido)) return res.status(422).json({ message: 'Código de barras inválido: bipe o código da requisição impressa (só números).', problemas: ['codigo'] });
		if (!(await colunasOpcionais()).has('RECEBEDOR_ID')) {
			return res.status(422).json({ message: 'O banco desta empresa ainda não tem o campo de quem recebeu a transferência: peça para aplicar o script script_movinterno_datas_recebedor.sql.' });
		}
		const codigo = numero(lido);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.`, codigo });
		if (t.situacao === 'E') return res.status(409).json({ message: `A transferência ${codigo} já foi efetuada${t.data_transferencia ? ` em ${t.data_transferencia}` : ''}${t.recebedor_nome ? ` (recebida por ${t.recebedor_nome})` : ''}.`, codigo, situacao: t.situacao });
		if (t.situacao !== 'A') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[t.situacao] || t.situacao).toLowerCase()}: só é possível efetuar uma transferência em aberto.`, codigo, situacao: t.situacao });
		await efetuarTransferencia(req, res, t, { recebedor: numero(req.userId), bip: true });
	} catch (e) {
		responderErro(res, e, 'efetuar a transferência pelo código de barras');
	}
};

/** Efetivação comum do botão Efetuar e do bip (t = transferência em aberto já lida e visível ao usuário). */
async function efetuarTransferencia(req, res, t, { recebedor = 0, bip = false }) {
	const codigo = t.codigo;
	{
		const b = req.body || {};
		// Revalida tudo como na gravação (setores e produtos ativos, unidade, casas, lotes, OP), com o que está gravado
		const problemas = [];
		const setores = await conferirSetores(req, t.origem, t.destino, problemas, 'efetuar');
		if (!t.producao && !(await tem(req, P.OP_DISPENSADA))) problemas.push('Informe a ordem de produção antes de efetuar: ela é obrigatória para você (sem a permissão 053.12, como no MaestriaTech desktop). Altere a transferência.');
		const casas = setores.origem ? await casasDaEmpresa(setores.origem.filial) : 7;
		const itens = t.itens.map((it) => ({ produto: it.produto, quantidade: it.quantidade, unidade: it.unidade, ordem_producao: it.ordem_producao, lotes: it.lotes.map((l) => ({ lote_serie_id: l.lote_serie, quantidade: l.quantidade })) }));
		const linhas = itens.length ? await conferirItens(req, { itens, casas, producao: t.producao, codigo, problemas, contexto: 'efetuar' }) : [];
		if (!itens.length) problemas.push('A transferência não tem produtos.');
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });
		const bloqueios = await conferirBalanco(linhas, [t.origem, t.destino]);
		if (bloqueios.length) return res.status(422).json({ message: bloqueios.join(' '), problemas: bloqueios });
		const saldo = await regraDoSaldo(req, { origem: t.origem, itens: linhas, codigo, confirmado: !!b.confirmar_saldo, acao: 'efetuar a transferência' });

		const antes = await retrato(req, codigo);
		const r = await principal.transaction(async (transaction) => {
			const travas = await conferirBalanco(linhas, [t.origem, t.destino], transaction);
			if (travas.length) throw new ErroTransf(422, travas.join(' '), { problemas: travas });
			return movinterno.efetuar(codigo, {
				transaction, req, responsavel: numero(req.userId), indice: await indiceSistema(), casasQtde: casas,
				// Com a 053.07 a saída com saldo insuficiente é aceita mesmo com "Estoque negativo > Permitir? = Não" da empresa
				liberarNegativo: (await tem(req, P.SEM_SALDO)) ? [P.SEM_SALDO] : [],
				recebedor,
			});
		});
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, {
			tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois,
			descricao: `transferência ${codigo} efetuada${bip ? ' pelo código de barras (recebida pelo usuário que bipou)' : ''}${saldo.avisos.length ? ' (com aviso de saldo confirmado)' : ''}`,
		});
		res.json({ message: `Transferência ${codigo} efetuada: o estoque saiu de ${t.origem_nome} e entrou em ${t.destino_nome}.`, codigo, origem_nome: t.origem_nome, destino_nome: t.destino_nome, ...(bip ? { recebedor } : {}), avisos: [...saldo.avisos, ...r.avisos] });
	}
}

module.exports.cancelar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CANCELAR, 'cancelar transferências entre setores')) return;
		const codigo = pk(req.params.codigo);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		if (t.situacao !== 'A') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[t.situacao] || t.situacao).toLowerCase()}: só é possível cancelar uma transferência em aberto${t.situacao === 'E' ? ' (a efetuada é estornada)' : ''}.` });
		const antes = await retrato(req, codigo);
		await principal.transaction((transaction) => movinterno.cancelar(codigo, { transaction, responsavel: numero(req.userId) }));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois, descricao: `transferência ${codigo} cancelada` });
		res.json({ message: `Transferência ${codigo} cancelada (o estoque não foi movimentado).`, codigo });
	} catch (e) {
		responderErro(res, e, 'cancelar a transferência');
	}
};

module.exports.estornar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CANCELAR, 'estornar transferências entre setores')) return;
		const codigo = pk(req.params.codigo);
		const motivo = texto((req.body || {}).motivo);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		if (t.situacao !== 'E') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[t.situacao] || t.situacao).toLowerCase()}: só é possível estornar uma transferência efetuada${t.situacao === 'A' ? ' (a em aberto é cancelada)' : ''}.` });
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do estorno.', campos: ['motivo'] });
		if (motivo.length > 200) return res.status(422).json({ message: 'O motivo aceita até 200 caracteres.', campos: ['motivo'] });
		const produtos = await dadosProdutos(t.itens.map((i) => i.produto), 0);
		const bloqueios = await conferirBalanco(produtos.map((p) => ({ produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo })), [t.origem, t.destino]);
		if (bloqueios.length) return res.status(422).json({ message: bloqueios.join(' '), problemas: bloqueios });
		const antes = await retrato(req, codigo);
		const r = await principal.transaction((transaction) => movinterno.estornar(codigo, {
			transaction, req, responsavel: numero(req.userId), motivo, liberarNegativo: [P.SEM_SALDO],
		}));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois, descricao: `transferência ${codigo} estornada: ${motivo}` });
		res.json({ message: `Transferência ${codigo} estornada: o estoque voltou para ${t.origem_nome}.`, codigo, avisos: r.avisos });
	} catch (e) {
		responderErro(res, e, 'estornar a transferência');
	}
};

module.exports.copiar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.NOVO, 'copiar transferências entre setores (a cópia é uma transferência nova)')) return;
		const codigo = pk(req.params.codigo);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		const historico = `Cópia da transferência ${codigo}: ${t.historico}`.slice(0, movinterno.MAX_HISTORICO);
		const r = await principal.transaction((transaction) => movinterno.copiar(codigo, { transaction, req, historico }));
		const depois = await retrato(req, r.codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: r.codigo, acao: 'I', rotulos: ROTULOS, depois, descricao: `cópia da transferência ${codigo}` });
		res.status(201).json({ message: `Transferência ${codigo} copiada para a transferência ${r.codigo}, em aberto.`, codigo: r.codigo, avisos: r.avisos });
	} catch (e) {
		responderErro(res, e, 'copiar a transferência');
	}
};

/**
 * Reimprimir a requisição: DATA_IMPRESSAO volta a nula e o serviço de impressão (imprimir_requisicao.exe) a imprime de
 * novo; a nova data é gravada por ele ao imprimir. Permissão 053.04 (a mesma do relatório da requisição). A data da
 * impressão anterior vai para a auditoria. 404 não encontrada, 409 cancelada/estornada, 422 empresa sem o script ou
 * requisição sem DATA_REQUISICAO (o serviço só imprime requisição com ela).
 */
module.exports.reimprimir = async function (req, res) {
	try {
		if (!await exigir(req, res, P.RELATORIOS, 'reimprimir a requisição de transferência entre setores')) return;
		const codigo = pk(req.params.codigo);
		const t = await lerTransferencia(req, codigo);
		if (!t) return res.status(404).json({ message: `Transferência ${codigo} não encontrada ou de um setor de empresa não liberada para você.` });
		const opc = await colunasOpcionais();
		if (!opc.has('DATA_IMPRESSAO') || !opc.has('DATA_REQUISICAO')) return res.status(422).json({ message: 'O banco desta empresa ainda não tem as colunas DATA_REQUISICAO e DATA_IMPRESSAO da movinterno (scripts_banco/script_movinterno_datas_recebedor.sql).' });
		if (t.situacao !== 'A' && t.situacao !== 'E') return res.status(409).json({ message: `A transferência ${codigo} está ${(filtros.SITUACOES[t.situacao] || t.situacao).toLowerCase()}: o serviço de impressão só imprime requisição aberta ou efetuada.` });
		if (!t.data_requisicao) return res.status(422).json({ message: `A transferência ${codigo} não tem data de requisição (é anterior ao serviço de impressão): ele não a imprime.` });
		const anterior = t.data_impressao || '';
		if (!await movinterno.desmarcarImpressao(principal, codigo)) {
			return res.json({ message: `A requisição ${codigo} já está aguardando a impressão.`, codigo, reimpressao: false });
		}
		await auditoria.registrar(req, {
			tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: codigo, acao: 'A', rotulos: { impressao: 'Impressão em' },
			antes: { impressao: anterior }, depois: { impressao: '' }, descricao: `requisição ${codigo} marcada para reimpressão${anterior ? ` (impressa em ${anterior})` : ''}`,
		});
		res.json({ message: `Requisição ${codigo} marcada para reimpressão: o serviço de impressão a imprime em instantes.`, codigo, reimpressao: true, impressao_anterior: anterior || null });
	} catch (e) {
		responderErro(res, e, 'marcar a requisição para reimpressão');
	}
};

/* ------------------------------------------------------------------ relatório da transferência (PDF) */

module.exports.relatorio = async function (req, res) {
	try {
		if (!await exigir(req, res, P.RELATORIOS, 'emitir o relatório de transferências entre setores')) return;
		const codigos = String(req.query.codigos || req.params.codigo || '').split(',').map(pk).filter(Boolean).slice(0, 50);
		const pedido = String(req.query.valores || '');
		const valores = pedido === 'custo' && await tem(req, P.CUSTO) ? 'custo' : pedido === 'preco' && await tem(req, P.PRECO) ? 'preco' : '';
		const saida = [];
		for (const c of codigos) {
			const t = await lerTransferencia(req, c);
			if (!t) continue;
			const itens = itensParaTela(t.itens, valores === 'custo');
			if (valores === 'preco' && itens.length) {
				const precos = await consultar(`SELECT pt.PRODUTO produto, pt.PRECO preco FROM ${PUB()}.prod_tabprecos pt
					WHERE pt.PRODUTO IN (:p) AND pt.LIG_PROD_REFERENCIA = 0 AND pt.TABELA IN (SELECT CODIGO FROM ${PUB()}.tab_precos WHERE PADRAO = 'S')`, { p: itens.map((i) => i.produto) }).catch(() => []);
				const mapa = new Map(precos.map((x) => [numero(x.produto), numero(x.preco)]));
				itens.forEach((i) => { i.preco = n7(mapa.get(i.produto) || 0); i.valor_preco = n7(i.quantidade_base * i.preco); });
			}
			let op = null;
			if (t.producao) op = await lerOp(t.producao);
			saida.push({ ...t, itens, op: op ? { ...op, texto: textoOp(op) } : null });
		}
		if (!saida.length) return res.status(404).json({ message: 'Nenhuma transferência encontrada para o relatório.' });
		// Data e hora da 1ª impressão (como o SAX desktop e o serviço de PDF da requisição); falha aqui não impede o relatório
		await movinterno.marcarImpressao(principal, saida.map((t) => t.codigo)).catch((e) => console.error('[transferencia_setores] marcar impressão:', e.message));
		res.json({ valores, pedido_valores: pedido, data: saida });
	} catch (e) {
		responderErro(res, e, 'gerar o relatório da transferência');
	}
};

module.exports.PERMISSOES = P;
// Apoios usados também pela requisição (controllers/compra/requisicoes.js): posição no setor, produtos, casas, índice, balanço, pedido
module.exports.apoio = { dadosProdutos, semCusto, posicaoOrigem, casasDaEmpresa, indiceSistema, conferirBalanco, lerPedido, setoresDoUsuario, unidadePadrao, escLike };
// Gravação de uma transferência em aberto por outra tela (Compras > Necessidade de compra): mesma validação, saldo e auditoria
module.exports.gravacao = { prepararGravacao, conferirSaldo, retrato, responderErro, ErroTransf, ROTULOS: () => ROTULOS };
module.exports._teste = { conferirItens, prepararGravacao, regraDoSaldo, conferirSaldo, empenhoDaOp, unidadePadrao, ErroTransf, posicaoOrigem };
