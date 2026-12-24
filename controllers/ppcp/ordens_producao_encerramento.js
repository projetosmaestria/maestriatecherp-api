const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const estoque = require('../../services/estoque/movimento');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const balancoEstoque = require('../../services/estoque/balanco');
const ajusteEmpenho = require('../../services/ppcp/ajuste_empenho');
const perdaDestino = require('../../services/ppcp/perda_destino');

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
 *      senão pelos separados para a ordem (Separar estoque, 424.05: lotes_series_orca), completados
 *      pela escolha automática FIFO do desktop no PPCP (u_selectloteserie.LoteSerieAutomatico: ordem do código,
 *      até o saldo do lote no setor; o separado para outras ordens abertas não conta e, escolhido, é 422). Faltando lote: 422 com `lotes_necessarios` (a tela e o aplicativo pedem os lotes);
 *   2. grava o ajuste de empenho (setor, utilizado e perdido de cada componente; ULTIMO_VALOR) pelo serviço único
 *      services/ppcp/ajuste_empenho.js (o mesmo da tela PPCP > Ajuste de empenho), validado como o
 *      AjustesEmpenho.sbValidarSalvarClick (setor zerado, INFORMA_UTILIZADO obrigatório no encerramento) e com o
 *      perdido não menor que o já baixado no apontamento (decisões de 19/11/2026, docs/ppcp_ajuste_empenho);
 *   3. entrada (P) do produto acabado no setor do produto acabado: o único setor ativo do usuário ou o da OP (sem
 *      setor na OP, o escolhido na tela); quantidade = o produzido na última operação menos o já encerrado parcialmente
 *      (services/ppcp/encerramento_parcial.js; o desktop usa a quantidade da OP menos o parcial, e dava entrada do que não
 *      foi produzido: decisão 7 de 22/12/2026) ou, sem produção apontada, a quantidade da OP; custo unitário = soma(custo × (utilizado + perdido)) / quantidade que ENTRA no estoque
 *      pela OP (esta entrada + o já entrado nos encerramentos parciais), e não a quantidade da OP: com o produzido
 *      diferente do previsto, dividir pela quantidade da OP fazia o valor do consumo não fechar com o valor da entrada
 *      (correção de 22/11/2026, docs/ppcp_op/custo_encerramento.md; consumido por utilizado + perdido: decisão 11 de
 *      19/11/2026). O desktop continua com custo × (previsto + perdido) / quantidade da OP;
 *   4. custo médio do produto conforme CALC_CUSTO_MEDIO_ORDEM_PRODUC (ALTERAR_AUTOMATICAMENTE, NAO_ALTERAR ou
 *      PERGUNTAR — a tela pergunta; no encerramento automático, sem pergunta, não altera) + historico_custo_produto; as
 *      unidades dos encerramentos parciais ainda em estoque entram na média com o custo da OP (correção de 23/12/2026);
 *   5. baixa (PU) de cada componente com utilizado > 0 no setor do componente (utilizado + perdido);
 *   5a. entrada (PED) de cada perda com produto destino (sucata, retalho...) no setor do produto acabado, sem valor
 *      (services/ppcp/perda_destino.js, docs/ppcp_op/perda_produto_destino.md);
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

