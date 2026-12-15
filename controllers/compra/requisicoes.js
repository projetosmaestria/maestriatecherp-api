const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const movinterno = require('../../services/estoque/movinterno');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./requisicoes_filtros');
const transferencias = require('./transferencia_setores');

/*
 * Compras e Estoque > Requisições (desktop VENDAS/Requisicoes.pas, CadRequisicoes.pas e SetorBaixa.pas): requisição de
 * material para consumo. Cabeçalho em principal.movinterno (TIPO_MOV 'Q'), itens em prod_movint (quantidade na unidade
 * escolhida) e, ao efetuar, os lotes escolhidos no setor da baixa em lotes_series_movint, gravados pelo serviço comum
 * services/estoque/movinterno.js; o ESTOQUE só pela rotina única (services/estoque/movimento.js).
 *
 * Colunas (como o desktop): DESTINO = setor requisitante (quem pediu, obrigatório ao gravar); ORIGEM = setor da baixa
 * (de onde o estoque sai, escolhido ao efetuar; 0 antes disso); REQUERENTE = colaborador (cad_vend); RESPONSAVEL = quem
 * efetuou, cancelou ou estornou; DATA_AGUARDANDO = quando passou a "Aguardando entrada de saldo"; PEDIDO_ID = pedido de
 * onde os itens vieram.
 *
 *   GET  /requisicoes                     listagem (053.01): texto, situacao (A | R | E | C | X separados por vírgula;
 *                                         vazio = todas), destino, origem, requerente, centro_custo, data_inicial,
 *                                         data_final, codigos, avancado, colunas, ordem, offset, limit (-1 = todos),
 *                                         somente_total=1
 *   GET  /requisicoes/filtros             catálogo do filtro avançado (053.01)
 *   GET  /requisicoes/minhas              "Minhas solicitações" do aplicativo: requisições E transferências (campo tipo)
 *                                         do usuário (requerente ou quem incluiu), só leitura, paginado (053.01 ou
 *                                         053.02): tipo (Q | T | vazio), situacao, texto, offset, limit
 *   GET  /requisicoes/minhas/:codigo      uma das "minhas" (requisição ou transferência), com os itens
 *   GET  /requisicoes/setores             setores requisitantes: os das empresas liberadas, com o ativo (053.01 ou 053.02)
 *   GET  /requisicoes/setores_baixa       setores ativos de onde o usuário pode baixar (setores_vendedor; supervisor
 *                                         todos), das empresas liberadas (053.01)
 *   GET  /requisicoes/centros_custo       centros de custo (053.01 ou 053.02)
 *   GET  /requisicoes/requerentes?texto=  colaboradores ativos para o requerente (053.01 ou 053.02)
 *   GET  /requisicoes/produtos?setor=&produtos=1,2   unidades, unidade sugerida (fator 1), lote, inativo e, com o setor,
 *                                         saldo/estoque real/reservado nele (053.01 ou 053.02)
 *   GET  /requisicoes/pedidos?texto=      busca de pedidos; /pedidos/:id/itens  itens do pedido (sem lotes)
 *   GET  /requisicoes/tipo/:codigo        { tipo_mov } de uma movimentação interna (link do Log de usuário)
 *   GET  /requisicoes/:codigo             requisição com os itens e os lotes (053.01); /:codigo/resumo igual
 *   GET  /requisicoes/:codigo/relatorio?valores=custo|preco   dados do relatório (053.04; custo 053.08, preço 053.09)
 *   POST /requisicoes                     nova, em aberto (053.02; web e aplicativo)
 *   PUT  /requisicoes/:codigo             alterar em aberto ou aguardando (053.03)
 *   POST /:codigo/efetuar   (053.06) { setor_baixa, itens: [{ produto, lotes }], confirmar_saldo }
 *   POST /:codigo/aguardar  (053.05)  A → R          POST /:codigo/reabrir (053.05)  R → A
 *   POST /:codigo/cancelar  (053.05)  A ou R → C     POST /:codigo/estornar (053.05, { motivo })  E → X
 *   POST /:codigo/copiar    (053.02)
 *   Corpo da gravação: { data_mov, requerente, destino (ou setor_requisitante), centro_custo, pedido, historico,
 *     itens: [{ produto, quantidade, unidade }], canal: 'APP' (aplicativo; ou header x-origem: APP) }
 *
 * Regras (desktop + decisões de 10/11/2026): requerente (padrão o usuário; pode ser trocado por outro colaborador
 * cadastrado e ativo), setor requisitante obrigatório, ativo e de empresa liberada; centro de custo opcional; histórico
 * obrigatório; ao menos um produto, sem repetir, ativo, quantidade > 0 na unidade escolhida (a sugerida é a de fator 1;
 * casas de DECIMAL_PROD_QTDE da empresa do setor; unidade não fracionável = inteiro). Sem setor da baixa e sem lotes ao
 * gravar. Efetuar (053.06; o responsável é quem efetua, sem pedir a senha de outro usuário): em aberto ou aguardando,
 * setor da baixa ativo e liberado ao usuário (setores_vendedor, ou supervisor), lotes do produto que controla escolhidos
 * no setor da baixa, trava de balanço no setor da baixa (conferida de novo dentro da transação), saldo como nas
 * transferências (acima do estoque real bloqueia sem a 053.07 e pede confirmação com ela; abaixo do reservado em
 * orçamentos pede confirmação; respeita "Permitir estoque negativo"): só a saída do setor da baixa (mvto TIPO 'Q').
 * Estornar (053.05, motivo): lançamentos inversos devolvendo ao setor da baixa, com os lotes. Não há exclusão (só
 * cancelar ou estornar), como o desktop; "Corrigir movimentos" (053.10) não existe no SAX Web.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > Movimentação interna > 053
const P = {
	CONSULTAR: '053.01', NOVO: '053.02', ALTERAR: '053.03', RELATORIOS: '053.04', CANCELAR: '053.05', EFETUAR: '053.06',
	SEM_SALDO: '053.07', CUSTO: '053.08', PRECO: '053.09',
};
const NOMES_PERMISSAO = {
	'053.01': 'Consultar', '053.02': 'Novo', '053.03': 'Alterar', '053.04': 'Relatórios', '053.05': 'Cancelar', '053.06': 'Efetuar',
	'053.07': 'Efetuar com estoque insuficiente na origem', '053.08': 'Visualizar relatório com o custo médio do produto',
	'053.09': 'Visualizar relatório com o preço de venda do produto',
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Movimentação interna &gt; 053 - Requisições e Transferências';
const caminho = (codigo) => `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>`;

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const XLOG = () => bancoEmpresa.banco('xlog');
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
const apoio = () => transferencias.apoio;
const ENTIDADE = 'Requisição';

class ErroReq extends Error {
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

/** Consulta de apoio do formulário e do aplicativo: basta poder consultar (053.01) ou incluir (053.02). */
async function exigirConsultaOuNovo(req, res) {
	if (await tem(req, P.CONSULTAR) || await tem(req, P.NOVO)) return true;
	res.status(403).json({ message: `Você não tem permissão para consultar nem incluir requisições.${caminho(P.NOVO)}`, permissao: P.NOVO });
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroReq) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[requisicoes] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Aplicativo: corpo canal = APP (ou origem = APP) ou header x-origem = APP (vai para a auditoria e o log de estoque). */
function marcarOrigem(req) {
	const b = req.body || {};
	const app = [b.canal, b.origem, req.headers && req.headers['x-origem']].some((v) => String(v || '').toUpperCase() === 'APP');
	if (app) req.origemAuditoria = 'APP';
	return app;
}

