const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const estoque = require('../../services/estoque/movimento');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const balancoEstoque = require('../../services/estoque/balanco');

/*
 * Encerramento da ordem de produção, porte do botão "Encerrar" da CONSULTA de ordens de produção do SAX desktop
 * (u_consultaOrdemProducao.btnEncerrarClick + u_dm_ordem_producao + AjustesEmpenho), numa transação única (uma
 * conexão, bancos _principal/_producao/_publico no mesmo servidor), com rollback completo em erro:
 *
 *   1. confere a OP (FOR UPDATE), PRODUCAO_SEM_OPERACAO e balanço de inventário;
 *   1a. lotes/séries (etapa 5): o produto acabado que controla lote recebe os lotes informados (lotes_acabado), como
 *      a distribuição do desktop no encerramento (u_dm_ordem_producao.informarLoteSerieProducao abre u_InsereLoteSerie);
 *      cada componente que controla lote sai pelos lotes informados (lotes_componentes), senão pelos separados no
 *      ajuste de empenho do desktop (lotes_series_empenho, utilizado + perdido, como MovimentarEstoqueMateriaPrima),
 *      senão pela escolha automática FIFO do desktop no PPCP (u_selectloteserie.LoteSerieAutomatico: ordem do código,
 *      até o saldo do lote no setor). Faltando lote: 422 com `lotes_necessarios` (a tela e o aplicativo pedem os lotes);
 *   2. grava o ajuste de empenho (setor, utilizado e perdido de cada componente; ULTIMO_VALOR), validado como o
 *      AjustesEmpenho.sbValidarSalvarClick (setor zerado, lote em branco com LOTE_OBRIGATORIO, INFORMA_UTILIZADO);
 *   3. entrada (P) do produto acabado no setor do produto acabado: o único setor ativo do usuário ou o da OP (sem
 *      setor na OP, o escolhido na tela); quantidade = a da OP, menos o já encerrado parcialmente (ou o produzido
 *      na última operação); custo unitário = soma(custo × (quantidade + perdido)) / quantidade da OP;
 *   4. custo médio do produto conforme CALC_CUSTO_MEDIO_ORDEM_PRODUC (ALTERAR_AUTOMATICAMENTE, NAO_ALTERAR ou
 *      PERGUNTAR — a tela pergunta; no encerramento automático, sem pergunta, não altera) + historico_custo_produto;
 *   5. baixa (PU) de cada componente com utilizado > 0 no setor do componente (utilizado + perdido);
 *   6. apaga a separação (lotes_series_orca), encerra a OP, fecha o lote de produção e finaliza as operações abertas.
 *
 * Estoque: pela rotina única (services/estoque/movimento.js) — fórmula de fatores do AjustEstSetor do desktop, saída
 * recusada (422) quando deixaria o setor negativo e a empresa não permite estoque negativo, log próprio e integrações.
 * Diferenças do desktop (correções): os lotes passam pela rotina única (mvto_lotes_series P/PU com a chave da OP,
 * SETOR, ENT_SAI e PRODUCAO_ID; o desktop grava o acabado como TIPO A com CHAVE 0 e DIMINUI lote_serie_setor na entrada,
 * e baixa os componentes sem filtrar o setor e sem movimento de lote); o estoque negativo não é zerado na entrada (só no cálculo do custo médio);
 * fator 0 vale 1; sem linha em prod_setor ela é criada (o desktop perdia o movimento); só as
 * operações ainda abertas são finalizadas (o desktop regravava a data das já finalizadas).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

class ErroEncerramento extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => dbPrincipal.query(sql, { replacements, transaction });
const servicoPrecos = require('../../services/precos');

function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const dia = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	const hora = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
	return { dia, hora, dataHora: `${dia} ${hora}` };
}

async function parametros(t) {
	const [p] = await q(`SELECT PRODUCAO_SEM_OPERACAO, CALC_CUSTO_MEDIO_ORDEM_PRODUC, SETOR_PRODUTO_ACABADO_PCP_ID,
		INFORMA_UTILIZADO_AJUSTE_EMPENH, LOTE_OBRIGATORIO FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return {
		semOperacao: String((p && p.PRODUCAO_SEM_OPERACAO) || 'False').trim().toLowerCase() === 'true',
		custoMedio: String((p && p.CALC_CUSTO_MEDIO_ORDEM_PRODUC) || 'PERGUNTAR').trim().toUpperCase(),
		setorPadrao: numero(p && p.SETOR_PRODUTO_ACABADO_PCP_ID),
		informaTodos: String((p && p.INFORMA_UTILIZADO_AJUSTE_EMPENH) || 'N').trim().toUpperCase() === 'S',
		loteObrigatorio: String((p && p.LOTE_OBRIGATORIO) || 'N').trim().toUpperCase() === 'S',
	};
}

/** Setores ativos que o usuário pode usar (supervisor: todos; os demais: os de setores_vendedor), como o desktop. */
async function setoresDoUsuario(req, t) {
	const livre = req && (req.restrito || helper.ehSupervisor(req.supervisor));
	return q(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.CODIGO > 0 AND s.ATIVO = 'S'
		${livre ? '' : `AND s.CODIGO IN (SELECT sv.COD_SETOR FROM ${PUB()}.setores_vendedor sv WHERE sv.VENDEDOR = :usuario)`} ORDER BY s.NOME`,
	{ usuario: Number(req && req.userId) || 0 }, t);
}

// Unidade de fator 1 do produto (a usada nos movimentos do PCP)
const UNIDADE_BASE = () => `LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1`;

async function lerOp(id, t, bloquear) {
	const [op] = await q(`SELECT o.CODIGO, o.PRODUTO, o.QUANTIDADE, o.SITUACAO, o.FILIAL, o.LOTE_PRODUCAO, o.INICIO,
		IFNULL(o.SETOR_PRODUTO_ACABADO_ID, 0) SETOR_ACABADO,
		IF(o.TERMINO > '1900-01-01', DATE_FORMAT(o.TERMINO, '%Y-%m-%d %H:%i'), '') TERMINO
		FROM ${PROD()}.producoes o WHERE o.CODIGO = :id${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
	return op || null;
}

async function lerProduto(codigo, t) {
	const [p] = await q(`SELECT p.CODIGO, TRIM(p.DESCRICAO) DESCRICAO, p.CUSTO_MEDIO, p.ULT_CUSTO, p.CONTR_LOTE_SERIE, p.MARCA, p.GRUPO,
		u.SIGLA, u.ITEM ITEM_UNID, u.FATOR_VAL, u.FATOR_QTDE
		FROM ${PUB()}.cad_prod p ${UNIDADE_BASE()} WHERE p.CODIGO = :codigo LIMIT 1`, { codigo }, t);
	return p || null;
}

async function lerComponentes(id, t, bloquear) {
	return q(`SELECT a.ITEM item, a.PRODUTO produto, TRIM(p.DESCRICAO) descricao, a.QUANTIDADE previsto, a.UTILIZADO utilizado, a.PERDIDO perdido,
		a.SETOR setor, a.CUSTO custo, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, TRIM(a.LOTE_PRODUTO) lote, p.CONTR_LOTE_SERIE lote_serie, p.MARCA marca, p.GRUPO grupo,
		(SELECT TRIM(x.SIGLA) FROM ${PUB()}.unid_prod x WHERE x.PRODUTO = a.PRODUTO AND x.PADR_SAI = 'S' ORDER BY x.ITEM LIMIT 1) unidade,
		u.SIGLA sigla_base, u.ITEM item_unid, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${PROD()}.ajuste_empenho a
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = a.PRODUTO
		${UNIDADE_BASE()}
		WHERE a.PRODUCAO = :id ORDER BY a.ITEM, a.PRODUTO${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
}

// Quantidade de entrada do produto acabado (MovimentarEstoqueProdutoAcabado, encerramento completo)
async function quantidadeEntrada(op, t) {
	const somaUltima = async (soParcial) => {
		const [r] = await q(`SELECT COALESCE(SUM(b.PRODUZIDO), 0) total FROM ${PROD()}.apontamento a
			JOIN ${PROD()}.apontamento_detalhe b ON b.LIG_ID_OPERACAO = a.COD_BARRAS
			WHERE a.PRODUCAO = :id AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM ${PROD()}.apontamento x WHERE x.PRODUCAO = a.PRODUCAO)
			${soParcial ? "AND b.ENCERRAMENTO_PARCIAL = 'S'" : ''}`, { id: op.CODIGO }, t);
		return numero(r && r.total);
	};
	const parcial = await somaUltima(true);
	if (parcial > 0) return { quantidade: numero(op.QUANTIDADE) - parcial, origem: 'parcial', parcial };
	const produzido = await somaUltima(false);
	if (produzido > 0) return { quantidade: produzido, origem: 'produzido', parcial: 0 };
	return { quantidade: numero(op.QUANTIDADE), origem: 'ordem', parcial: 0 };
}

// Balanço de inventário aberto ou encerrado depois de agora (uFuncoesEstoque.pas): serviço compartilhado de estoque
async function bloqueioBalanco(marca, grupo, setor, t) {
	return balancoEstoque.bloqueio({ marca, grupo, setor }, { transaction: t });
}

/** Lotes separados no ajuste de empenho do desktop (lotes_series_empenho: TIPO 1 utilizado, 2 perdido), por item. */
async function lotesDoEmpenho(id, t) {
	const linhas = await q(`SELECT TRIM(ITEM) item, LOTE_SERIE lote_serie, SUM(QTDE_UTILIZADO) quantidade FROM ${PRI()}.lotes_series_empenho
		WHERE LIG_ID_PRODUCAO = :id AND QTDE_UTILIZADO > 0 GROUP BY TRIM(ITEM), LOTE_SERIE ORDER BY LOTE_SERIE`, { id }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = String(numero(l.item));
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ lote_serie: numero(l.lote_serie), quantidade: arred(l.quantidade) });
	}
	return mapa;
}

/**
 * Lotes de um componente que controla lote (regra pura): os informados; senão os do ajuste de empenho quando somam a
 * quantidade (utilizado + perdido); senão a escolha automática FIFO do desktop entre os lotes com saldo no setor.
 * Devolve { lotes, origem: 'informado' | 'empenho' | 'automatico' } ou { pendente: true, sugestao, falta }.
 */
function lotesDoComponente({ total, informados, empenho, saldos }) {
	if (Array.isArray(informados) && informados.length) return { lotes: informados, origem: 'informado' };
	const soma = arred((empenho || []).reduce((s, l) => s + numero(l.quantidade), 0));
	if (empenho && empenho.length && Math.abs(soma - arred(total)) < 0.000001) return { lotes: empenho, origem: 'empenho' };
	const fifo = lotesConsultas.sugerirFifo(saldos || [], total);
	const sugestao = fifo.sugestao.map((x) => ({ lote_serie: x.id, quantidade: x.quantidade }));
	if (fifo.falta <= 0.000001 && sugestao.length) return { lotes: sugestao, origem: 'automatico' };
	return { pendente: true, sugestao, falta: fifo.falta };
}

const nomeLotes = (lotes, saldos = []) => lotes.map((l) => {
	const s = saldos.find((x) => x.id === numero(l.lote_serie ?? l.lote_serie_id ?? l.loteSerie));
	return `${s ? [s.lote, s.serie].filter(Boolean).join('/') : (l.lote || l.serie || l.lote_serie || l.lote_serie_id)} (${l.quantidade})`;
}).join(', ');

/**
 * Dados do encerramento para a tela (GET /ordens_producao/:id/encerramento) e validações comuns. Sem transação de
 * gravação: é a prévia do que será gravado.
 */
async function prever(req, id) {
	const p = await parametros();
	const op = await lerOp(id);
	if (!op) throw new ErroEncerramento(404, `Ordem de produção ${id} não encontrada.`);
	const [produto, componentes, setores, entrada, ops] = await Promise.all([
		lerProduto(op.PRODUTO), lerComponentes(id), setoresDoUsuario(req), quantidadeEntrada(op),
		q(`SELECT SITUACAO FROM ${PROD()}.apontamento WHERE PRODUCAO = :id AND ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PROD()}.apontamento x WHERE x.COD_BARRAS = apontamento.COD_BARRAS AND x.PRODUCAO = apontamento.PRODUCAO)`, { id }),
	]);
	const todos = await q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0 ORDER BY NOME`);
	const nomeSetor = (c) => (todos.find((s) => s.codigo === numero(c)) || {}).nome || '';
	const acabado = setores.length === 1 ? setores[0].codigo : numero(op.SETOR_ACABADO);
	const abertas = ops.filter((o) => String(o.SITUACAO).trim().toUpperCase() !== 'FINALIZADO').length;
	// Lotes sugeridos dos componentes que controlam lote (empenho do desktop ou FIFO no setor do componente)
	const empenho = await lotesDoEmpenho(id);
	const sugestoes = new Map();
	for (const c of componentes) {
		if (c.lote_serie !== 'S' || !numero(c.setor)) continue;
		const total = arred((numero(c.utilizado) || numero(c.previsto)) + numero(c.perdido));
		const saldos = await lotesConsultas.saldosNoSetor(c.produto, c.setor);
		const r = lotesDoComponente({ total, empenho: empenho.get(String(numero(c.item))), saldos });
		const lista = (r.lotes || r.sugestao || []).map((l) => {
			const sl = saldos.find((x) => x.id === numero(l.lote_serie));
			return { lote_serie_id: numero(l.lote_serie), lote: sl ? sl.lote : '', serie: sl ? sl.serie : '', validade: sl ? sl.validade : null, quantidade: numero(l.quantidade) };
		});
		sugestoes.set(`${c.item}:${c.produto}`, { origem: r.origem || 'pendente', lotes: lista });
	}
	return {
		codigo: op.CODIGO, situacao: op.SITUACAO, quantidade: numero(op.QUANTIDADE),
		produto: { codigo: op.PRODUTO, descricao: produto ? produto.DESCRICAO : '', unidade: produto ? produto.SIGLA : '', lote_serie: produto && produto.CONTR_LOTE_SERIE === 'S' },
		entrada,
		setor_acabado: { codigo: acabado, nome: nomeSetor(acabado), escolher: !acabado, sugestao: p.setorPadrao || null },
		setores, todos_setores: todos,
		componentes: componentes.map((c) => ({
			item: c.item, produto: c.produto, descricao: c.descricao, unidade: c.unidade, previsto: numero(c.previsto),
			utilizado: numero(c.utilizado), perdido: numero(c.perdido), setor: numero(c.setor), setor_nome: nomeSetor(c.setor),
			lote: c.lote, lote_serie: c.lote_serie === 'S',
			...(sugestoes.has(`${c.item}:${c.produto}`) ? { lotes_sugeridos: sugestoes.get(`${c.item}:${c.produto}`).lotes, lotes_origem: sugestoes.get(`${c.item}:${c.produto}`).origem } : {}),
		})),
		operacoes: { total: ops.length, abertas, permite_abertas: p.semOperacao },
		custo_medio: p.custoMedio,
		informa_utilizado_todos: p.informaTodos,
	};
}