// Os erros do serviço do ajuste (ErroAjuste) e os do encerramento respondem do mesmo jeito (status + mensagem + extra)
class ErroEncerramento extends ajusteEmpenho.ErroAjuste {}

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
	const [p] = await q(`SELECT PRODUCAO_SEM_OPERACAO, CALC_CUSTO_MEDIO_ORDEM_PRODUC, SETOR_PRODUTO_ACABADO_PCP_ID FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return {
		...(await ajusteEmpenho.parametros(t)),
		semOperacao: String((p && p.PRODUCAO_SEM_OPERACAO) || 'False').trim().toLowerCase() === 'true',
		custoMedio: String((p && p.CALC_CUSTO_MEDIO_ORDEM_PRODUC) || 'PERGUNTAR').trim().toUpperCase(),
		setorPadrao: numero(p && p.SETOR_PRODUTO_ACABADO_PCP_ID),
	};
}

// Setores do usuário, componentes, lotes do empenho e validação do ajuste: serviço único do ajuste de empenho
const { setoresDoUsuario, lerComponentes, lotesDoEmpenho, lotesDoComponente, lotesSeparados } = ajusteEmpenho;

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
	const produzido = await somaUltima(false);
	if (parcial > 0) return { quantidade: Math.max(0, arred(produzido - parcial)), origem: 'parcial', parcial };
	if (produzido > 0) return { quantidade: produzido, origem: 'produzido', parcial: 0 };
	return { quantidade: numero(op.QUANTIDADE), origem: 'ordem', parcial: 0 };
}

/**
 * Custo unitário do produto acabado no encerramento: o valor consumido (soma de custo × (utilizado + perdido) do
 * empenho) dividido pela quantidade que entra no estoque pela OP — a entrada deste encerramento mais o que já entrou
 * nos encerramentos parciais (o mesmo custo unitário para todas as parcelas da OP). Nunca pela quantidade da OP: é a
 * mesma coisa só quando o produzido é igual ao previsto. Sem quantidade entrando não há custo (e não há entrada).
 * entrada = o que quantidadeEntrada() devolve ({ quantidade, parcial }).
 */
function custoUnitarioAcabado(consumido, entrada) {
	const base = arred(Math.max(0, numero(entrada && entrada.quantidade)) + Math.max(0, numero(entrada && entrada.parcial)));
	const total = numero(consumido);
	if (!(base > 0) || !(numero(entrada && entrada.quantidade) > 0)) return { consumido: arred(total, 5), quantidade: base, unitario: 0 };
	return { consumido: arred(total, 5), quantidade: base, unitario: arred(total / base, 5) };
}

/**
 * O que entrou nos encerramentos parciais desta OP, no setor do produto acabado, e ainda não está no custo médio. O parcial do
 * SAX Web não muda o custo; o do desktop, com "Alterar automaticamente", muda e grava o histórico: o que já está lá é descontado.
 */
async function parciaisSemCusto(op, setor, t) {
	const [[m], [h], [s]] = await Promise.all([
		q(`SELECT COALESCE(SUM(QUANTIDADE / IF(COALESCE(FATOR_QTDE, 0) = 0, 1, FATOR_QTDE)), 0) total FROM ${PRI()}.mvto_produtos
			WHERE CHAVE_MVTO = :id AND TIPO = 'P' AND ENT_SAI = 'E' AND PRODUTO = :produto AND SETOR = :setor AND ENCERRAMENTO_PARCIAL_ID > 0 AND LOTE_MONTAGEM_ID IS NULL`, { id: op.CODIGO, produto: op.PRODUTO, setor }, t),
		q(`SELECT COALESCE(SUM(QUANTIDADE), 0) total FROM ${PRI()}.historico_custo_produto WHERE ORDEM_PRODUCAO_ID = :id AND PRODUTO_ID = :produto`, { id: op.CODIGO, produto: op.PRODUTO }, t),
		q(`SELECT COALESCE(SUM(ESTOQUE), 0) total FROM ${PRI()}.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor`, { produto: op.PRODUTO, setor }, t),
	]);
	return { quantidade: Math.max(0, arred(numero(m && m.total) - numero(h && h.total))), estoque: numero(s && s.total) };
}

/**
 * Custo médio do produto acabado: o estoque de antes da OP pelo custo atual e o que a OP produziu (esta entrada e os parciais
 * que continuam no estoque) pelo custo dela. O parcial conta até o saldo do setor: o que já saiu não entra na média.
 */
function mediaComParciais({ estoqueAntes, diferenca, entrada, parcial, atual, unitario }) {
	const doParcial = Math.min(Math.max(0, numero(parcial)), Math.max(0, numero(estoqueAntes)));
	const estoqueAnterior = arred(Math.max(0, numero(estoqueAntes)) - doParcial);
	const quantidade = arred(numero(entrada) + doParcial);
	const novoEstoque = Math.max(0, numero(estoqueAntes)) + numero(diferenca);
	const novo = novoEstoque > 0 ? arred(((estoqueAnterior * numero(atual)) + (quantidade * numero(unitario))) / novoEstoque, 5) : numero(unitario);
	return { novo, quantidade, estoqueAnterior };
}

// Balanço de inventário aberto ou encerrado depois de agora (uFuncoesEstoque.pas): serviço compartilhado de estoque
async function bloqueioBalanco(marca, grupo, setor, t) {
	return balancoEstoque.bloqueio({ marca, grupo, setor }, { transaction: t });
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
	const [produto, componentes, setores, entrada, perdas, ops] = await Promise.all([
		lerProduto(op.PRODUTO), lerComponentes(id), setoresDoUsuario(req), quantidadeEntrada(op), perdaDestino.listar(id),
		q(`SELECT SITUACAO FROM ${PROD()}.apontamento WHERE PRODUCAO = :id AND ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PROD()}.apontamento x WHERE x.COD_BARRAS = apontamento.COD_BARRAS AND x.PRODUCAO = apontamento.PRODUCAO)`, { id }),
	]);
	const todos = await q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0 ORDER BY NOME`);
	const nomeSetor = (c) => (todos.find((s) => s.codigo === numero(c)) || {}).nome || '';
	const acabado = setores.length === 1 ? setores[0].codigo : numero(op.SETOR_ACABADO);
	const abertas = ops.filter((o) => String(o.SITUACAO).trim().toUpperCase() !== 'FINALIZADO').length;
	// Lotes sugeridos dos componentes que controlam lote (empenho do desktop ou FIFO no setor do componente)
	const empenho = await lotesDoEmpenho(id);
	const separados = await lotesSeparados(id);
	const sugestoes = new Map();
	for (const c of componentes) {
		if (c.lote_serie !== 'S' || !numero(c.setor)) continue;
		const total = arred((numero(c.utilizado) || numero(c.previsto)) + numero(c.perdido));
		const saldos = await lotesConsultas.saldosNoSetor(c.produto, c.setor, null, { producao: id, item: c.item });
		const r = lotesDoComponente({ total, empenho: empenho.get(String(numero(c.item))), separados: separados.get(String(numero(c.item))), saldos });
		const lista = (r.lotes || r.sugestao || []).map((l) => {
			const sl = saldos.find((x) => x.id === numero(l.lote_serie));
			return { lote_serie_id: numero(l.lote_serie), lote: sl ? sl.lote : '', serie: sl ? sl.serie : '', validade: sl ? sl.validade : null, quantidade: numero(l.quantidade) };
		});
		sugestoes.set(`${c.item}:${c.produto}`, { origem: r.origem || 'pendente', lotes: lista });
	}
	// Custo previsto do produto acabado, pela mesma conta do encerramento (o utilizado ainda não informado vale o previsto,
	// como a tela sugere); a tela refaz a conta com o que o usuário digita: soma(custo do componente × (utilizado + perdido))
	// ÷ custo_previsto.quantidade (public/dist/js/ppcp/production_orders/utils/custo_previsto.js do SAX Web)
	const consumidoPrevisto = componentes.reduce((s, c) => s + numero(c.custo) * ((numero(c.utilizado) || numero(c.previsto)) + numero(c.perdido)), 0);
	return {
		codigo: op.CODIGO, situacao: op.SITUACAO, quantidade: numero(op.QUANTIDADE),
		produto: { codigo: op.PRODUTO, descricao: produto ? produto.DESCRICAO : '', unidade: produto ? produto.SIGLA : '', lote_serie: produto && produto.CONTR_LOTE_SERIE === 'S' },
		entrada,
		custo_previsto: custoUnitarioAcabado(consumidoPrevisto, entrada),
		setor_acabado: { codigo: acabado, nome: nomeSetor(acabado), escolher: !acabado, sugestao: p.setorPadrao || null },
		setores, todos_setores: todos,
		// Perdas que dão entrada em outro produto ao encerrar (no setor do produto acabado)
		perdas_destino: perdas.map((x) => ({ item: x.item, componente: x.componente, componente_descricao: x.componente_descricao, produto: x.produto, descricao: x.descricao, quantidade: x.quantidade, unidade: x.unidade, lote: x.lote })),
		perdas_problemas: perdaDestino.problemas(perdas),
		componentes: componentes.map((c) => ({
			item: c.item, produto: c.produto, descricao: c.descricao, unidade: c.unidade, previsto: numero(c.previsto),
			utilizado: numero(c.utilizado), perdido: numero(c.perdido), custo: numero(c.custo), setor: numero(c.setor), setor_nome: nomeSetor(c.setor),
			lote: c.lote, lote_serie: c.lote_serie === 'S',
			...(sugestoes.has(`${c.item}:${c.produto}`) ? { lotes_sugeridos: sugestoes.get(`${c.item}:${c.produto}`).lotes, lotes_origem: sugestoes.get(`${c.item}:${c.produto}`).origem } : {}),
		})),
		operacoes: { total: ops.length, abertas, permite_abertas: p.semOperacao },
		custo_medio: p.custoMedio,
		informa_utilizado_todos: p.informaTodos,
	};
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

			// Ajuste de empenho (serviço único; o perdido não fica menor que o já baixado como perda no apontamento)
			const setoresValidos = new Set((await q(`SELECT CODIGO FROM ${PRI()}.setores WHERE CODIGO > 0`, {}, t)).map((s) => numero(s.CODIGO)));
			const baixadasPerda = await ajusteEmpenho.perdasBaixadas(id, t);
			const ajuste = ajusteEmpenho.ajusteValidado(componentes, enviado, p, setoresValidos, { modo: 'encerrar', baixadas: baixadasPerda });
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

			// Perdas com produto destino: entram no setor do produto acabado (passo 5a)
			const perdas = await perdaDestino.listar(id, t);
			const problemasPerdas = perdaDestino.problemas(perdas);
			if (problemasPerdas.length) throw new ErroEncerramento(422, problemasPerdas.join(' '));

			// Balanço de inventário (produto acabado, componentes e destino das perdas)
			const baixas = ajuste.filter((a) => a.utilizado > 0);
			// Perdas já baixadas no apontamento (services/ppcp/apontamento.registrarPerda: PU com a chave da OP, o item do empenho e
			// COMPLEMENTO 'Perda no apontamento...', somadas também ao PERDIDO do empenho): descontadas para não baixar duas vezes
			const totalBaixa = (a) => Math.max(0, arred(a.utilizado + a.perdido - (baixadasPerda.get(`${numero(a.item)}:${numero(a.produto)}`) || 0)));
			for (const [marca, grupo, s] of [[produto.MARCA, produto.GRUPO, setor], ...baixas.map((a) => [a.marca, a.grupo, a.setor]), ...perdas.map((x) => [x.marca, x.grupo, setor])]) {
				const msg = await bloqueioBalanco(marca, grupo, s, t);
				if (msg) throw new ErroEncerramento(409, msg);
			}

			// 1a. lotes/séries do produto acabado e dos componentes (validados de novo pela rotina única ao movimentar)
			const entrada = await quantidadeEntrada(op, t);
			const qtdEntrada = entrada.quantidade;
			const pendentes = [];
			const acabadoControla = String(produto.CONTR_LOTE_SERIE || '').toUpperCase() === 'S' && qtdEntrada > 0;
			const listaAcabado = Array.isArray(lotesAcabado) ? lotesAcabado : [];
			if (acabadoControla && !listaAcabado.length) {
				pendentes.push({ tipo: 'acabado', ent_sai: 'E', item: id, produto: numero(produto.CODIGO), descricao: produto.DESCRICAO, unidade: produto.SIGLA || '', quantidade: qtdEntrada, setor, lotes: [] });
			}
			if (!acabadoControla && listaAcabado.length) throw new ErroEncerramento(422, `O produto ${produto.CODIGO} - ${produto.DESCRICAO} não controla lote/série: retire os lotes do produto acabado.`);
			const informados = new Map((Array.isArray(lotesComponentes) ? lotesComponentes : []).map((l) => [`${numero(l.item)}:${numero(l.produto)}`, Array.isArray(l.lotes) ? l.lotes : []]));
			const empenho = await lotesDoEmpenho(id, t);
			const separados = await lotesSeparados(id, t);
			const reservados = [];
			const lotesBaixa = new Map();
			for (const a of baixas) {
				if (String(a.lote_serie || '').toUpperCase() !== 'S') continue;
				const total = totalBaixa(a);
				if (!(total > 0)) continue;
				const saldos = await lotesConsultas.saldosNoSetor(a.produto, a.setor, t, { producao: id, item: a.item });
				const r = lotesDoComponente({ total, informados: informados.get(`${a.item}:${a.produto}`), empenho: empenho.get(String(numero(a.item))), separados: separados.get(String(numero(a.item))), saldos });
				if (r.pendente) {
					pendentes.push({ tipo: 'componente', ent_sai: 'S', item: a.item, produto: a.produto, descricao: a.descricao, unidade: a.sigla_base || '', quantidade: total, setor: a.setor,
						lotes: r.sugestao.map((l) => ({ lote_serie_id: l.lote_serie, quantidade: l.quantidade })), falta: r.falta });
					continue;
				}
				reservados.push(...ajusteEmpenho.lotesDeOutrasOrdens(r.lotes, saldos).map((x) => `${a.descricao || a.produto}: ${x}.`));
				lotesBaixa.set(`${a.item}:${a.produto}`, { lotes: r.lotes, origem: r.origem, texto: nomeLotes(r.lotes, saldos) });
			}
			if (reservados.length) throw new ErroEncerramento(422, `${reservados.join(' ')} Escolha outro lote ou retire a separação da outra ordem (Mais ações > Separar estoque).`);
			if (pendentes.length) {
				const partes = pendentes.map((x) => (x.tipo === 'acabado'
					? `os lotes/séries do produto acabado ${x.produto} - ${x.descricao} (${x.quantidade})`
					: `os lotes/séries do componente ${x.produto} - ${x.descricao} (${x.quantidade} no setor ${x.setor}${x.falta ? `; os lotes com saldo cobrem só ${arred(x.quantidade - x.falta)}` : ''})`));
				throw new ErroEncerramento(422, `Para encerrar, informe ${partes.join('; ')}.`, { lotes_necessarios: pendentes, producao: id });
			}

			// 2. grava o ajuste de empenho (por OP + ITEM + PRODUTO, serviço único)
			for (const a of ajuste) await ajusteEmpenho.gravarLinha(id, a, t);

			// 3. entrada do produto acabado; custo pelo consumido de fato: utilizado + perdido (decisão 11 de 19/11/2026),
			// dividido pela quantidade que entra no estoque (não pela quantidade da OP: correção de 22/11/2026)
			const [custo] = await q(`SELECT COALESCE(SUM(pp.CUSTO * (pp.UTILIZADO + pp.PERDIDO)), 0) consumido
				FROM ${PROD()}.ajuste_empenho pp WHERE pp.PRODUCAO = :id`, { id }, t);
			const custoAcabado = custoUnitarioAcabado(custo && custo.consumido, entrada);
			const custoParcial = custoAcabado.unitario;
			const fatorAcabado = numero(produto.FATOR_QTDE) || 1;
			const movimentos = [];
			const lotesUsados = [];
			let custoMedio = null;
			let acabado = null; // movimento da entrada do produto acabado
			if (qtdEntrada > 0) {
				// Movimento e estoque do setor pela rotina única de estoque (services/estoque/movimento.js)
				const g = await estoque.movimentar({
					chave: id, item: id, tipo: 'P', entSai: 'E', produto: produto.CODIGO, setor, quantidade: qtdEntrada,
					unidade: produto.SIGLA || 'UND', itemUnid: numero(produto.ITEM_UNID), fatorVal: numero(produto.FATOR_VAL) || 1, fatorQtde: fatorAcabado,
					valor: custoParcial, custoMedio: custoParcial, ultCusto: custoParcial, dia: momento.dia, hora: momento.hora, complemento: `Ordem Produção: ${id}`,
					documento: { tipo: 'PPCP', chave: id, item: id },
					...(acabadoControla ? { lotes: listaAcabado.map((l) => ({ ...l, producaoId: id })) } : {}),
				}, { transaction: t, req, origem: req ? undefined : 'API', filial: op.FILIAL });
				acabado = g;
				if (g.lotes && g.lotes.length) lotesUsados.push({ tipo: 'acabado', produto: produto.CODIGO, lotes: g.lotes });
				movimentos.push({ tipo: 'P', produto: produto.CODIGO, setor, quantidade: qtdEntrada, estoque: g.diferenca });
			}

			// 4. custo médio: esta entrada mais o que já entrou nos parciais e ainda não foi considerado no custo (inclusive
			// quando os parciais já cobriram tudo e não há entrada agora)
			const alterar = p.custoMedio === 'ALTERAR_AUTOMATICAMENTE' || (p.custoMedio !== 'NAO_ALTERAR' && alterarCustoMedio === true);
			const parciais = alterar && entrada.parcial > 0 ? await parciaisSemCusto(op, setor, t) : { quantidade: 0, estoque: 0 };
			if (alterar && (qtdEntrada > 0 || parciais.quantidade > 0)) {
				const unitario = qtdEntrada > 0 ? custoParcial : arred(custoAcabado.consumido / custoAcabado.quantidade, 5);
				const estoqueAntes = Math.max(0, acabado ? numero(acabado.saldoAntes) : parciais.estoque);
				const [cp] = await q(`SELECT CUSTO_MEDIO, ULT_CUSTO FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo FOR UPDATE`, { codigo: produto.CODIGO }, t);
				const atual = numero(cp && cp.CUSTO_MEDIO);
				const media = mediaComParciais({ estoqueAntes, diferenca: acabado ? acabado.diferenca : 0, entrada: qtdEntrada, parcial: parciais.quantidade, atual, unitario });
				if (media.quantidade > 0) {
					// Custo e histórico do custo pelo serviço único de preços (services/precos)
					await servicoPrecos.gravarCusto({
						produto: produto.CODIGO, custoMedio: media.novo, ultCusto: unitario,
						historico: {
							DATA: momento.dia, ORDEM_PRODUCAO_ID: id, QUANTIDADE: media.quantidade, VALOR_UNITARIO: unitario, VALOR_CUSTO_ATUAL: unitario,
							VALOR_CUSTO_MEDIO_ATUAL: atual, VALOR_CUSTO_MEDIO_NOVO: media.novo, ESTOQUE_ATUAL: media.estoqueAnterior,
						},
					}, { transaction: t, origem: 'PR' });
					custoMedio = { de: atual, para: media.novo, ultimoDe: numero(cp && cp.ULT_CUSTO), ultimoPara: unitario };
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

			// 5a. entrada das perdas com produto destino, sem valor (o custo do produto acabado já está calculado)
			movimentos.push(...await perdaDestino.darEntrada(id, perdas, { setor, momento, filial: op.FILIAL, req, transaction: t }));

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
			return { op, movimentos, custoMedio, ajuste, componentes, abertas, setor, lotesUsados, custoAcabado, perdas };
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
				descricao: `encerramento${automatico ? ' automático' : ''}; ${resultado.movimentos.length} movimento(s) de estoque${mudouAjuste ? `; ajuste de empenho em ${mudouAjuste} componente(s)` : ''}${resultado.perdas.length ? `; entrada de perda: ${resultado.perdas.map((x) => `${x.produto} - ${x.descricao} (${x.quantidade} ${x.unidade})`).join(', ')}` : ''}${resultado.custoMedio ? '; custo médio do produto atualizado' : ''}${resultado.lotesUsados.length ? `; lotes/séries: ${resultado.lotesUsados.map((l) => (l.tipo === 'acabado'
					? `produto acabado ${l.produto} ${l.lotes.map((x) => `${[x.lote, x.serie].filter(Boolean).join('/') || x.lote_serie} (${x.quantidade})`).join(', ')}`
					: `componente ${l.produto} ${l.texto}${{ empenho: ' (ajuste de empenho)', separado: ' (separados para a ordem)', separado_automatico: ' (separados para a ordem e escolha automática FIFO)', automatico: ' (escolha automática FIFO)' }[l.origem] || ''}`)).join('; ')}` : ''}`,
			});
		}
		return {
			sucesso: true, mensagem: `Ordem de produção ${id} encerrada.`, movimentosEstoque: resultado.movimentos.length,
			movimentos: resultado.movimentos, custoMedioAlterado: !!resultado.custoMedio, setorAcabado: resultado.setor, lotes: resultado.lotesUsados,
			custoAcabado: resultado.custoAcabado,
		};
	} catch (erro) {
		if (erro instanceof ajusteEmpenho.ErroAjuste) return { sucesso: false, status: erro.status, mensagem: erro.message, ...erro.extra };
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
		if (erro instanceof ajusteEmpenho.ErroAjuste) return res.status(erro.status).json({ message: erro.message });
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

module.exports = { encerrar, prever, previaHttp, encerrarHttp, quantidadeEntrada, custoUnitarioAcabado, mediaComParciais, lerOp, ErroEncerramento, lotesDoComponente };