/* ------------------------------------------------------------------ apoio */

/**
 * Visibilidade (Colaboradores > Liberação de filial): setor requisitante de empresa liberada e, depois de efetuada, o
 * setor da baixa também (antes de efetuar não há setor da baixa).
 */
async function condicaoVisivel(req) {
	const baixa = await filiais.condicao(req, 'so.FILIAL');
	return `${await filiais.condicao(req, 'sd.FILIAL')}${baixa ? ` AND (IFNULL(r.ORIGEM, 0) = 0${baixa.replace(/^ AND /, ' OR ')})` : ''}`;
}

const ehLivre = (req) => !!(req && (req.restrito || helper.ehSupervisor(req.supervisor)));

/**
 * Setores de onde o usuário pode baixar (SetorBaixa.pas): ativos, das empresas liberadas e, para quem não é
 * supervisor, só os de Colaboradores > Setores (setores_vendedor) com acesso (PADRAO = 'N' é "não tem acesso" pelo
 * comentário da coluna; o desktop só conferia se a linha existia).
 */
async function setoresDaBaixa(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	const livre = ehLivre(req);
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s
		WHERE s.CODIGO > 0 AND IFNULL(s.ATIVO, 'S') <> 'N'${cond}
		${livre ? '' : `AND s.CODIGO IN (SELECT sv.COD_SETOR FROM ${PUB()}.setores_vendedor sv WHERE sv.VENDEDOR = :usuario AND IFNULL(sv.PADRAO, 'S') <> 'N')`} ORDER BY s.NOME`,
	{ usuario: numero(req && req.userId) });
}

/* ------------------------------------------------------------------ setor da baixa: saldo */

/**
 * Regra do saldo no setor da baixa (decisão 4, a mesma das transferências): sem a 053.07, quantidade acima do estoque
 * real bloqueia (403 com o caminho); com ela, ou com o saldo abaixo do reservado em orçamentos, pede confirmação (409,
 * confirmar: 'saldo') até o front reenviar com confirmar_saldo. itens: [{ produto, descricao, quantidadeBase, unidadeBase }].
 */
async function regraDoSaldo(req, { setor, itens, confirmado }) {
	const pos = await apoio().posicaoOrigem(setor, itens.map((i) => i.produto), 0);
	const insuficientes = [];
	const abaixoReservado = [];
	for (const it of itens) {
		const p = pos.get(numero(it.produto)) || { real: 0, reservado: 0 };
		const nome = `${it.produto} - ${it.descricao}`;
		const depois = n7(p.real - it.quantidadeBase);
		if (it.quantidadeBase - p.real > 1e-7) insuficientes.push(`${nome}: baixar ${qtd(it.quantidadeBase)} ${it.unidadeBase} com estoque real ${qtd(p.real)} no setor da baixa (ficaria ${qtd(depois)}).`);
		else if (p.reservado > 0 && depois < p.reservado - 1e-7) abaixoReservado.push(`${nome}: o saldo do setor da baixa ficará ${qtd(depois)} ${it.unidadeBase}, menos que os ${qtd(p.reservado)} reservados em orçamentos em aberto.`);
	}
	const liberado = await tem(req, P.SEM_SALDO);
	if (insuficientes.length && !liberado) {
		throw new ErroReq(403, `Você não tem permissão para efetuar a requisição com quantidade maior que o estoque real do setor da baixa:<ul>${insuficientes.map((t) => `<li>${t}</li>`).join('')}</ul>${caminho(P.SEM_SALDO)}`, { permissao: P.SEM_SALDO, problemas: insuficientes });
	}
	const avisos = [...insuficientes.map((t) => `Estoque insuficiente: ${t}`), ...abaixoReservado];
	if (avisos.length && !confirmado) {
		throw new ErroReq(409, insuficientes.length ? 'Há produtos com estoque insuficiente no setor da baixa. Deseja continuar?' : 'O saldo do setor da baixa não vai atender os orçamentos em aberto. Deseja continuar?', { confirmar: 'saldo', avisos });
	}
	return { liberado: insuficientes.length > 0 && liberado, avisos };
}

/* ------------------------------------------------------------------ consultas de apoio (web e aplicativo) */

module.exports.produtos = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const setor = numero(req.query.setor || req.query.origem);
		let casas = 7;
		if (setor) {
			const [s] = await consultar(`SELECT FILIAL FROM ${PRI()}.setores WHERE CODIGO = :o`, { o: setor });
			if (s) casas = await apoio().casasDaEmpresa(s.FILIAL);
		}
		const ids = String(req.query.produtos || '').split(',').map((x) => pk(x.trim()));
		res.json({ casas, data: await apoio().semCusto(req, await apoio().dadosProdutos(ids, setor, 0)) });
	} catch (e) {
		responderErro(res, e, 'consultar os produtos da requisição');
	}
};

module.exports.setores = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const lista = await apoio().setoresDoUsuario(req);
		res.json({ data: req.query.ativo === 'S' ? lista.filter((s) => s.ativo !== 'N') : lista });
	} catch (e) {
		responderErro(res, e, 'consultar os setores');
	}
};

module.exports.setoresBaixa = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições')) return;
		res.json({ data: await setoresDaBaixa(req), supervisor: ehLivre(req) });
	} catch (e) {
		responderErro(res, e, 'consultar os setores da baixa');
	}
};

module.exports.centrosCusto = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const lista = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.centro_custo ORDER BY NOME`);
		res.json({ data: req.query.ativo === 'S' ? lista.filter((c) => c.ativo !== 'N') : lista });
	} catch (e) {
		responderErro(res, e, 'consultar os centros de custo');
	}
};