/** Valida e normaliza o ajuste enviado pela tela (ou o gravado, sem ajuste). */
function ajusteValidado(componentes, enviado, p, setoresValidos) {
	const porChave = new Map(componentes.map((c) => [`${c.item}:${c.produto}`, c]));
	const ajuste = componentes.map((c) => ({ ...c, utilizado: numero(c.utilizado), perdido: numero(c.perdido), setor: numero(c.setor) }));
	if (Array.isArray(enviado)) {
		const erros = [];
		for (const e of enviado) {
			const c = porChave.get(`${numero(e.item)}:${numero(e.produto)}`);
			if (!c) { erros.push(`Componente ${e.produto} não pertence à ordem.`); continue; }
			const alvo = ajuste.find((a) => a.item === c.item && a.produto === c.produto);
			const util = Number(e.utilizado);
			const perd = Number(e.perdido);
			if (!Number.isFinite(util) || util < 0 || !Number.isFinite(perd) || perd < 0) { erros.push(`Quantidades inválidas em ${c.descricao || c.produto}.`); continue; }
			const setor = numero(e.setor);
			if (setor && !setoresValidos.has(setor)) { erros.push(`Setor ${setor} inválido em ${c.descricao || c.produto}.`); continue; }
			Object.assign(alvo, { utilizado: arred(util), perdido: arred(perd), setor });
		}
		if (erros.length) throw new ErroEncerramento(422, erros.join(' '), { erros });
	}
	// Regras do AjustesEmpenho.sbValidarSalvarClick
	if (ajuste.some((a) => !a.setor && a.utilizado !== 0)) throw new ErroEncerramento(422, 'Existem itens utilizados com o setor zerado: informe o setor de cada componente utilizado.');
	// O componente que controla lote/série tem os lotes conferidos à parte (lotes informados, do empenho ou FIFO)
	if (p.loteObrigatorio && ajuste.some((a) => (a.lote || '') === '' && String(a.lote_serie || '').toUpperCase() !== 'S')) {
		throw new ErroEncerramento(422, 'Há itens com o número de lote/série em branco (parâmetro "Lote obrigatório"). Informe os lotes no ajuste de empenho do SAX desktop.');
	}
	const informado = p.informaTodos ? ajuste.length > 0 && ajuste.every((a) => a.utilizado > 0) : ajuste.some((a) => numero(a.previsto) > 0 && a.utilizado > 0);
	if (!informado) throw new ErroEncerramento(422, p.informaTodos
		? 'Para encerrar, informe a quantidade utilizada de todos os componentes (parâmetro "Informar o utilizado de todos os itens no ajuste de empenho").'
		: 'Para encerrar, informe a quantidade utilizada de pelo menos um componente.');
	return ajuste;
}