/** Colaboradores ativos para o requerente (busca por nome, apelido ou código), com o total, para o aplicativo. */
module.exports.requerentes = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const t = texto(req.query.texto).slice(0, 60);
		const repl = { t: apoio().escLike(t), n: numero(t), lim: Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100), off: Math.max(parseInt(req.query.offset, 10) || 0, 0) };
		const from = `FROM ${PUB()}.cad_vend v WHERE IFNULL(v.ATIVO, 'S') <> 'N'${t ? ' AND (v.NOME LIKE :t OR v.APELIDO LIKE :t OR v.CODIGO = :n)' : ''}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${from}`, repl);
		const data = await consultar(`SELECT v.CODIGO codigo, TRIM(v.NOME) nome, NULLIF(TRIM(v.APELIDO), '') apelido, NULLIF(TRIM(v.FUNCAO), '') funcao
			${from} ORDER BY v.CODIGO = ${numero(req.userId)} DESC, v.NOME LIMIT :lim OFFSET :off`, repl);
		res.json({ total: numero(tot.total), data });
	} catch (e) {
		responderErro(res, e, 'consultar os colaboradores');
	}
};

module.exports.pedidos = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições')) return;
		const t = texto(req.query.texto).slice(0, 60);
		const repl = { t: apoio().escLike(t), n: numero(t), lim: Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100), off: Math.max(parseInt(req.query.offset, 10) || 0, 0) };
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

/** Itens do pedido (pro_orca), um por produto (o mesmo produto em várias linhas soma), sem lotes: a requisição escolhe os lotes ao efetuar. */
module.exports.itensPedido = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições')) return;
		const pedido = await apoio().lerPedido(req, pk(req.params.id));
		if (!pedido) return res.status(404).json({ message: 'Pedido não encontrado ou de uma empresa não liberada para você.' });
		const itens = await consultar(`SELECT po.SEQUENCIA sequencia, po.PRODUTO produto, po.QUANTIDADE quantidade, TRIM(po.UNIDADE) unidade
			FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = :p ORDER BY po.SEQUENCIA`, { p: pedido.codigo });
		const dados = new Map((await apoio().dadosProdutos(itens.map((i) => i.produto), 0)).map((p) => [p.codigo, p]));
		const porProduto = new Map();
		const outrasUnidades = [];
		for (const i of itens) {
			const p = dados.get(numero(i.produto));
			if (!p) continue;
			const atual = porProduto.get(p.codigo);
			if (atual && texto(atual.unidade).toUpperCase() === texto(i.unidade).toUpperCase()) atual.quantidade = n7(atual.quantidade + numero(i.quantidade));
			else if (atual) outrasUnidades.push(`${p.codigo} - ${p.descricao} (${qtd(i.quantidade)} ${texto(i.unidade)})`);
			else porProduto.set(p.codigo, { ...p, quantidade: n7(i.quantidade), unidade: texto(i.unidade), lotes: [] });
		}
		res.json({ pedido: { ...pedido, historico: `Pedido: ${pedido.codigo}` }, data: [...porProduto.values()], ignorados: outrasUnidades });
	} catch (e) {
		responderErro(res, e, 'consultar os itens do pedido');
	}
};

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.movinterno r
	LEFT JOIN ${PUB()}.cad_vend rq ON rq.CODIGO = r.REQUERENTE
	LEFT JOIN ${PUB()}.cad_vend rp ON rp.CODIGO = r.RESPONSAVEL AND r.RESPONSAVEL > 0
	LEFT JOIN ${PRI()}.setores so ON so.CODIGO = r.ORIGEM AND r.ORIGEM > 0
	LEFT JOIN ${PRI()}.setores sd ON sd.CODIGO = r.DESTINO
	LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = r.CENTRO_CUSTO AND r.CENTRO_CUSTO > 0`;

/** Incluída pelo usuário (log de alterações do SAX Web): usada em "Minhas requisições". */
const CRIADA_POR = () => `EXISTS (SELECT 1 FROM ${XLOG()}.log_alteracao la WHERE la.TABELA = 'movinterno' AND la.REGISTRO_ID = CAST(r.CODIGO AS CHAR) AND la.ACAO = 'I' AND la.USUARIO_ID = :usuario_logado)`;

function condicaoTexto(q, where, repl) {
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = apoio().escLike(t);
		const ou = [`rq.NOME LIKE :t${i}`, `rq.APELIDO LIKE :t${i}`, `rp.NOME LIKE :t${i}`, `so.NOME LIKE :t${i}`, `sd.NOME LIKE :t${i}`, `r.HISTORICO LIKE :t${i}`, `cc.NOME LIKE :t${i}`,
			`EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmt JOIN ${PUB()}.cad_prod pt ON pt.CODIGO = pmt.PRODUTO WHERE pmt.CODIGO = r.CODIGO AND (pt.DESCRICAO LIKE :t${i} OR pt.NUM_ORIGINAL LIKE :t${i} OR pt.NUM_FABRICANTE LIKE :t${i}))`];
		if (/^\d+$/.test(t)) {
			repl[`n${i}`] = Number(t);
			ou.push(`r.CODIGO = :n${i}`, `r.PEDIDO_ID = :n${i}`, `EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmn WHERE pmn.CODIGO = r.CODIGO AND pmn.PRODUTO = :n${i})`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
}

async function condicoes(req, q, permitido) {
	const where = ["r.TIPO_MOV = 'Q'"];
	const repl = {};
	condicaoTexto(q, where, repl);
	const situacoes = String(q.situacao || '').split(',').filter((s) => filtros.SITUACOES[s]);
	if (situacoes.length) { where.push('r.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (numero(q.destino)) { where.push('r.DESTINO = :destino'); repl.destino = numero(q.destino); }
	if (numero(q.origem)) { where.push('r.ORIGEM = :origem'); repl.origem = numero(q.origem); }
	if (numero(q.requerente)) { where.push('r.REQUERENTE = :requerente'); repl.requerente = numero(q.requerente); }
	if (numero(q.centro_custo)) { where.push('r.CENTRO_CUSTO = :centro_custo'); repl.centro_custo = numero(q.centro_custo); }
	if (numero(q.pedido)) { where.push('r.PEDIDO_ID = :pedido'); repl.pedido = numero(q.pedido); }
	if (dataIso(q.data_inicial)) { where.push('r.DATA_MOV >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push('r.DATA_MOV <= :data_final'); repl.data_final = q.data_final; }
	if (q.codigos) {
		const lista = String(q.codigos).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (lista.length) { where.push('r.CODIGO IN (:codigos)'); repl.codigos = lista; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND ') + await condicaoVisivel(req), repl };
}

const ORDENACOES = {
	codigo: 'r.CODIGO {d}', data_mov: 'r.DATA_MOV {d}, r.CODIGO {d}', data_efetuacao: 'r.DATA_EFETUACAO {d}, r.CODIGO {d}',
	data_aguardando: 'r.DATA_AGUARDANDO {d}, r.CODIGO {d}',
	origem: `${filtros.SQL.BAIXA} {d}, r.CODIGO DESC`, destino: `${filtros.SQL.REQUISITANTE} {d}, r.CODIGO DESC`,
	requerente: `${filtros.SQL.REQUERENTE} {d}, r.CODIGO DESC`, responsavel: `${filtros.SQL.RESPONSAVEL} {d}, r.CODIGO DESC`,
	situacao: 'r.SITUACAO {d}, r.CODIGO DESC', empresa: 'sd.FILIAL {d}, r.CODIGO DESC', centro_custo: `${filtros.SQL.CENTRO} {d}, r.CODIGO DESC`,
	pedido: 'r.PEDIDO_ID {d}, r.CODIGO DESC', itens: 'itens {d}, r.CODIGO DESC',
};

function ordemDaListagem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO DESC`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'r.CODIGO DESC';
}