/**
 * Encerra a OP. opcoes: { req, componentes, setorAcabado, alterarCustoMedio, automatico }.
 * Devolve { sucesso, status, mensagem, movimentosEstoque, ... } (não responde HTTP: usado também pela cascata do apontamento).
 */
async function encerrar(producaoId, opcoes = {}) {
	const { req = null, componentes: enviado = null, setorAcabado = 0, alterarCustoMedio = null, automatico = false, lotesAcabado = null, lotesComponentes = null } = opcoes;
	const id = Number(producaoId);
	const momento = agora();
	try {
		const resultado = await dbPrincipal.transaction(async (t) => {
			const p = await parametros(t);
			const op = await lerOp(id, t, true);
			if (!op) throw new ErroEncerramento(404, `Ordem de produção ${id} não encontrada.`);
			if (op.SITUACAO === 'E') throw new ErroEncerramento(409, 'Esta ordem de produção já está encerrada.');
			if (!op.INICIO || String(op.INICIO).startsWith('0000')) throw new ErroEncerramento(422, 'Informe a data de início da ordem antes de encerrar.');

			// Operações (PRODUCAO_SEM_OPERACAO)
			// Uma linha por operação (o cabeçalho, a primeira): o apontamento em lote antigo do painel gravava uma linha por evento
			// (início, pausa, perda...), que não é operação e não pode impedir o encerramento
			const operacoes = await q(`SELECT ID_REGISTRO id, TRIM(COD_BARRAS) cod_barras, SITUACAO situacao FROM ${PROD()}.apontamento WHERE PRODUCAO = :id
				AND ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PROD()}.apontamento x WHERE x.COD_BARRAS = apontamento.COD_BARRAS AND x.PRODUCAO = apontamento.PRODUCAO) FOR UPDATE`, { id }, t);
			const abertas = operacoes.filter((o) => String(o.situacao).trim().toUpperCase() !== 'FINALIZADO');
			if (!p.semOperacao) {
				if (!operacoes.length) throw new ErroEncerramento(409, 'Não foi encontrada nenhuma operação para esta ordem de produção. Para encerrar sem operações, o parâmetro "Encerrar a ordem com operações em aberto" precisa estar em "Sim" (Parâmetros > Parâmetros do sistema).');
				if (abertas.length) throw new ErroEncerramento(409, `Existe${abertas.length === 1 ? '' : 'm'} ${abertas.length} operaç${abertas.length === 1 ? 'ão' : 'ões'} não finalizada${abertas.length === 1 ? '' : 's'} nesta ordem de produção. Finalize as operações no Painel de operações ou ligue o parâmetro "Encerrar a ordem com operações em aberto" (Parâmetros > Parâmetros do sistema).`);
			}

			const produto = await lerProduto(op.PRODUTO, t);
			if (!produto) throw new ErroEncerramento(422, `O produto ${op.PRODUTO} da ordem não está cadastrado.`);
			const componentes = await lerComponentes(id, t, true);

			// Ajuste de empenho
			const setoresValidos = new Set((await q(`SELECT CODIGO FROM ${PRI()}.setores WHERE CODIGO > 0`, {}, t)).map((s) => numero(s.CODIGO)));
			const ajuste = ajusteValidado(componentes, enviado, p, setoresValidos);
			// Setor trocado na tela precisa ser um setor do usuário (setores_vendedor), como a busca de setor do desktop
			const meusSetores = await setoresDoUsuario(req, t);
			const meus = new Set(meusSetores.map((s) => s.codigo));
			const trocados = ajuste.filter((a, i) => a.setor && a.setor !== numero(componentes[i].setor) && !meus.has(a.setor));
			if (trocados.length) throw new ErroEncerramento(422, `Você não tem acesso ao setor escolhido para ${trocados.map((f) => f.descricao || f.produto).join(', ')}.`);

			// Setor do produto acabado: o único setor do usuário, o da OP ou o escolhido na tela (OP sem setor)
			let setor = meusSetores.length === 1 ? meusSetores[0].codigo : numero(op.SETOR_ACABADO);
			if (!setor) {
				setor = numero(setorAcabado);
				if (!setor || !setoresValidos.has(setor)) throw new ErroEncerramento(422, automatico
					? 'A ordem não tem o setor do produto acabado: encerre pela tela Ordens de produção e escolha o setor.'
					: 'Escolha o setor do produto acabado.', { campo: 'setor_acabado' });
			}

			// Balanço de inventário (produto acabado e componentes)
			const baixas = ajuste.filter((a) => a.utilizado > 0);
			// Perdas já baixadas no apontamento (services/ppcp/apontamento.registrarPerda: PU com a chave da OP, o item do empenho e
			// COMPLEMENTO 'Perda no apontamento...', somadas também ao PERDIDO do empenho): descontadas para não baixar duas vezes
			const perdasBaixadas = new Map((await q(`SELECT ITEM item, PRODUTO produto, SUM(QUANTIDADE) quantidade FROM ${PRI()}.mvto_produtos
				WHERE CHAVE_MVTO = :id AND TIPO = 'PU' AND LOTE_MONTAGEM_ID IS NULL AND COMPLEMENTO LIKE 'Perda no apontamento%' GROUP BY ITEM, PRODUTO`, { id }, t))
				.map((m) => [`${numero(m.item)}:${numero(m.produto)}`, numero(m.quantidade)]));
			const totalBaixa = (a) => Math.max(0, arred(a.utilizado + a.perdido - (perdasBaixadas.get(`${numero(a.item)}:${numero(a.produto)}`) || 0)));
			for (const [marca, grupo, s] of [[produto.MARCA, produto.GRUPO, setor], ...baixas.map((a) => [a.marca, a.grupo, a.setor])]) {
				const msg = await bloqueioBalanco(marca, grupo, s, t);
				if (msg) throw new ErroEncerramento(409, msg);
			}

			// 1a. lotes/séries do produto acabado e dos componentes (validados de novo pela rotina única ao movimentar)
			const { quantidade: qtdEntrada } = await quantidadeEntrada(op, t);
			const pendentes = [];
			const acabadoControla = String(produto.CONTR_LOTE_SERIE || '').toUpperCase() === 'S' && qtdEntrada > 0;
			const listaAcabado = Array.isArray(lotesAcabado) ? lotesAcabado : [];
			if (acabadoControla && !listaAcabado.length) {
				pendentes.push({ tipo: 'acabado', ent_sai: 'E', item: id, produto: numero(produto.CODIGO), descricao: produto.DESCRICAO, unidade: produto.SIGLA || '', quantidade: qtdEntrada, setor, lotes: [] });
			}
			if (!acabadoControla && listaAcabado.length) throw new ErroEncerramento(422, `O produto ${produto.CODIGO} - ${produto.DESCRICAO} não controla lote/série: retire os lotes do produto acabado.`);
			const informados = new Map((Array.isArray(lotesComponentes) ? lotesComponentes : []).map((l) => [`${numero(l.item)}:${numero(l.produto)}`, Array.isArray(l.lotes) ? l.lotes : []]));
			const empenho = await lotesDoEmpenho(id, t);
			const lotesBaixa = new Map();
			for (const a of baixas) {
				if (String(a.lote_serie || '').toUpperCase() !== 'S') continue;
				const total = totalBaixa(a);
				if (!(total > 0)) continue;
				const saldos = await lotesConsultas.saldosNoSetor(a.produto, a.setor, t);
				const r = lotesDoComponente({ total, informados: informados.get(`${a.item}:${a.produto}`), empenho: empenho.get(String(numero(a.item))), saldos });
				if (r.pendente) {
					pendentes.push({ tipo: 'componente', ent_sai: 'S', item: a.item, produto: a.produto, descricao: a.descricao, unidade: a.sigla_base || '', quantidade: total, setor: a.setor,
						lotes: r.sugestao.map((l) => ({ lote_serie_id: l.lote_serie, quantidade: l.quantidade })), falta: r.falta });
					continue;
				}
				lotesBaixa.set(`${a.item}:${a.produto}`, { lotes: r.lotes, origem: r.origem, texto: nomeLotes(r.lotes, saldos) });
			}
			if (pendentes.length) {
				const partes = pendentes.map((x) => (x.tipo === 'acabado'
					? `os lotes/séries do produto acabado ${x.produto} - ${x.descricao} (${x.quantidade})`
					: `os lotes/séries do componente ${x.produto} - ${x.descricao} (${x.quantidade} no setor ${x.setor}${x.falta ? `; os lotes com saldo cobrem só ${arred(x.quantidade - x.falta)}` : ''})`));
				throw new ErroEncerramento(422, `Para encerrar, informe ${partes.join('; ')}.`, { lotes_necessarios: pendentes, producao: id });
			}

			// 2. grava o ajuste de empenho
			for (const a of ajuste) {
				await exec(`UPDATE ${PROD()}.ajuste_empenho ae SET ae.SETOR = :setor, ae.UTILIZADO = :utilizado, ae.PERDIDO = :perdido,
					ae.ULTIMO_VALOR = :utilizado - (SELECT COALESCE(SUM(m.QUANTIDADE), 0) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.PRODUTO = :produto AND m.TIPO = 'PU' AND m.LOTE_MONTAGEM_ID IS NULL AND IFNULL(m.COMPLEMENTO, '') NOT LIKE 'Perda no apontamento%')
					WHERE ae.PRODUCAO = :id AND ae.PRODUTO = :produto AND ae.ITEM = :item`,
				{ setor: a.setor, utilizado: a.utilizado, perdido: a.perdido, id, produto: a.produto, item: a.item }, t);
			}

			// 3. entrada do produto acabado
			const [custo] = await q(`SELECT COALESCE(SUM(pp.CUSTO * (pp.QUANTIDADE + pp.PERDIDO)) / NULLIF(o.QUANTIDADE, 0), 0) custo
				FROM ${PROD()}.ajuste_empenho pp JOIN ${PROD()}.producoes o ON o.CODIGO = pp.PRODUCAO WHERE pp.PRODUCAO = :id`, { id }, t);
			const custoParcial = arred(custo && custo.custo, 5);
			const fatorAcabado = numero(produto.FATOR_QTDE) || 1;
			const movimentos = [];
			const lotesUsados = [];
			let custoMedio = null;
			if (qtdEntrada > 0) {
				// Movimento e estoque do setor pela rotina única de estoque (services/estoque/movimento.js)
				const g = await estoque.movimentar({
					chave: id, item: id, tipo: 'P', entSai: 'E', produto: produto.CODIGO, setor, quantidade: qtdEntrada,
					unidade: produto.SIGLA || 'UND', itemUnid: numero(produto.ITEM_UNID), fatorVal: numero(produto.FATOR_VAL) || 1, fatorQtde: fatorAcabado,
					valor: custoParcial, custoMedio: custoParcial, ultCusto: custoParcial, dia: momento.dia, hora: momento.hora, complemento: `Ordem Produção: ${id}`,
					documento: { tipo: 'PPCP', chave: id, item: id },
					...(acabadoControla ? { lotes: listaAcabado.map((l) => ({ ...l, producaoId: id })) } : {}),
				}, { transaction: t, req, origem: req ? undefined : 'API', filial: op.FILIAL });
				const diferenca = g.diferenca;
				const ps = { ESTOQUE: g.saldoAntes };
				if (g.lotes && g.lotes.length) lotesUsados.push({ tipo: 'acabado', produto: produto.CODIGO, lotes: g.lotes });
				movimentos.push({ tipo: 'P', produto: produto.CODIGO, setor, quantidade: qtdEntrada, estoque: diferenca });

				// 4. custo médio
				const alterar = p.custoMedio === 'ALTERAR_AUTOMATICAMENTE' || (p.custoMedio !== 'NAO_ALTERAR' && alterarCustoMedio === true);
				if (alterar) {
					const estoqueAntes = Math.max(0, numero(ps && ps.ESTOQUE));
					const novoEstoque = estoqueAntes + diferenca;
					const [cp] = await q(`SELECT CUSTO_MEDIO, ULT_CUSTO FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo FOR UPDATE`, { codigo: produto.CODIGO }, t);
					const atual = numero(cp && cp.CUSTO_MEDIO);
					const novo = novoEstoque > 0 ? arred(((estoqueAntes * atual) + (qtdEntrada * custoParcial)) / novoEstoque, 5) : custoParcial;
					// Custo e histórico do custo pelo serviço único de preços (services/precos)
					await servicoPrecos.gravarCusto({
						produto: produto.CODIGO, custoMedio: novo, ultCusto: custoParcial,
						historico: {
							DATA: momento.dia, ORDEM_PRODUCAO_ID: id, QUANTIDADE: qtdEntrada, VALOR_UNITARIO: custoParcial, VALOR_CUSTO_ATUAL: custoParcial,
							VALOR_CUSTO_MEDIO_ATUAL: atual, VALOR_CUSTO_MEDIO_NOVO: novo, ESTOQUE_ATUAL: estoqueAntes,
						},
					}, { transaction: t, origem: 'PR' });
					custoMedio = { de: atual, para: novo, ultimoDe: numero(cp && cp.ULT_CUSTO), ultimoPara: custoParcial };
				}
			}

			// 5. baixa dos componentes no setor de cada um
			for (const a of baixas) {
				const fm = numero(a.fator_qtde) || 1;
				const total = totalBaixa(a);
				if (!(total > 0)) continue; // tudo já baixado como perda no apontamento
				// Valor da baixa: o custo médio do componente no momento do encerramento
				const g = await estoque.movimentar({
					chave: id, item: a.item, tipo: 'PU', entSai: 'S', produto: a.produto, setor: a.setor, quantidade: total,
					unidade: a.sigla_base || 'UND', itemUnid: numero(a.item_unid), fatorVal: numero(a.fator_val) || 1, fatorQtde: fm,
					valor: numero(a.custo_medio), custoMedio: numero(a.custo_medio), ultCusto: numero(a.ult_custo),
					dia: momento.dia, hora: momento.hora, complemento: `Ordem Produção: ${id}`,
					documento: { tipo: 'PPCP', chave: id, item: a.item },
					...(lotesBaixa.has(`${a.item}:${a.produto}`) ? { lotes: lotesBaixa.get(`${a.item}:${a.produto}`).lotes.map((l) => ({ ...l, producaoId: id })) } : {}),
				}, { transaction: t, req, origem: req ? undefined : 'API', filial: op.FILIAL });
				const diferenca = g.diferenca;
				if (lotesBaixa.has(`${a.item}:${a.produto}`)) lotesUsados.push({ tipo: 'componente', produto: a.produto, origem: lotesBaixa.get(`${a.item}:${a.produto}`).origem, texto: lotesBaixa.get(`${a.item}:${a.produto}`).texto });
				movimentos.push({ tipo: 'PU', produto: a.produto, setor: a.setor, quantidade: total, estoque: diferenca });
			}

			// 6. separação, situação, lote de produção e operações
			// Separação de lotes da OP (lotes_series_orca), como informarLoteSerieProducao do desktop, pela rotina de lotes
			await estoque.apagarReservaLotesOrca({ producao: id }, { transaction: t, req });
			await exec(`UPDATE ${PROD()}.producoes SET SITUACAO = 'E', TERMINO = :termino WHERE CODIGO = :id`, { termino: momento.dataHora, id }, t);
			if (op.LOTE_PRODUCAO) {
				const [l] = await q(`SELECT COUNT(*) total, SUM(SITUACAO = 'E') encerradas FROM ${PROD()}.producoes WHERE LOTE_PRODUCAO = :lote`, { lote: op.LOTE_PRODUCAO }, t);
				if (numero(l.total) === numero(l.encerradas)) await exec(`UPDATE ${PRI()}.lotes_producao SET SITUACAO = 'ENCERRADO' WHERE idlotes_producao = :lote`, { lote: op.LOTE_PRODUCAO }, t);
			}
			if (abertas.length) {
				await exec(`UPDATE ${PROD()}.apontamento SET SITUACAO = 'FINALIZADO', DATA_TERMINO = :dia, HORA_TERMINO = :hora WHERE ID_REGISTRO IN (:ids)`,
					{ dia: momento.dia, hora: momento.hora, ids: abertas.map((o) => o.id) }, t);
				await exec(`UPDATE ${PROD()}.operacao_producao SET SITUACAO = 'FINALIZADA' WHERE PRODUCAO = :id AND COD_BARRAS IN (:barras)`,
					{ id, barras: abertas.map((o) => o.cod_barras) }, t);
			}
			return { op, movimentos, custoMedio, ajuste, componentes, abertas, setor, lotesUsados };
		});

		if (req) {
			const nomes = { A: 'Aberta', E: 'Encerrada' };
			const antesAjuste = new Map(resultado.componentes.map((c) => [`${c.item}:${c.produto}`, c]));
			const mudouAjuste = resultado.ajuste.filter((a) => {
				const c = antesAjuste.get(`${a.item}:${a.produto}`);
				return c && (numero(c.utilizado) !== a.utilizado || numero(c.perdido) !== a.perdido || numero(c.setor) !== a.setor);
			}).length;
			await auditoria.registrar(req, {
				tabela: 'producoes', entidade: 'Ordem de produção', registroId: id, acao: 'A',
				// Custo médio e último custo exatos de antes/depois: o estorno usa para restaurar o custo do produto
				antes: { situacao: nomes[resultado.op.SITUACAO], termino: resultado.op.TERMINO, operacoes_finalizadas: '', ...(resultado.custoMedio ? { custo_medio_produto: String(resultado.custoMedio.de), ultimo_custo_produto: String(resultado.custoMedio.ultimoDe) } : {}) },
				depois: { situacao: 'Encerrada', termino: momento.dataHora.slice(0, 16), operacoes_finalizadas: resultado.abertas.map((o) => o.id).join(','), ...(resultado.custoMedio ? { custo_medio_produto: String(resultado.custoMedio.para), ultimo_custo_produto: String(resultado.custoMedio.ultimoPara) } : {}) },
				rotulos: { situacao: 'Situação', termino: 'Término', operacoes_finalizadas: 'Operações finalizadas no encerramento', custo_medio_produto: 'Custo médio do produto', ultimo_custo_produto: 'Último custo do produto' },
				descricao: `encerramento${automatico ? ' automático' : ''}; ${resultado.movimentos.length} movimento(s) de estoque${mudouAjuste ? `; ajuste de empenho em ${mudouAjuste} componente(s)` : ''}${resultado.custoMedio ? '; custo médio do produto atualizado' : ''}${resultado.lotesUsados.length ? `; lotes/séries: ${resultado.lotesUsados.map((l) => (l.tipo === 'acabado'
					? `produto acabado ${l.produto} ${l.lotes.map((x) => `${[x.lote, x.serie].filter(Boolean).join('/') || x.lote_serie} (${x.quantidade})`).join(', ')}`
					: `componente ${l.produto} ${l.texto}${{ empenho: ' (ajuste de empenho)', automatico: ' (escolha automática FIFO)' }[l.origem] || ''}`)).join('; ')}` : ''}`,
			});
		}
		return {
			sucesso: true, mensagem: `Ordem de produção ${id} encerrada.`, movimentosEstoque: resultado.movimentos.length,
			movimentos: resultado.movimentos, custoMedioAlterado: !!resultado.custoMedio, setorAcabado: resultado.setor, lotes: resultado.lotesUsados,
		};
	} catch (erro) {
		if (erro instanceof ErroEncerramento) return { sucesso: false, status: erro.status, mensagem: erro.message, ...erro.extra };
		if (erro instanceof estoque.ErroEstoque) return { sucesso: false, status: erro.status, mensagem: erro.message, erros: erro.problemas };
		throw erro;
	}
}