const COLUNAS_BASE = () => `r.CODIGO codigo, ${filtros.SQL.DATA} data_mov, ${filtros.SQL.EFETUACAO} data_efetuacao, ${filtros.SQL.AGUARDANDO} data_aguardando,
	r.SITUACAO situacao, r.REQUERENTE requerente, ${filtros.SQL.REQUERENTE} requerente_nome, IF(rq.ATIVO = 'N', 'N', 'S') requerente_ativo,
	r.RESPONSAVEL responsavel, ${filtros.SQL.RESPONSAVEL} responsavel_nome,
	IFNULL(r.ORIGEM, 0) origem, ${filtros.SQL.BAIXA} origem_nome, IF(so.ATIVO = 'N', 'N', 'S') origem_ativo,
	IFNULL(r.DESTINO, 0) destino, ${filtros.SQL.REQUISITANTE} destino_nome, IF(sd.ATIVO = 'N', 'N', 'S') destino_ativo, sd.FILIAL filial,
	r.CENTRO_CUSTO centro_custo, ${filtros.SQL.CENTRO} centro_custo_nome, r.HISTORICO historico, r.PEDIDO_ID pedido, ${filtros.SQL.ITENS()} itens`;

const formatarLinha = (l) => ({
	...l, codigo: numero(l.codigo), historico: texto(l.historico), itens: numero(l.itens), pedido: numero(l.pedido), origem: numero(l.origem), destino: numero(l.destino),
	situacao_texto: filtros.SITUACOES[l.situacao] || l.situacao,
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const [contagem] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = numero(contagem.total);
		if (q.somente_total === '1') return res.json({ total });

		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras)} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(formatarLinha) });
	} catch (e) {
		responderErro(res, e, 'consultar as requisições');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ------------------------------------------------------------------ uma requisição */

/**
 * Requisição visível ao usuário (empresas liberadas), com itens e lotes; null quando não existe ou não pode ver.
 * dosDoisTipos: requisição ou transferência ("Minhas solicitações" do aplicativo), cada uma com a sua visibilidade.
 */
async function lerRequisicao(req, codigo, { extra = '', repl = {}, dosDoisTipos = false } = {}) {
	const cond = dosDoisTipos ? ` AND ${await condicaoVisivelDosDoisTipos(req)}` : ` AND r.TIPO_MOV = 'Q'${await condicaoVisivel(req)}`;
	const [cab] = await consultar(`SELECT ${COLUNAS_BASE()}, so.FILIAL filial_baixa, r.TIPO_MOV tipo_mov ${FROM()} WHERE r.CODIGO = :codigo${cond}${extra}`, { ...repl, codigo: numero(codigo) });
	if (!cab) return null;
	const mov = await principal.transaction((transaction) => movinterno.ler(cab.codigo, { transaction }));
	return { ...formatarLinha(cab), producao: mov ? numero(mov.producao) : 0, itens: mov ? mov.itens : [] };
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
			unidades: it.unidades, lotes: it.lotes,
		};
		if (verCusto) { r.custo = it.custo; r.valor_custo = n7(r.quantidade_base * it.custo); }
		return r;
	});
}

const pode = (s) => ({ alterar: ['A', 'R'].includes(s), efetuar: ['A', 'R'].includes(s), cancelar: ['A', 'R'].includes(s), estornar: s === 'E', aguardar: s === 'A', reabrir: s === 'R' });
const naoEncontrada = (codigo) => `Requisição ${codigo} não encontrada ou de um setor de empresa não liberada para você.`;
const situacaoTexto = (s) => (filtros.SITUACOES[s] || s).toLowerCase();

module.exports.detalhe = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições')) return;
		const r = await lerRequisicao(req, pk(req.params.codigo));
		if (!r) return res.status(404).json({ message: naoEncontrada(pk(req.params.codigo)) });
		const verCusto = await tem(req, P.CUSTO);
		const pedido = r.pedido ? await apoio().lerPedido(req, r.pedido) : null;
		res.json({ ...r, itens: itensParaTela(r.itens, verCusto), ver_custo: verCusto, pedido_dados: pedido, pode: pode(r.situacao) });
	} catch (e) {
		responderErro(res, e, 'consultar a requisição');
	}
};

module.exports.tipo = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CONSULTAR, 'consultar as requisições e transferências')) return;
		const [m] = await consultar(`SELECT CODIGO codigo, TIPO_MOV tipo_mov FROM ${PRI()}.movinterno WHERE CODIGO = :c`, { c: pk(req.params.codigo) });
		if (!m) return res.status(404).json({ message: `Movimentação interna ${pk(req.params.codigo)} não encontrada.` });
		res.json({ codigo: numero(m.codigo), tipo_mov: m.tipo_mov });
	} catch (e) {
		responderErro(res, e, 'consultar a movimentação interna');
	}
};

/* ------------------------------------------------------------------ minhas solicitações (aplicativo) */

/**
 * Visibilidade dos dois tipos juntos: a requisição pela regra dela (setor requisitante e, depois de efetuada, o da
 * baixa); a transferência pela regra da tela de transferências (origem e destino de empresas liberadas).
 */
async function condicaoVisivelDosDoisTipos(req) {
	const transf = `${await filiais.condicao(req, 'so.FILIAL')}${await filiais.condicao(req, 'sd.FILIAL')}`;
	return `((r.TIPO_MOV = 'Q'${await condicaoVisivel(req)}) OR (r.TIPO_MOV = 'T'${transf}))`;
}

const TIPOS = { Q: 'requisicao', T: 'transferencia' };
const ROTULO_TIPO = { Q: 'Requisição', T: 'Transferência entre setores' };
const comTipo = (l) => ({ ...l, tipo: TIPOS[l.tipo_mov] || l.tipo_mov, tipo_texto: ROTULO_TIPO[l.tipo_mov] || l.tipo_mov });

/**
 * "Minhas solicitações" do aplicativo: requisições e transferências em que o usuário é o requerente ou que ele incluiu
 * (log de alterações do SAX Web), só leitura. tipo = Q | T | vazio (as duas); situacao, texto, offset, limit.
 */
module.exports.minhas = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const q = req.query;
		const where = [`(r.REQUERENTE = :usuario_logado OR ${CRIADA_POR()})`];
		const repl = { usuario_logado: numero(req.userId) };
		const tipo = String(q.tipo || '').toUpperCase();
		if (TIPOS[tipo]) { where.push('r.TIPO_MOV = :tipo'); repl.tipo = tipo; }
		condicaoTexto(q, where, repl);
		const situacoes = String(q.situacao || '').split(',').filter((s) => filtros.SITUACOES[s]);
		if (situacoes.length) { where.push('r.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
		const cond = `${where.join(' AND ')} AND ${await condicaoVisivelDosDoisTipos(req)}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond}`, repl);
		const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
		const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}, r.TIPO_MOV tipo_mov, r.PRODUCAO_ID producao, ${filtros.SQL.PRODUTOS()} produtos, ${CRIADA_POR()} criada_por_mim
			${FROM()} WHERE ${cond} ORDER BY r.CODIGO DESC LIMIT ${limit} OFFSET ${offset}`, repl);
		res.json({
			total: numero(tot.total), offset, limit,
			data: linhas.map((l) => comTipo({
				...formatarLinha(l), producao: numero(l.producao), produtos: texto(l.produtos), criada_por_mim: numero(l.criada_por_mim) === 1, sou_requerente: numero(l.requerente) === numero(req.userId),
			})),
		});
	} catch (e) {
		responderErro(res, e, 'consultar as suas solicitações');
	}
};

module.exports.minha = async function (req, res) {
	try {
		if (!await exigirConsultaOuNovo(req, res)) return;
		const codigo = pk(req.params.codigo);
		const r = await lerRequisicao(req, codigo, { extra: ` AND (r.REQUERENTE = :usuario_logado OR ${CRIADA_POR()})`, repl: { usuario_logado: numero(req.userId) }, dosDoisTipos: true });
		if (!r) return res.status(404).json({ message: `Solicitação ${codigo} não encontrada entre as suas (você é o requerente ou quem a incluiu).` });
		res.json(comTipo({ ...r, itens: itensParaTela(r.itens, false) }));
	} catch (e) {
		responderErro(res, e, 'consultar a requisição');
	}
};

/* ------------------------------------------------------------------ gravar (novo e alterar) */

const ROTULOS = {
	data_mov: 'Data', requerente: 'Requerente', centro_custo: 'Centro de custo', destino: 'Setor requisitante', origem: 'Setor da baixa',
	pedido: 'Pedido', historico: 'Histórico', itens: 'Produtos', lotes: 'Lotes/séries', situacao: 'Situação',
	responsavel: 'Responsável', data_efetuacao: 'Data da efetuação', data_aguardando: 'Aguardando entrada de saldo desde',
};

const textoItens = (itens) => (itens || []).map((it) => `${it.produto} - ${it.descricao || ''}: ${qtd(it.quantidade)} ${it.unidade || ''}`).join('; ');
const textoLotes = (itens) => (itens || []).flatMap((it) => (it.lotes || []).map((l) => `${it.produto}: ${[l.lote, l.serie].filter(Boolean).join(' / ') || l.lote_serie || l.lote_serie_id} (${qtd(l.quantidade)})`)).join('; ');

/** Data AAAA-MM-DD como dd/mm/aaaa para o histórico de alterações (o que a tela mostra). */
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : (d || ''));

/** Retrato da requisição para a auditoria (mesmos nomes da tela). */
async function retrato(req, codigo) {
	const r = await lerRequisicao(req, codigo);
	if (!r) return null;
	return {
		data_mov: dataBr(r.data_mov), requerente: r.requerente ? `${r.requerente} - ${r.requerente_nome || ''}` : '', centro_custo: r.centro_custo ? `${r.centro_custo} - ${r.centro_custo_nome || ''}` : '',
		destino: r.destino ? `${r.destino} - ${r.destino_nome || ''}` : '', origem: r.origem ? `${r.origem} - ${r.origem_nome || ''}` : '',
		pedido: r.pedido || '', historico: r.historico, itens: textoItens(r.itens), lotes: textoLotes(r.itens),
		situacao: r.situacao_texto, responsavel: r.responsavel ? `${r.responsavel} - ${r.responsavel_nome || ''}` : '', data_efetuacao: dataBr(r.data_efetuacao),
		data_aguardando: dataBr(r.data_aguardando),
	};
}

/** Setor requisitante: existente, ativo e de empresa liberada. Devolve o setor e acrescenta os problemas. */
async function conferirRequisitante(req, codigo, problemas, contexto = 'gravar') {
	if (!numero(codigo)) { problemas.push('Escolha o setor requisitante.'); return null; }
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores WHERE CODIGO = :c`, { c: numero(codigo) });
	if (!s) { problemas.push(`O setor requisitante (${codigo}) não existe.`); return null; }
	if (!(await filiais.liberada(req, s.filial))) {
		throw new ErroReq(403, `Você não tem acesso ao setor ${s.codigo} - ${s.nome} (empresa ${s.filial}): ele é de uma empresa não liberada para você em Colaboradores &gt; Liberação de filial.`);
	}
	if (s.ativo === 'N') problemas.push(`O setor requisitante ${s.codigo} - ${s.nome} está inativo: ${contexto === 'efetuar' ? 'altere a requisição e escolha' : 'escolha'} um setor ativo.`);
	return s;
}

/** Itens: produto existente, ativo, sem repetir, quantidade, unidade (a de fator 1 quando não vem) e casas. */
async function conferirItens(req, { itens, casas, problemas, contexto = 'gravar' }) {
	const dados = new Map((await apoio().dadosProdutos(itens.map((it) => pk(it.produto)), 0)).map((p) => [p.codigo, p]));
	const vistos = new Map();
	const indice = await apoio().indiceSistema();
	const linhas = [];
	itens.forEach((it, i) => {
		const n = i + 1;
		const p = dados.get(pk(it.produto));
		if (!p) { problemas.push(`Produto ${n}: escolha um produto existente.`); return; }
		const rotulo = `Produto ${n} (${p.codigo} - ${p.descricao})`;
		if (vistos.has(p.codigo)) { problemas.push(`${rotulo}: o produto já está na linha ${vistos.get(p.codigo)} (o mesmo produto não se repete na requisição).`); return; }
		vistos.set(p.codigo, n);
		if (p.ativo === 'N') problemas.push(`${rotulo}: o produto está inativo (Cadastro de produtos): ${contexto === 'efetuar' ? 'tire-o da requisição ou reative o produto' : 'escolha um produto ativo'}.`);
		const quantidade = Number(String(it.quantidade ?? '').replace(',', '.'));
		if (!Number.isFinite(quantidade) || !(quantidade > 0)) { problemas.push(`${rotulo}: a quantidade deve ser maior que zero.`); return; }
		const u = texto(it.unidade) || !p.unidades.length ? movinterno.unidadeDoItem(p.unidades, it.unidade) : p.unidade_padrao;
		if (!u) { problemas.push(`${rotulo}: a unidade ${texto(it.unidade) || '(vazia)'} não é uma unidade do produto (Cadastro de produtos > Unidades de medida).`); return; }
		const msg = unidades.conferirQuantidade({ quantidade, unidade: u, casas, rotulo: `${rotulo}: a quantidade` });
		if (msg) problemas.push(msg);
		linhas.push({
			produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo, controla_lote: p.controla_lote, quantidade: n7(quantidade), unidade: u.sigla,
			fator: numero(u.fator_qtde) || 1, quantidadeBase: n7(quantidade * (numero(u.fator_qtde) || 1)), unidadeBase: p.unidade_base || u.sigla,
			custo: unidades.custoDoMovimento(p, { indice }).custoMedio,
		});
	});
	return linhas;
}