/** GET /ordens_producao/:id/encerramento — dados da tela de encerramento (ajuste de empenho, setor, custo médio). */
async function previaHttp(req, res) {
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id));
		if (!(await visibilidade.liberada(req, id, { proprias: true }))) return res.status(404).json({ message: `Ordem de produção ${req.params.id} não encontrada.` });
		res.json(await prever(req, id));
	} catch (erro) {
		if (erro instanceof ErroEncerramento) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao preparar o encerramento da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível carregar o encerramento agora.' });
	}
}

/**
 * POST /ordens_producao/:id/encerrar { componentes?, setor_acabado?, alterar_custo_medio?, lotes_acabado?: [{ lote, serie,
 * validade, fabricacao, quantidade } | { lote_serie_id, quantidade }], lotes_componentes?: [{ item, produto, lotes }] }
 * (424.06 na rota). Faltando lote: 422 com lotes_necessarios [{ tipo, ent_sai, item, produto, descricao, quantidade, setor, lotes }].
 */
async function encerrarHttp(req, res) {
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id));
		if (!(await visibilidade.liberada(req, id, { proprias: true }))) return res.status(404).json({ success: false, message: `Ordem de produção ${req.params.id} não encontrada.` });
		const corpo = req.body || {};
		const r = await encerrar(id, {
			req, componentes: Array.isArray(corpo.componentes) ? corpo.componentes : null, setorAcabado: corpo.setor_acabado,
			alterarCustoMedio: corpo.alterar_custo_medio === true || corpo.alterar_custo_medio === 'S',
			lotesAcabado: Array.isArray(corpo.lotes_acabado) ? corpo.lotes_acabado : null,
			lotesComponentes: Array.isArray(corpo.lotes_componentes) ? corpo.lotes_componentes : null,
		});
		if (!r.sucesso) return res.status(r.status || 400).json({ success: false, message: r.mensagem, campo: r.campo, erros: r.erros, lotes_necessarios: r.lotes_necessarios });
		res.json({ success: true, message: r.mensagem, movimentos_estoque: r.movimentosEstoque, custo_medio_alterado: r.custoMedioAlterado });
	} catch (erro) {
		console.error('Erro ao encerrar a ordem de produção:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível encerrar a ordem de produção agora. Nada foi gravado.' });
	}
}

module.exports = { encerrar, prever, previaHttp, encerrarHttp, quantidadeEntrada, lerOp, ErroEncerramento, lotesDoComponente };