/** Requerente: colaborador cadastrado; trocar para um colaborador inativo não é aceito. */
async function conferirRequerente(codigo, atual, problemas) {
	const [rq] = codigo ? await consultar(`SELECT CODIGO, TRIM(NOME) NOME, IF(ATIVO = 'N', 'N', 'S') ATIVO FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: codigo }) : [];
	if (!rq) { problemas.push(codigo ? `O requerente ${codigo} não é um colaborador cadastrado.` : 'Escolha o requerente (um colaborador cadastrado).'); return; }
	if (rq.ATIVO === 'N' && numero(atual) !== numero(codigo)) problemas.push(`O requerente ${rq.CODIGO} - ${rq.NOME} está inativo: escolha um colaborador ativo.`);
}

/** Valida o corpo da gravação e devolve os dados para o serviço (ou lança 422 com a lista). */
async function prepararGravacao(req, b, atual = null) {
	const problemas = [];
	const codigo = atual ? atual.codigo : 0;
	const historico = texto(b.historico);
	const data = b.data_mov === undefined || b.data_mov === '' || b.data_mov === null ? (atual ? atual.data_mov : hoje()) : dataIso(b.data_mov);
	if (!data) problemas.push('Informe uma data válida.');
	const requerente = pk(b.requerente) || numero(req.userId);
	await conferirRequerente(requerente, atual ? atual.requerente : 0, problemas);
	const centro = pk(b.centro_custo);
	if (centro) {
		const [cc] = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, IF(ATIVO = 'N', 'N', 'S') ATIVO FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, { c: centro });
		if (!cc) problemas.push(`O centro de custo ${centro} não existe.`);
		else if (cc.ATIVO === 'N' && numero(atual && atual.centro_custo) !== centro) problemas.push(`O centro de custo ${cc.CODIGO} - ${cc.NOME} está inativo: escolha um centro de custo ativo.`);
	}
	if (!historico) problemas.push('Informe o histórico da requisição.');
	if (historico.length > movinterno.MAX_HISTORICO) problemas.push(`O histórico aceita até ${movinterno.MAX_HISTORICO} caracteres.`);
	const setor = await conferirRequisitante(req, b.destino ?? b.setor_requisitante, problemas);
	const pedido = pk(b.pedido);
	if (pedido && !(await apoio().lerPedido(req, pedido))) problemas.push(`O pedido ${pedido} não existe ou é de uma empresa não liberada para você.`);
	const itens = Array.isArray(b.itens) ? b.itens : [];
	if (!itens.length) problemas.push('Informe ao menos um produto.');
	if (itens.length > MAX_ITENS) problemas.push(`Uma requisição aceita até ${MAX_ITENS} produtos.`);
	const casas = setor ? await apoio().casasDaEmpresa(setor.filial) : 7;
	const linhas = itens.length && itens.length <= MAX_ITENS ? await conferirItens(req, { itens, casas, problemas }) : [];
	if (problemas.length) throw new ErroReq(422, problemas.join(' '), { problemas });
	return {
		linhas,
		dados: {
			codigo, tipoMov: 'Q', dataMov: data, requerente, centroCusto: centro, origem: 0, destino: setor.codigo, pedido, producao: 0, historico,
			itens: linhas.map((l) => ({ produto: l.produto, quantidade: l.quantidade, unidade: l.unidade, custo: l.custo })),
		},
	};
}

module.exports.criar = async function (req, res) {
	try {
		const app = marcarOrigem(req);
		if (!await exigir(req, res, P.NOVO, 'incluir requisições')) return;
		const { dados } = await prepararGravacao(req, req.body || {});
		const r = await principal.transaction((transaction) => movinterno.gravar(dados, { transaction, req }));
		const depois = await retrato(req, r.codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: r.codigo, acao: 'I', rotulos: ROTULOS, depois, descricao: `requisição ${r.codigo} incluída${app ? ' pelo aplicativo' : ''}` });
		res.status(201).json({ message: `Requisição ${r.codigo} gravada em aberto.`, codigo: r.codigo, situacao: 'A', avisos: r.avisos });
	} catch (e) {
		responderErro(res, e, 'gravar a requisição');
	}
};

module.exports.alterar = async function (req, res) {
	try {
		marcarOrigem(req);
		if (!await exigir(req, res, P.ALTERAR, 'alterar requisições')) return;
		const codigo = pk(req.params.codigo);
		const atual = await lerRequisicao(req, codigo);
		if (!atual) return res.status(404).json({ message: naoEncontrada(codigo) });
		if (!pode(atual.situacao).alterar) return res.status(409).json({ message: `A requisição ${codigo} está ${situacaoTexto(atual.situacao)}: só é possível alterar uma requisição em aberto ou aguardando entrada de saldo.` });
		const { dados } = await prepararGravacao(req, req.body || {}, atual);
		const antes = await retrato(req, codigo);
		const r = await principal.transaction((transaction) => movinterno.gravar(dados, { transaction, req }));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois });
		res.json({ message: `Requisição ${codigo} alterada.`, codigo, avisos: r.avisos });
	} catch (e) {
		responderErro(res, e, 'alterar a requisição');
	}
};

/* ------------------------------------------------------------------ efetuar */

/** Setor da baixa escolhido: existente, ativo, de empresa liberada e liberado ao usuário (setores_vendedor ou supervisor). */
async function conferirSetorBaixa(req, codigo, problemas) {
	if (!numero(codigo)) { problemas.push('Escolha o setor da baixa (de onde os produtos saem).'); return null; }
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores WHERE CODIGO = :c`, { c: numero(codigo) });
	if (!s) { problemas.push(`O setor da baixa (${codigo}) não existe.`); return null; }
	if (s.ativo === 'N') { problemas.push(`O setor da baixa ${s.codigo} - ${s.nome} está inativo: escolha um setor ativo.`); return s; }
	const liberados = await setoresDaBaixa(req);
	if (!liberados.some((x) => numero(x.codigo) === numero(s.codigo))) {
		const filialOk = await filiais.liberada(req, s.filial);
		throw new ErroReq(403, filialOk
			? `Você não tem acesso ao setor ${s.codigo} - ${s.nome} para dar baixa: libere o setor no seu cadastro em Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Setores (como no MaestriaTech desktop, o supervisor tem acesso a todos).`
			: `Você não tem acesso ao setor ${s.codigo} - ${s.nome} (empresa ${s.filial}): ele é de uma empresa não liberada para você em Colaboradores &gt; Liberação de filial.`);
	}
	return s;
}

/** Lotes enviados para os itens que controlam lote/série (escolhidos no setor da baixa), na quantidade do item. */
function conferirLotes(linhas, enviados, problemas) {
	const porProduto = new Map((Array.isArray(enviados) ? enviados : []).map((e) => [pk(e.produto), e]));
	for (const l of linhas) {
		const lotes = (porProduto.get(l.produto) || {}).lotes;
		const lista = Array.isArray(lotes) ? lotes.filter((x) => x && numero(x.quantidade) > 0) : [];
		if (l.controla_lote === 'S') {
			if (!lista.length) { problemas.push(`O produto ${l.produto} - ${l.descricao} controla lote/série: escolha os lotes da quantidade ${qtd(l.quantidade)} ${l.unidade} no setor da baixa.`); continue; }
			const soma = n7(lista.reduce((s, x) => s + numero(x.quantidade), 0));
			if (Math.abs(soma - l.quantidade) > 1e-6) problemas.push(`O produto ${l.produto} - ${l.descricao}: a soma dos lotes (${qtd(soma)}) é diferente da quantidade da requisição (${qtd(l.quantidade)} ${l.unidade}).`);
			l.lotes = lista;
		} else if (lista.length) problemas.push(`O produto ${l.produto} - ${l.descricao} não controla lote/série: retire os lotes.`);
	}
}

module.exports.efetuar = async function (req, res) {
	try {
		marcarOrigem(req);
		if (!await exigir(req, res, P.EFETUAR, 'efetuar requisições (o responsável é quem efetua: o MaestriaTech não pede a senha de outro usuário)')) return;
		const codigo = pk(req.params.codigo);
		const r = await lerRequisicao(req, codigo);
		if (!r) return res.status(404).json({ message: naoEncontrada(codigo) });
		if (!pode(r.situacao).efetuar) return res.status(409).json({ message: `A requisição ${codigo} está ${situacaoTexto(r.situacao)}: só é possível efetuar uma requisição em aberto ou aguardando entrada de saldo.` });
		const b = req.body || {};
		// Revalida o que está gravado (setor requisitante e produtos ativos, unidade, casas) e o setor da baixa e os lotes escolhidos agora
		const problemas = [];
		await conferirRequisitante(req, r.destino, problemas, 'efetuar');
		const setor = await conferirSetorBaixa(req, b.setor_baixa, problemas);
		const casas = setor ? await apoio().casasDaEmpresa(setor.filial) : 7;
		const itens = r.itens.map((it) => ({ produto: it.produto, quantidade: it.quantidade, unidade: it.unidade }));
		if (!itens.length) problemas.push('A requisição não tem produtos.');
		const linhas = itens.length ? await conferirItens(req, { itens, casas, problemas, contexto: 'efetuar' }) : [];
		conferirLotes(linhas, b.itens, problemas);
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });
		const bloqueios = await apoio().conferirBalanco(linhas, [setor.codigo]);
		if (bloqueios.length) return res.status(422).json({ message: bloqueios.join(' '), problemas: bloqueios });
		const saldo = await regraDoSaldo(req, { setor: setor.codigo, itens: linhas, confirmado: !!b.confirmar_saldo });

		const antes = await retrato(req, codigo);
		const liberarNegativo = (await tem(req, P.SEM_SALDO)) ? [P.SEM_SALDO] : [];
		const indice = await apoio().indiceSistema();
		const feito = await principal.transaction(async (transaction) => {
			const travas = await apoio().conferirBalanco(linhas, [setor.codigo], transaction);
			if (travas.length) throw new ErroReq(422, travas.join(' '), { problemas: travas });
			const baixa = await movinterno.definirBaixa(codigo, {
				transaction, req, setor: setor.codigo,
				itens: linhas.map((l) => ({ produto: l.produto, quantidade: l.quantidade, lotes: l.controla_lote === 'S' ? l.lotes : undefined })),
			});
			// Com a 053.07 a saída com saldo insuficiente é aceita mesmo com "Estoque negativo > Permitir? = Não" da empresa
			const ef = await movinterno.efetuar(codigo, { transaction, req, responsavel: numero(req.userId), indice, casasQtde: casas, liberarNegativo });
			return { ...ef, avisos: [...new Set([...(baixa.avisos || []), ...(ef.avisos || [])])] };
		});
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, {
			tabela: 'movinterno', entidade: ENTIDADE, registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois,
			descricao: `requisição ${codigo} efetuada (baixa no setor ${setor.codigo} - ${setor.nome})${saldo.avisos.length ? ' com aviso de saldo confirmado' : ''}`,
		});
		res.json({ message: `Requisição ${codigo} efetuada: o estoque saiu de ${setor.nome}.`, codigo, avisos: [...saldo.avisos, ...feito.avisos] });
	} catch (e) {
		responderErro(res, e, 'efetuar a requisição');
	}
};

/* ------------------------------------------------------------------ aguardar, reabrir, cancelar, estornar, copiar */

async function mudarAguardando(req, res, marcar) {
	const acao = marcar ? 'marcar requisições como aguardando entrada de saldo' : 'tirar requisições de "aguardando entrada de saldo"';
	try {
		if (!await exigir(req, res, P.CANCELAR, acao)) return;
		const codigo = pk(req.params.codigo);
		const r = await lerRequisicao(req, codigo);
		if (!r) return res.status(404).json({ message: naoEncontrada(codigo) });
		const antes = await retrato(req, codigo);
		await principal.transaction((transaction) => movinterno.aguardar(codigo, { transaction, marcar }));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois, descricao: `requisição ${codigo} ${marcar ? 'aguardando entrada de saldo' : 'de volta para em aberto'}` });
		res.json({ message: marcar ? `Requisição ${codigo} marcada como aguardando entrada de saldo.` : `Requisição ${codigo} de volta para em aberto.`, codigo, situacao: marcar ? 'R' : 'A' });
	} catch (e) {
		responderErro(res, e, acao);
	}
}

module.exports.aguardar = (req, res) => mudarAguardando(req, res, true);
module.exports.reabrir = (req, res) => mudarAguardando(req, res, false);

module.exports.cancelar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CANCELAR, 'cancelar requisições')) return;
		const codigo = pk(req.params.codigo);
		const r = await lerRequisicao(req, codigo);
		if (!r) return res.status(404).json({ message: naoEncontrada(codigo) });
		if (!pode(r.situacao).cancelar) return res.status(409).json({ message: `A requisição ${codigo} está ${situacaoTexto(r.situacao)}: só é possível cancelar uma requisição em aberto ou aguardando entrada de saldo${r.situacao === 'E' ? ' (a efetuada é estornada)' : ''}.` });
		const antes = await retrato(req, codigo);
		await principal.transaction((transaction) => movinterno.cancelar(codigo, { transaction, responsavel: numero(req.userId) }));
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois, descricao: `requisição ${codigo} cancelada` });
		res.json({ message: `Requisição ${codigo} cancelada (o estoque não foi movimentado).`, codigo });
	} catch (e) {
		responderErro(res, e, 'cancelar a requisição');
	}
};

module.exports.estornar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.CANCELAR, 'estornar requisições')) return;
		const codigo = pk(req.params.codigo);
		const motivo = texto((req.body || {}).motivo);
		const r = await lerRequisicao(req, codigo);
		if (!r) return res.status(404).json({ message: naoEncontrada(codigo) });
		if (r.situacao !== 'E') return res.status(409).json({ message: `A requisição ${codigo} está ${situacaoTexto(r.situacao)}: só é possível estornar uma requisição efetuada${pode(r.situacao).cancelar ? ' (a em aberto é cancelada)' : ''}.` });
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do estorno.', campos: ['motivo'] });
		if (motivo.length > 200) return res.status(422).json({ message: 'O motivo aceita até 200 caracteres.', campos: ['motivo'] });
		if (!r.origem) return res.status(422).json({ message: `A requisição ${codigo} não tem o setor da baixa: não é possível estornar pelo MaestriaTech.` });
		const produtos = await apoio().dadosProdutos(r.itens.map((i) => i.produto), 0);
		const itensBalanco = produtos.map((p) => ({ produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo }));
		const bloqueios = await apoio().conferirBalanco(itensBalanco, [r.origem]);
		if (bloqueios.length) return res.status(422).json({ message: bloqueios.join(' '), problemas: bloqueios });
		const antes = await retrato(req, codigo);
		const feito = await principal.transaction(async (transaction) => {
			const travas = await apoio().conferirBalanco(itensBalanco, [r.origem], transaction);
			if (travas.length) throw new ErroReq(422, travas.join(' '), { problemas: travas });
			// Devolve ao setor da baixa (os movimentos gravados), não ao setor requisitante como o desktop fazia
			return movinterno.estornar(codigo, { transaction, req, responsavel: numero(req.userId), motivo, liberarNegativo: [P.SEM_SALDO] });
		});
		const depois = await retrato(req, codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: codigo, acao: 'A', rotulos: ROTULOS, antes, depois, descricao: `requisição ${codigo} estornada: ${motivo}` });
		res.json({ message: `Requisição ${codigo} estornada: o estoque voltou para ${r.origem_nome}.`, codigo, avisos: feito.avisos });
	} catch (e) {
		responderErro(res, e, 'estornar a requisição');
	}
};

module.exports.copiar = async function (req, res) {
	try {
		if (!await exigir(req, res, P.NOVO, 'copiar requisições (a cópia é uma requisição nova)')) return;
		const codigo = pk(req.params.codigo);
		const r = await lerRequisicao(req, codigo);
		if (!r) return res.status(404).json({ message: naoEncontrada(codigo) });
		const historico = `Cópia da requisição ${codigo}: ${r.historico}`.slice(0, movinterno.MAX_HISTORICO);
		const feito = await principal.transaction((transaction) => movinterno.copiar(codigo, { transaction, req, historico }));
		const depois = await retrato(req, feito.codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: ENTIDADE, registroId: feito.codigo, acao: 'I', rotulos: ROTULOS, depois, descricao: `cópia da requisição ${codigo}` });
		res.status(201).json({ message: `Requisição ${codigo} copiada para a requisição ${feito.codigo}, em aberto.`, codigo: feito.codigo, avisos: feito.avisos });
	} catch (e) {
		responderErro(res, e, 'copiar a requisição');
	}
};

/* ------------------------------------------------------------------ relatório da requisição (PDF) */

module.exports.relatorio = async function (req, res) {
	try {
		if (!await exigir(req, res, P.RELATORIOS, 'emitir o relatório de requisições')) return;
		const codigos = String(req.query.codigos || req.params.codigo || '').split(',').map(pk).filter(Boolean).slice(0, 50);
		const pedido = String(req.query.valores || '');
		const valores = pedido === 'custo' && await tem(req, P.CUSTO) ? 'custo' : pedido === 'preco' && await tem(req, P.PRECO) ? 'preco' : '';
		const saida = [];
		for (const c of codigos) {
			const r = await lerRequisicao(req, c);
			if (!r) continue;
			const itens = itensParaTela(r.itens, valores === 'custo');
			if (valores === 'preco' && itens.length) {
				const precos = await consultar(`SELECT pt.PRODUTO produto, pt.PRECO preco FROM ${PUB()}.prod_tabprecos pt
					WHERE pt.PRODUTO IN (:p) AND pt.LIG_PROD_REFERENCIA = 0 AND pt.TABELA IN (SELECT CODIGO FROM ${PUB()}.tab_precos WHERE PADRAO = 'S')`, { p: itens.map((i) => i.produto) }).catch(() => []);
				const mapa = new Map(precos.map((x) => [numero(x.produto), numero(x.preco)]));
				itens.forEach((i) => { i.preco = n7(mapa.get(i.produto) || 0); i.valor_preco = n7(i.quantidade_base * i.preco); });
			}
			saida.push({ ...r, itens });
		}
		if (!saida.length) return res.status(404).json({ message: 'Nenhuma requisição encontrada para o relatório.' });
		res.json({ valores, pedido_valores: pedido, data: saida });
	} catch (e) {
		responderErro(res, e, 'gerar o relatório da requisição');
	}
};

module.exports.PERMISSOES = P;
// Relatório de transferências (controllers/compra/relatorio_transferencias.js): mesma visibilidade das duas telas
module.exports.condicaoVisivelDosDoisTipos = condicaoVisivelDosDoisTipos;
module.exports._teste = { condicaoVisivelDosDoisTipos, conferirItens, conferirLotes, prepararGravacao, regraDoSaldo, conferirSetorBaixa, setoresDaBaixa, condicaoVisivel, ErroReq };
