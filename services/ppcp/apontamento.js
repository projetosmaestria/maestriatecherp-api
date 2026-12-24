const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const visibilidade = require('../../utils/visibilidade_producao');

/*
 * SERVIÇO ÚNICO DO APONTAMENTO DE PRODUÇÃO (PPCP > Operações/Apontamentos, Apontamento direto e aplicativo).
 *
 * Porte das regras do desktop (PCP/data_module/u_dm_operacao.pas, PCP/forms_cadastro/u_cadastrooperacao.pas e
 * PCP/FuncoesPCP.pas). Toda gravação de apontamento passa por aqui — as rotas /apontamento/* (aplicativo e tela) e o
 * apontamento em lote do painel (/operacoes/apontamento_lote) — sempre numa transação (dbPrincipal, tabelas com o
 * nome completo do banco, para o estoque e o financeiro entrarem na mesma transação).
 *
 * Modelo do desktop (banco _producao):
 *   apontamento          cabeçalho, uma linha por operação da OP (SITUACAO: NAO INICIADA, EM ANDAMENTO, PAUSADA, FINALIZADO)
 *   apontamento_entrada  entradas de quantidade na operação (COD_BARRAS_ENTRADA = 6 últimos do código da operação + 1 + id)
 *   apontamento_detalhe  apontamentos de tempo (início/fim, produzido, perdido; COD_BARRAS_APONTAMENTO = ... + 2 + id)
 *   apontamento_parada   pausas (motivo em publico.cad_status)
 *   operacao_producao    etapa da OP: a SITUACAO acompanha a do apontamento no vocabulário que o encerramento e o
 *                        estorno já gravam (NÃO INICIADA, EM ANDAMENTO, PAUSADO, FINALIZADA) — SITUACAO_OPERACAO abaixo
 *
 * Quem apontou: coluna USUARIO_ID em apontamento_detalhe, _entrada e _parada (scripts_banco/script_ppcp_apontamento.sql);
 * sem a coluna (base sem o script), grava como antes.
 *
 * O encerramento da OP (última operação finalizada, parâmetro FATURAR_ENCERRAR_FINALIZAR_OP) é feito DEPOIS do commit
 * por encerrarOpSeUltima(), sempre pela rotina oficial (ordens_producao.encerrarProducaoCore).
 */

const PROD = () => bancoEmpresa.banco('producao');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

const SIT = { NAO_INICIADA: 'NAO INICIADA', ANDAMENTO: 'EM ANDAMENTO', PAUSADA: 'PAUSADA', FINALIZADO: 'FINALIZADO' };
const SITUACAO_OPERACAO = { 'NAO INICIADA': 'NÃO INICIADA', 'EM ANDAMENTO': 'EM ANDAMENTO', PAUSADA: 'PAUSADO', FINALIZADO: 'FINALIZADA' };
const NOMES_SITUACAO = { 'NAO INICIADA': 'Não iniciada', 'EM ANDAMENTO': 'Em andamento', PAUSADA: 'Pausada', FINALIZADO: 'Finalizada' };

class ErroApontamento extends Error {
	constructor(status, mensagem, extra = {}) {
		super(mensagem);
		this.status = status;
		this.extra = extra;
	}
}

const q = (sql, replacements, t) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction: t });
const exec = async (sql, replacements, t) => {
	const [, meta] = await dbPrincipal.query(sql, { replacements, transaction: t });
	return meta && meta.affectedRows !== undefined ? meta.affectedRows : numero(meta);
};
const inserir = async (sql, replacements, t) => {
	const [id] = await dbPrincipal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return id;
};
const emTransacao = (rotina) => dbPrincipal.transaction(rotina);

function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const dia = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	const hora = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
	return { dia, hora, dataHora: `${dia} ${hora}` };
}

// Colunas criadas pelo script (USUARIO_ID, colunas novas de apon_perda/apon_retalho): conferidas uma vez por empresa
const temColuna = (tabela, coluna) => require('./roteiro').temColuna(`${PROD()}.${tabela}`, coluna);

/**
 * Código de barras filho (entrada = 1, apontamento = 2), igual ao RightStr(CodBarras, 6) + sufixo + Espacos(ID, 6, 'D', '0')
 * do desktop: IDs com mais de 6 dígitos são cortados, não só preenchidos.
 */
function codigoFilho(codBarrasOperacao, sufixo, id) {
	return `${String(codBarrasOperacao || '').slice(-6)}${sufixo}${String(id).padStart(6, '0').slice(-6)}`;
}

/* ------------------------------------------------------------------ parâmetros */

/**
 * Parâmetros do sistema (principal.parametros, aba PCP do desktop) que o apontamento lê. ENTRADA_AUTOMATICA_PRODUCAO
 * é gravado pelo desktop como 'True'/'False'; os demais como S/N (GERAR_CONTA_PAGAR_APONTAMENTO: N, A ou I).
 */
async function parametros(t) {
	const [p] = await q(`SELECT APONTA_MAIS_QUE_OP, ENTRADA_AUTOMATICA_PRODUCAO, ENTRADA_AUTO_CODIGO_BARRA, GERAR_CONTA_PAGAR_APONTAMENTO,
		PROXIMA_OPERACAO_AUTOMATICA, ENCERRA_OPERACAO_ANTERIOR, FATURAR_ENCERRAR_FINALIZAR_OP, ORDENACAO_APONTAMENTO_OPER
		FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	const v = (c) => String((p && p[c]) || '').trim();
	return {
		apontaMaisQueOp: v('APONTA_MAIS_QUE_OP').toUpperCase() !== 'N',
		entradaAutomatica: v('ENTRADA_AUTOMATICA_PRODUCAO').toLowerCase() === 'true',
		gerarContaPagar: ['A', 'I'].includes(v('GERAR_CONTA_PAGAR_APONTAMENTO').toUpperCase()) ? v('GERAR_CONTA_PAGAR_APONTAMENTO').toUpperCase() : 'N',
		proximaAutomatica: v('PROXIMA_OPERACAO_AUTOMATICA').toUpperCase() === 'S',
		encerraAnterior: v('ENCERRA_OPERACAO_ANTERIOR').toUpperCase() === 'S',
		encerrarOp: v('FATURAR_ENCERRAR_FINALIZAR_OP').toUpperCase() === 'S',
		ordenada: v('ORDENACAO_APONTAMENTO_OPER').toUpperCase() === 'S',
	};
}

/* ------------------------------------------------------------------ contexto da operação */

const SELECT_CONTEXTO = () => `SELECT a.ID_REGISTRO, TRIM(a.COD_BARRAS) COD_BARRAS, a.OPERACAO_PRODUCAO_ID, UPPER(TRIM(a.SITUACAO)) SITUACAO,
		a.TEMPO_PREV, a.TEMPO_GASTO, a.PRODUCAO, a.PRIORIDADE, a.DATA_INICIO AP_DATA_INICIO,
		op.ID OP_ID, op.OPERACAO, op.COD_CELULA_TER, op.COD_RECURSO, op.DESCRICAO OPERACAO_DESCRICAO, op.SITUACAO OP_SITUACAO_ETAPA,
		p.PRODUTO, p.QUANTIDADE PRODUCAO_QTDE, p.FILIAL, p.SITUACAO OP_SITUACAO, p.COD_PRODUCAO, p.LOTE,
		c.CODIGO CELULA_COD, c.NOME CELULA_NOME, c.TIPO CELULA_TIPO, c.TEMPO_CELULA, c.INFORMAR_PERDA,
		r.CODIGO RECURSO_COD, r.NOME RECURSO_NOME
	FROM ${PROD()}.apontamento a
	LEFT JOIN ${PROD()}.operacao_producao op ON op.ID = a.OPERACAO_PRODUCAO_ID
	LEFT JOIN ${PROD()}.producoes p ON p.CODIGO = a.PRODUCAO
	LEFT JOIN ${PROD()}.celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
	LEFT JOIN ${PROD()}.recursos r ON r.CODIGO = op.COD_RECURSO`;

/**
 * Operação pelo código de barras (codBarras) ou pela etapa da OP (operacaoId = operacao_producao.ID). Com o req, só
 * operações de OPs das empresas liberadas ao usuário (as demais respondem como não encontradas). O cabeçalho é a
 * primeira linha de apontamento da operação (o apontamento em lote antigo gravava uma linha por evento).
 */
async function contexto({ codBarras = null, operacaoId = null }, { req = null, t = null, travar = false } = {}) {
	const cond = req ? await visibilidade.condicao(req, 'p') : '';
	const where = codBarras ? 'a.COD_BARRAS = :chave' : 'a.OPERACAO_PRODUCAO_ID = :chave';
	const [linha] = await q(`${SELECT_CONTEXTO()} WHERE ${where} ${cond} ORDER BY a.ID_REGISTRO LIMIT 1${travar ? ' FOR UPDATE' : ''}`,
		{ chave: codBarras ? String(codBarras).trim() : numero(operacaoId) }, t);
	if (!linha) return null;
	linha.SITUACAO = linha.SITUACAO || SIT.NAO_INICIADA;
	return linha;
}

function exigirOpAberta(ctx) {
	if (String(ctx.OP_SITUACAO || '').toUpperCase() === 'E') {
		throw new ErroApontamento(409, `A ordem de produção ${ctx.PRODUCAO} já está encerrada: a operação ${ctx.COD_BARRAS} não pode mais ser apontada. Para apontar, estorne o encerramento em PPCP > Ordens de produção.`);
	}
}

/**
 * Parâmetro "Operação ordenada no apontamento" (ORDENACAO_APONTAMENTO_OPER = 'S'): a operação só é iniciada ou
 * apontada depois de finalizadas as operações anteriores (prioridade menor) da mesma ordem. 422 com a lista.
 */
async function conferirOrdem(ctx, p, t) {
	if (!p.ordenada || !(numero(ctx.PRIORIDADE) > 1)) return;
	const pendentes = await q(`SELECT a.PRIORIDADE prioridade, TRIM(a.COD_BARRAS) cod_barras, UPPER(TRIM(a.SITUACAO)) situacao,
			COALESCE(NULLIF(CONVERT(TRIM(o.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', a.PRIORIDADE)) descricao
		FROM ${PROD()}.apontamento a LEFT JOIN ${PROD()}.operacao_producao o ON o.ID = a.OPERACAO_PRODUCAO_ID
		WHERE a.PRODUCAO = :producao AND a.PRIORIDADE < :prioridade AND UPPER(TRIM(a.SITUACAO)) <> 'FINALIZADO'
		  AND a.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PROD()}.apontamento x WHERE x.PRODUCAO = a.PRODUCAO AND x.COD_BARRAS = a.COD_BARRAS)
		ORDER BY a.PRIORIDADE`, { producao: ctx.PRODUCAO, prioridade: numero(ctx.PRIORIDADE) }, t);
	if (!pendentes.length) return;
	const lista = pendentes.map((o) => `${o.prioridade}ª ${o.descricao} (${NOMES_SITUACAO[o.situacao] || o.situacao || 'não iniciada'})`).join('; ');
	throw new ErroApontamento(422, `A ordem de produção ${ctx.PRODUCAO} segue a ordem das operações (parâmetro "Operação ordenada no apontamento"): finalize antes ${lista}.`,
		{ operacoes_pendentes: pendentes });
}

/* ------------------------------------------------------------------ situação */

/**
 * Grava a situação da operação no apontamento (como Tdm_operacao.AtualizarSituacaoOperacao: FINALIZADO grava o
 * término; as demais o limpam) e a mesma situação na etapa da OP (operacao_producao). Ao sair de "não iniciada",
 * grava o início real no apontamento e, se a OP ainda não tem início, em producoes.INICIO (o encerramento exige).
 */
async function definirSituacao(ctx, nova, t, momento = agora()) {
	const anterior = ctx.SITUACAO || SIT.NAO_INICIADA;
	const sets = ['SITUACAO = :nova'];
	if (nova === SIT.FINALIZADO) sets.push('DATA_TERMINO = :dia', 'HORA_TERMINO = :hora');
	else sets.push("DATA_TERMINO = '0000-00-00'", "HORA_TERMINO = '00:00:00'");
	if (anterior === SIT.NAO_INICIADA && nova !== SIT.NAO_INICIADA) sets.push('DATA_INICIO = :dia', 'HORA_INICIO = :hora');
	await exec(`UPDATE ${PROD()}.apontamento SET ${sets.join(', ')} WHERE ID_REGISTRO = :id`, { nova, dia: momento.dia, hora: momento.hora, id: ctx.ID_REGISTRO }, t);
	if (ctx.OPERACAO_PRODUCAO_ID) {
		await exec(`UPDATE ${PROD()}.operacao_producao SET SITUACAO = :s WHERE ID = :id`, { s: SITUACAO_OPERACAO[nova], id: ctx.OPERACAO_PRODUCAO_ID }, t);
	}
	if (anterior === SIT.NAO_INICIADA && nova !== SIT.NAO_INICIADA) {
		await exec(`UPDATE ${PROD()}.producoes SET INICIO = :inicio WHERE CODIGO = :producao AND (INICIO IS NULL OR INICIO < '1900-01-02')`,
			{ inicio: momento.dataHora, producao: ctx.PRODUCAO }, t);
	}
	ctx.SITUACAO = nova;
	return { de: anterior, para: nova };
}

/** Tempo gasto da operação = soma dos apontamentos fechados (Tdm_operacao.AtualizarTempoApontamentoOperacao). */
async function atualizarTempoGasto(codBarras, t) {
	await exec(`UPDATE ${PROD()}.apontamento SET TEMPO_GASTO = COALESCE((SELECT SEC_TO_TIME(LEAST(SUM(GREATEST(TIMESTAMPDIFF(SECOND,
			TIMESTAMP(d.DATA_INICIO, d.HORA_INICIO), TIMESTAMP(COALESCE(d.DATA_FIM, d.DATA_INICIO), d.HORA_FIM)), 0)), 3020399))
		FROM ${PROD()}.apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = :cb AND d.HORA_FIM IS NOT NULL), '00:00:00')
		WHERE COD_BARRAS = :cb`, { cb: codBarras }, t);
}

/* ------------------------------------------------------------------ entradas */

async function somaEntradas(codBarras, t) {
	const [r] = await q(`SELECT COALESCE(SUM(QUANTIDADE), 0) total, COUNT(*) qtd FROM ${PROD()}.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb`, { cb: codBarras }, t);
	return { total: numero(r && r.total), qtd: numero(r && r.qtd) };
}

async function somaProduzido(codBarras, t) {
	const [r] = await q(`SELECT COALESCE(SUM(PRODUZIDO), 0) total FROM ${PROD()}.apontamento_detalhe WHERE LIG_ID_OPERACAO = :cb`, { cb: codBarras }, t);
	return numero(r && r.total);
}

async function gravarEntrada(ctx, { quantidade, fornecedorId = 0, usuarioId = 0 }, t) {
	const comUsuario = await temColuna('apontamento_entrada', 'USUARIO_ID');
	const id = await inserir(`INSERT INTO ${PROD()}.apontamento_entrada (LIG_ID_OPERACAO, QUANTIDADE, DATA_ENTRADA, HORA_ENTRADA, COD_FORNECEDOR${comUsuario ? ', USUARIO_ID' : ''})
		VALUES (:cb, :quantidade, CURDATE(), CURTIME(), :fornecedor${comUsuario ? ', :usuario' : ''})`,
	{ cb: ctx.COD_BARRAS, quantidade, fornecedor: numero(fornecedorId), usuario: numero(usuarioId) || null }, t);
	const codBarrasEntrada = codigoFilho(ctx.COD_BARRAS, '1', id);
	await exec(`UPDATE ${PROD()}.apontamento_entrada SET COD_BARRAS_ENTRADA = :cbe WHERE ID_ENTRADA = :id`, { cbe: codBarrasEntrada, id }, t);
	return { id, codBarrasEntrada };
}

/**
 * Entrada de quantidade na operação (Tdm_operacao.AdicionarEntrada). Célula externa exige o fornecedor; com
 * APONTA_MAIS_QUE_OP = 'N', a entrada (e a soma das entradas) não passa da quantidade da OP. 400 nas validações,
 * como antes (contrato do aplicativo). Respeita a ordem das operações (ORDENACAO_APONTAMENTO_OPER: 422 com
 * operacoes_pendentes, como iniciar/finalizar) e não tira a operação PAUSADA da pausa (a retomada é outra ação).
 */
async function criarEntrada(ctx, { quantidade, fornecedorId = 0, usuarioId = 0 }, p, t) {
	exigirOpAberta(ctx);
	if (!(quantidade > 0)) throw new ErroApontamento(400, 'Quantidade inválida.');
	if (ctx.CELULA_TIPO === 'E' && !fornecedorId) throw new ErroApontamento(400, 'O fornecedor deve ser informado. Verifique!');
	await conferirOrdem(ctx, p, t);
	if (!p.apontaMaisQueOp) {
		const qtdOp = numero(ctx.PRODUCAO_QTDE);
		if (quantidade > qtdOp) throw new ErroApontamento(400, 'Atenção, esta quantidade é maior que a produção. Verifique!');
		const { total } = await somaEntradas(ctx.COD_BARRAS, t);
		if (total + quantidade > qtdOp) throw new ErroApontamento(400, 'Atenção, a quantidade adicionada é maior que a produção. Verifique!');
	}
	const entrada = await gravarEntrada(ctx, { quantidade, fornecedorId, usuarioId }, t);
	let situacao = null;
	if (![SIT.ANDAMENTO, SIT.PAUSADA].includes(ctx.SITUACAO)) situacao = await definirSituacao(ctx, SIT.ANDAMENTO, t);
	return { ...entrada, situacao };
}

/**
 * Entrada automática (Tdm_operacao.AdicionarEntradaAuto): ENTRADA_AUTOMATICA_PRODUCAO ligado e nenhuma entrada na
 * operação → entrada com a quantidade da OP. Diferente do desktop, não exige a ausência de apontamento (a etapa
 * iniciada pela cascata já nasce com um apontamento zerado e ainda precisa da entrada).
 */
async function entradaAutomatica(ctx, p, t, { forcar = false, usuarioId = 0 } = {}) {
	if (!p.entradaAutomatica && !forcar) return null;
	const { qtd } = await somaEntradas(ctx.COD_BARRAS, t);
	if (qtd > 0) return null;
	const quantidade = numero(ctx.PRODUCAO_QTDE);
	if (!quantidade) return null;
	return gravarEntrada(ctx, { quantidade, usuarioId }, t);
}

/** Exclusão de uma entrada; 409 se algum apontamento usa a entrada (o apontamento fica ligado a ela). */
async function excluirEntrada(id, t) {
	const [e] = await q(`SELECT ID_ENTRADA id, TRIM(LIG_ID_OPERACAO) cod_barras, QUANTIDADE quantidade, COD_FORNECEDOR fornecedor, TRIM(COD_BARRAS_ENTRADA) cod_barras_entrada,
		DATE_FORMAT(DATA_ENTRADA, '%Y-%m-%d') data, HORA_ENTRADA hora FROM ${PROD()}.apontamento_entrada WHERE ID_ENTRADA = :id FOR UPDATE`, { id }, t);
	if (!e) throw new ErroApontamento(404, 'Entrada não encontrada.');
	if (e.cod_barras_entrada) {
		const [u] = await q(`SELECT COUNT(*) qtd FROM ${PROD()}.apontamento_detalhe WHERE COD_BARRAS_ENTRADA = :cbe`, { cbe: e.cod_barras_entrada }, t);
		if (numero(u && u.qtd) > 0) {
			throw new ErroApontamento(409, `A entrada ${e.cod_barras_entrada} é usada por ${numero(u.qtd)} apontamento(s) desta operação: exclua os apontamentos dela antes de excluir a entrada.`,
				{ vinculos: [{ tipo: 'apontamento_detalhe', quantidade: numero(u.qtd) }] });
		}
	}
	await exec(`DELETE FROM ${PROD()}.apontamento_entrada WHERE ID_ENTRADA = :id`, { id }, t);
	return e;
}

/* ------------------------------------------------------------------ apontamentos de tempo */

async function apontamentoAberto(codBarras, t) {
	const [a] = await q(`SELECT ID_APONTAMENTO id FROM ${PROD()}.apontamento_detalhe WHERE LIG_ID_OPERACAO = :cb AND HORA_FIM IS NULL ORDER BY ID_APONTAMENTO DESC LIMIT 1`, { cb: codBarras }, t);
	return a ? numero(a.id) : 0;
}

async function inserirDetalhe(ctx, { codBarrasEntrada = null, usuarioId = 0, momento = agora() }, t) {
	const comUsuario = await temColuna('apontamento_detalhe', 'USUARIO_ID');
	return inserir(`INSERT INTO ${PROD()}.apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_CADASTRO, PRODUZIDO, PERDIDO${codBarrasEntrada ? ', COD_BARRAS_ENTRADA' : ''}${comUsuario ? ', USUARIO_ID' : ''})
		VALUES (:cb, :dia, :hora, :dia, 0, 0${codBarrasEntrada ? ', :cbe' : ''}${comUsuario ? ', :usuario' : ''})`,
	{ cb: ctx.COD_BARRAS, dia: momento.dia, hora: momento.hora, cbe: codBarrasEntrada, usuario: numero(usuarioId) || null }, t);
}

/** Entrada do apontamento: a informada, a única da operação ou 422 explicando o que fazer. */
async function entradaDoApontamento(ctx, informada, t) {
	if (informada) {
		const [e] = await q(`SELECT 1 ok FROM ${PROD()}.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb AND COD_BARRAS_ENTRADA = :cbe LIMIT 1`, { cb: ctx.COD_BARRAS, cbe: informada }, t);
		if (!e) throw new ErroApontamento(422, `A entrada ${informada} não é desta operação.`);
		return informada;
	}
	const entradas = await q(`SELECT TRIM(COD_BARRAS_ENTRADA) cbe FROM ${PROD()}.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb`, { cb: ctx.COD_BARRAS }, t);
	if (entradas.length === 1 && entradas[0].cbe) return entradas[0].cbe;
	throw new ErroApontamento(422, entradas.length > 1
		? 'Esta operação tem mais de uma entrada: escolha a entrada do apontamento (bipe o código de barras da entrada).'
		: 'Registre a entrada da quantidade nesta operação (aba Entradas) antes de iniciar o apontamento.');
}

/** Inicia um apontamento de tempo (Tdm_operacao.AdicionarApontamentoAutomatico) e põe a operação em andamento. */
async function iniciar(ctx, { codBarrasEntrada = null, usuarioId = 0 }, p, t) {
	exigirOpAberta(ctx);
	await conferirOrdem(ctx, p, t);
	if (await apontamentoAberto(ctx.COD_BARRAS, t)) throw new ErroApontamento(400, 'Já existe um apontamento em andamento para esta operação.');
	const entrada = await entradaDoApontamento(ctx, codBarrasEntrada, t);
	const momento = agora();
	const id = await inserirDetalhe(ctx, { codBarrasEntrada: entrada, usuarioId, momento }, t);
	const situacao = ctx.SITUACAO === SIT.ANDAMENTO ? null : await definirSituacao(ctx, SIT.ANDAMENTO, t, momento);
	return { id, situacao };
}

/** Apontamento de tempo pelo ID, com o código da operação; null se não existe. */
async function lerDetalhe(id, t, travar = false) {
	const [d] = await q(`SELECT ID_APONTAMENTO id, TRIM(LIG_ID_OPERACAO) cod_barras, DATE_FORMAT(DATA_INICIO, '%Y-%m-%d') data_inicio, HORA_INICIO hora_inicio,
		DATE_FORMAT(DATA_FIM, '%Y-%m-%d') data_fim, HORA_FIM hora_fim, PRODUZIDO produzido, PERDIDO perdido, COD_FORNECEDOR fornecedor,
		TRIM(COD_BARRAS_APONTAMENTO) cod_barras_apontamento, TRIM(COD_BARRAS_ENTRADA) cod_barras_entrada,
		ENCERRAMENTO_PARCIAL encerramento_parcial
		FROM ${PROD()}.apontamento_detalhe WHERE ID_APONTAMENTO = :id${travar ? ' FOR UPDATE' : ''}`, { id }, t);
	if (!d) return null;
	d.produzido = numero(d.produzido);
	d.perdido = numero(d.perdido);
	return d;
}

/**
 * Finaliza um apontamento de tempo com o produzido/perdido (Tdm_operacao.AdicionarApontamento): confere o fornecedor
 * da célula externa e APONTA_MAIS_QUE_OP, grava o fim e o código de barras do apontamento, o tempo gasto, a conta a
 * pagar do fornecedor (célula externa, GERAR_CONTA_PAGAR_APONTAMENTO) e, com finalizarOperacao, finaliza a operação
 * (cascata PROXIMA_OPERACAO_AUTOMATICA / ENCERRA_OPERACAO_ANTERIOR).
 */
async function finalizarApontamento(ctx, detalhe, { produzido = 0, perdido = 0, fornecedorId = 0, codBarrasEntrada = null, finalizarOperacao = false, usuarioId = 0 }, p, t) {
	exigirOpAberta(ctx);
	if (!(produzido > 0) && !(perdido > 0)) throw new ErroApontamento(400, 'Atenção, você não informou nenhuma quantidade. Verifique!');
	if (produzido < 0 || perdido < 0) throw new ErroApontamento(400, 'Quantidade inválida.');
	if (detalhe.data_fim && detalhe.hora_fim) throw new ErroApontamento(400, 'Este apontamento já foi finalizado.');
	if (ctx.CELULA_TIPO === 'E' && !fornecedorId) throw new ErroApontamento(400, 'O fornecedor deve ser informado. Verifique!');
	await conferirOrdem(ctx, p, t);
	if (!p.apontaMaisQueOp && produzido > 0) {
		if (produzido > numero(ctx.PRODUCAO_QTDE)) throw new ErroApontamento(400, 'Atenção, esta quantidade é maior que a produção. Verifique!');
		const ja = await somaProduzido(ctx.COD_BARRAS, t);
		const { total } = await somaEntradas(ctx.COD_BARRAS, t);
		if (ja + produzido > total) throw new ErroApontamento(400, 'Atenção, a quantidade apontada é maior que a produção. Verifique!');
	}
	const codBarrasApontamento = codigoFilho(ctx.COD_BARRAS, '2', detalhe.id);
	await exec(`UPDATE ${PROD()}.apontamento_detalhe SET DATA_FIM = CURDATE(), HORA_FIM = CURTIME(), PRODUZIDO = :produzido, PERDIDO = :perdido,
			COD_FORNECEDOR = :fornecedor, COD_BARRAS_APONTAMENTO = :cba, COD_BARRAS_ENTRADA = COALESCE(:cbe, COD_BARRAS_ENTRADA)
		WHERE ID_APONTAMENTO = :id`,
	{ produzido, perdido, fornecedor: numero(fornecedorId), cba: codBarrasApontamento, cbe: codBarrasEntrada || null, id: detalhe.id }, t);
	await atualizarTempoGasto(ctx.COD_BARRAS, t);

	let contaPagar = { gerada: false };
	if (ctx.CELULA_TIPO === 'E' && fornecedorId && produzido > 0) {
		contaPagar = await gerarContaPagar(ctx, { idApontamento: detalhe.id, fornecedorId, produzido }, p, t);
	}
	let situacao = null;
	let cascata = null;
	if (finalizarOperacao) {
		situacao = await definirSituacao(ctx, SIT.FINALIZADO, t);
		cascata = await cascataAutomatica(ctx, situacao.de, p, t, { usuarioId });
	}
	return { codBarrasApontamento, contaPagar, situacao, cascata };
}

/**
 * Exclusão de um apontamento de tempo. Se gerou conta a pagar: paga → 409; em aberto → 409 com requerConfirmacao até
 * a tela confirmar (confirmarExclusaoContaPagar), e então a conta é excluída junto (serviço de títulos).
 */
async function excluirApontamento(id, { confirmarContaPagar = false } = {}, t) {
	const detalhe = await lerDetalhe(id, t, true);
	if (!detalhe) throw new ErroApontamento(404, 'Apontamento não encontrado.');
	if (detalhe.encerramento_parcial === 'S') throw new ErroApontamento(409, 'Este apontamento já entrou no estoque por um encerramento parcial. Estorne o encerramento parcial da ordem (PPCP > Ordens de produção > Mais ações > Estornar encerramento parcial) antes de excluir.');
	// baixas-somente-leitura: só confere se o título do apontamento está pago
	const contas = await q(`SELECT CODIGO codigo, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') data_pgto, VALOR_PAGO valor_pago FROM ${FIN()}.ct_pagar WHERE ID_APONTAMENTO = :id`, { id }, t);
	if (contas.length) {
		if (contas.some((c) => (c.data_pgto && c.data_pgto > '1900-01-01') || numero(c.valor_pago) > 0)) {
			throw new ErroApontamento(409, 'Já existe uma conta paga para o fornecedor sobre este apontamento. Faça o estorno para excluí-lo!');
		}
		if (!confirmarContaPagar) {
			throw new ErroApontamento(409, 'Este apontamento já gerou uma conta a pagar para o fornecedor. Confirme a exclusão para remover o apontamento e a conta.', { requerConfirmacao: true });
		}
		const titulo = require('../financeiro/baixa/titulo');
		for (const c of contas) await titulo.excluirPagarGerado(t, c.codigo);
	}
	await exec(`DELETE FROM ${PROD()}.apontamento_detalhe WHERE ID_APONTAMENTO = :id`, { id }, t);
	await atualizarTempoGasto(detalhe.cod_barras, t);
	return { ...detalhe, contas_excluidas: contas.map((c) => c.codigo) };
}

/* ------------------------------------------------------------------ pausas */

async function paradaAberta(codBarras, t) {
	const [x] = await q(`SELECT ID_PARADA id FROM ${PROD()}.apontamento_parada WHERE LIG_ID_OPERACAO = :cb AND HORA_FIM IS NULL ORDER BY ID_PARADA DESC LIMIT 1`, { cb: codBarras }, t);
	return x ? numero(x.id) : 0;
}

/** Pausa a operação (Tdm_operacao.AdicionarParada sem hora de fim): parada aberta + situação PAUSADA. */
async function pausar(ctx, { motivoId = 0, usuarioId = 0 }, t) {
	exigirOpAberta(ctx);
	if (ctx.SITUACAO === SIT.FINALIZADO) throw new ErroApontamento(409, `A operação ${ctx.COD_BARRAS} já está finalizada: não pode ser pausada.`);
	if (await paradaAberta(ctx.COD_BARRAS, t)) throw new ErroApontamento(400, 'Esta operação já tem uma pausa em andamento: finalize a pausa antes de iniciar outra.');
	const comUsuario = await temColuna('apontamento_parada', 'USUARIO_ID');
	const id = await inserir(`INSERT INTO ${PROD()}.apontamento_parada (LIG_ID_OPERACAO, LIG_ID_STATUS, DATA_INICIO, HORA_INICIO, DATA_CADASTRO${comUsuario ? ', USUARIO_ID' : ''})
		VALUES (:cb, :motivo, CURDATE(), CURTIME(), CURDATE()${comUsuario ? ', :usuario' : ''})`,
	{ cb: ctx.COD_BARRAS, motivo: numero(motivoId), usuario: numero(usuarioId) || null }, t);
	const situacao = await definirSituacao(ctx, SIT.PAUSADA, t);
	return { id, situacao };
}

/** Finaliza uma pausa (retomar): hora de fim e, sem outra pausa aberta, a operação volta para em andamento. */
async function retomar(idParada, { req = null } = {}, t) {
	const [x] = await q(`SELECT ID_PARADA id, TRIM(LIG_ID_OPERACAO) cod_barras, HORA_FIM hora_fim, LIG_ID_STATUS motivo FROM ${PROD()}.apontamento_parada WHERE ID_PARADA = :id FOR UPDATE`, { id: idParada }, t);
	if (!x) throw new ErroApontamento(404, 'Parada não encontrada.');
	if (x.hora_fim) throw new ErroApontamento(400, 'Esta parada já foi finalizada.');
	await exec(`UPDATE ${PROD()}.apontamento_parada SET HORA_FIM = CURTIME() WHERE ID_PARADA = :id`, { id: idParada }, t);
	const ctx = await contexto({ codBarras: x.cod_barras }, { req, t, travar: true });
	let situacao = null;
	if (ctx && ctx.SITUACAO === SIT.PAUSADA && !(await paradaAberta(x.cod_barras, t))) situacao = await definirSituacao(ctx, SIT.ANDAMENTO, t);
	return { parada: x, ctx, situacao };
}

/**
 * Exclui uma pausa (Tdm_operacao.sqlParada.Delete, permissão 400.09). Excluir a pausa em andamento (sem hora de fim; o
 * desktop grava 00:00:00) sem outra aberta devolve a operação para em andamento, como retomar: o desktop deixava a
 * operação pausada sem nenhuma pausa. Operação finalizada ou OP encerrada: 409.
 */
async function excluirParada(idParada, { req = null } = {}, t) {
	const [x] = await q(`SELECT p.ID_PARADA id, TRIM(p.LIG_ID_OPERACAO) cod_barras, DATE_FORMAT(p.DATA_INICIO, '%d/%m/%Y') data_inicio, p.HORA_INICIO hora_inicio, p.HORA_FIM hora_fim, p.LIG_ID_STATUS motivo_id
		FROM ${PROD()}.apontamento_parada p WHERE p.ID_PARADA = :id FOR UPDATE`, { id: idParada }, t);
	if (!x) throw new ErroApontamento(404, 'Parada não encontrada.');
	const ctx = await contexto({ codBarras: x.cod_barras }, { req, t, travar: true });
	if (!ctx) throw new ErroApontamento(404, `Operação ${x.cod_barras} não encontrada.`);
	if (String(ctx.OP_SITUACAO || '').toUpperCase() === 'E') throw new ErroApontamento(409, `A ordem de produção ${ctx.PRODUCAO} já está encerrada: as pausas dela não podem mais ser excluídas.`);
	if (ctx.SITUACAO === SIT.FINALIZADO) throw new ErroApontamento(409, `A operação ${ctx.COD_BARRAS} já está finalizada: as pausas dela não podem mais ser excluídas.`);
	const [m] = await q(`SELECT TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_status WHERE CODIGO = :motivo LIMIT 1`, { motivo: numero(x.motivo_id) }, t);
	await exec(`DELETE FROM ${PROD()}.apontamento_parada WHERE ID_PARADA = :id`, { id: idParada }, t);
	const aberta = !x.hora_fim || x.hora_fim === '00:00:00';
	let situacao = null;
	if (aberta && ctx.SITUACAO === SIT.PAUSADA && !(await paradaAberta(x.cod_barras, t))) situacao = await definirSituacao(ctx, SIT.ANDAMENTO, t);
	return { parada: { ...x, motivo: (m && m.descricao) || '', aberta }, ctx, situacao };
}

/* ------------------------------------------------------------------ cascata e encerramento */

/**
 * proximaOperacaoAutomatica + encerraOperacaoAutomatica (FuncoesPCP.pas): a operação acabou de virar FINALIZADO (e
 * não estava) e PROXIMA_OPERACAO_AUTOMATICA = 'S' → a próxima (PRIORIDADE + 1) vai para EM ANDAMENTO com início agora
 * e um apontamento zerado; com ENCERRA_OPERACAO_ANTERIOR = 'S', as anteriores ainda abertas são finalizadas. As
 * etapas (operacao_producao) acompanham.
 */
async function cascataAutomatica(ctx, situacaoAnterior, p, t, { usuarioId = 0 } = {}) {
	if (!p.proximaAutomatica || situacaoAnterior === SIT.FINALIZADO) return null;
	const prioridade = numero(ctx.PRIORIDADE);
	const momento = agora();
	const resultado = { iniciada: null, finalizadas: [] };
	const proximas = await q(`SELECT a.ID_REGISTRO id FROM ${PROD()}.apontamento a WHERE a.PRODUCAO = :producao AND a.PRIORIDADE = :prioridade
		AND UPPER(TRIM(a.SITUACAO)) <> 'FINALIZADO' ORDER BY a.ID_REGISTRO LIMIT 1 FOR UPDATE`, { producao: ctx.PRODUCAO, prioridade: prioridade + 1 }, t);
	if (proximas.length) {
		const [prox] = await q(`${SELECT_CONTEXTO()} WHERE a.ID_REGISTRO = :id`, { id: proximas[0].id }, t);
		prox.SITUACAO = prox.SITUACAO || SIT.NAO_INICIADA;
		const antes = prox.SITUACAO;
		await exec(`UPDATE ${PROD()}.apontamento SET SITUACAO = 'EM ANDAMENTO', DATA_INICIO = :dia, HORA_INICIO = :hora, DATA_TERMINO = '0000-00-00', HORA_TERMINO = '00:00:00' WHERE ID_REGISTRO = :id`,
			{ dia: momento.dia, hora: momento.hora, id: prox.ID_REGISTRO }, t);
		if (prox.OPERACAO_PRODUCAO_ID) await exec(`UPDATE ${PROD()}.operacao_producao SET SITUACAO = 'EM ANDAMENTO' WHERE ID = :id`, { id: prox.OPERACAO_PRODUCAO_ID }, t);
		await inserirDetalhe(prox, { usuarioId, momento }, t);
		resultado.iniciada = { id: prox.ID_REGISTRO, cod_barras: prox.COD_BARRAS, de: antes };
	}
	if (p.encerraAnterior) {
		const anteriores = await q(`SELECT a.ID_REGISTRO id, TRIM(a.COD_BARRAS) cod_barras, a.OPERACAO_PRODUCAO_ID op, UPPER(TRIM(a.SITUACAO)) situacao FROM ${PROD()}.apontamento a
			WHERE a.PRODUCAO = :producao AND a.PRIORIDADE <= :prioridade AND UPPER(TRIM(a.SITUACAO)) <> 'FINALIZADO' FOR UPDATE`, { producao: ctx.PRODUCAO, prioridade: prioridade - 1 }, t);
		for (const a of anteriores) {
			await exec(`UPDATE ${PROD()}.apontamento SET SITUACAO = 'FINALIZADO', DATA_TERMINO = :dia, HORA_TERMINO = :hora WHERE ID_REGISTRO = :id`, { dia: momento.dia, hora: momento.hora, id: a.id }, t);
			if (a.op) await exec(`UPDATE ${PROD()}.operacao_producao SET SITUACAO = 'FINALIZADA' WHERE ID = :id`, { id: a.op }, t);
			resultado.finalizadas.push({ id: a.id, cod_barras: a.cod_barras, de: a.situacao });
		}
	}
	return resultado;
}

/** Todas as operações da OP finalizadas? (Tdm_operacao.VerificarTotalOperacaoFinalizada) */
async function todasFinalizadas(producao, t) {
	const [r] = await q(`SELECT COUNT(*) total, SUM(UPPER(TRIM(a.SITUACAO)) = 'FINALIZADO') finalizadas FROM ${PROD()}.apontamento a
		WHERE a.PRODUCAO = :producao AND a.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PROD()}.apontamento x WHERE x.PRODUCAO = a.PRODUCAO AND x.COD_BARRAS = a.COD_BARRAS)`, { producao }, t);
	return numero(r && r.total) > 0 && numero(r.total) === numero(r.finalizadas);
}

/**
 * Depois do commit: com FATURAR_ENCERRAR_FINALIZAR_OP = 'S' e todas as operações finalizadas, encerra a OP pela rotina
 * oficial (ordens_producao.encerrarProducaoCore: ajuste de empenho, estoque, custo, lotes, transação e auditoria).
 * Devolve o resultado dela (sucesso, mensagem, lotes_necessarios, producao...) ou null; nunca lança.
 */
async function encerrarOpSeUltima(producao, p, req) {
	if (!p.encerrarOp) return null;
	try {
		if (!(await todasFinalizadas(producao))) return null;
		const resultado = await require('../../controllers/ppcp/ordens_producao').encerrarProducaoCore(producao, { req });
		if (resultado && !resultado.sucesso) console.warn(`[APONTAMENTO] Última etapa da produção ${producao} finalizada, mas a OP não foi encerrada: ${resultado.mensagem}`);
		return resultado ? { producao, ...resultado } : null;
	} catch (erro) {
		console.error(`[APONTAMENTO] Erro ao encerrar a produção ${producao} após finalizar a última etapa:`, erro);
		return { producao, sucesso: false, status: 500, mensagem: 'A última operação foi finalizada, mas não foi possível encerrar a ordem de produção agora. Encerre em PPCP > Ordens de produção.' };
	}
}

/* ------------------------------------------------------------------ conta a pagar */

/** Valor da unidade produzida: o combinado com o fornecedor para a operação (operacoes_fornecedor), senão o do produto. */
async function valorUnidadeProduzida(ctx, fornecedorId, t) {
	if (fornecedorId && ctx.OPERACAO) {
		const [r] = await q(`SELECT f.VALOR_UNIDADE_PRODUZIDA valor FROM ${PRI()}.operacoes_fornecedor f
			JOIN ${PROD()}.itemoperacao i ON i.CODIGO = f.LIG_ID_ITEM_OPERACAO
			WHERE f.LIG_ID_FORNECEDOR = :fornecedor AND i.OPERACAO = :operacao AND f.VALOR_UNIDADE_PRODUZIDA > 0 LIMIT 1`, { fornecedor: fornecedorId, operacao: ctx.OPERACAO }, t);
		if (r && numero(r.valor)) return numero(r.valor);
	}
	const [prod] = await q(`SELECT VALOR_UNIDADE_PRODUZIDA valor FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto: ctx.PRODUTO }, t);
	return numero(prod && prod.valor);
}

/**
 * Tdm_operacao.GerarContaPagar: célula externa (TIPO = 'E') com GERAR_CONTA_PAGAR_APONTAMENTO 'A' grava o título a
 * pagar do fornecedor pelo serviço de títulos (services/financeiro/baixa/titulo.inserirPagar), em aberto, na empresa
 * da OP, com o tipo de pagamento padrão dela (empresas.REC_PADRAO); 'I' devolve os dados para o lançamento manual.
 */
async function gerarContaPagar(ctx, { idApontamento, fornecedorId, produzido }, p, t) {
	if (p.gerarContaPagar === 'N') return { gerada: false };
	const valorUnidade = await valorUnidadeProduzida(ctx, fornecedorId, t);
	const valor = Math.round(valorUnidade * produzido * 100) / 100;
	if (!valor) return { gerada: false, motivo: 'Valor da unidade produzida é 0 (zero). Nenhuma conta a pagar foi gerada.' };
	const [forn] = await q(`SELECT CENTRO_CUSTO, DEPART FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: fornecedorId }, t);
	const historico = `Gerado através de apontamento. Código de produção: ${ctx.PRODUCAO}; Código da operação: ${ctx.COD_BARRAS}; Quantidade produzida: ${produzido}`;
	if (p.gerarContaPagar === 'I') {
		return {
			gerada: false,
			pendenteLancamentoManual: true,
			sugestao: {
				filial: ctx.FILIAL, documento: ctx.COD_BARRAS, fornecedor_id: helper.verificarCodificarPk(fornecedorId), valor, historico,
				centro_custo: forn ? forn.CENTRO_CUSTO : 0, depart: forn ? forn.DEPART : 0, id_apontamento: idApontamento,
			},
		};
	}
	const [emp] = await q(`SELECT REC_PADRAO FROM ${PRI()}.empresas WHERE FILIAL = :f LIMIT 1`, { f: numero(ctx.FILIAL) }, t);
	const titulo = require('../financeiro/baixa/titulo');
	const codigo = await titulo.inserirPagar(t, {
		filial: numero(ctx.FILIAL), documento: ctx.COD_BARRAS, fornecedor: fornecedorId, valor, data: agora().dia, historico,
		plano: forn ? numero(forn.CENTRO_CUSTO) : 0, centro: forn ? numero(forn.DEPART) : 0, tipoPagamento: numero(emp && emp.REC_PADRAO),
		idApontamento,
	});
	return { gerada: true, valor, codigo };
}

/* ------------------------------------------------------------------ perdas */

/**
 * Perda de componente apontada na operação: grava apon_perda e baixa o componente do estoque pela rotina única
 * (services/estoque/movimento.js), tipo PU com a chave da OP e o item do empenho, no setor do componente no ajuste
 * de empenho (o mesmo de onde o encerramento baixa), e soma a quantidade ao PERDIDO do empenho. O encerramento da OP
 * desconta o que já foi baixado como perda (COMPLEMENTO 'Perda no apontamento...') para não baixar duas vezes.
 * Sem componente na OP ou sem setor no empenho: 422. Componente com lote/série: a rotina de estoque recusa (422).
 * apon_perda com o significado do desktop (AjustesEmpenho.pas): PRODUTO_ORIGINAL = componente que se perdeu e
 * PRODUTO_PERDA = produto destino da perda; no apontamento não há destino, então é o próprio componente.
 */
async function registrarPerda(ctx, { produto, quantidade, motivoId, usuarioId = 0, req = null, momento = agora() }, t) {
	const produtoPerda = numero(produto);
	const qtd = arred(quantidade);
	if (!produtoPerda || !(qtd > 0)) throw new ErroApontamento(422, 'Perda inválida: informe o componente e a quantidade.');
	const [motivo] = await q(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO FROM ${PROD()}.motivo_perda WHERE CODIGO = :m`, { m: numero(motivoId) }, t);
	if (!motivo) throw new ErroApontamento(422, `Motivo de perda ${motivoId} não encontrado.`);
	const [emp] = await q(`SELECT ae.ITEM item, ae.SETOR setor, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, TRIM(p.DESCRICAO) descricao,
			u.SIGLA sigla, u.ITEM item_unid, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${PROD()}.ajuste_empenho ae
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = ae.PRODUTO
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = ae.PRODUTO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1
		WHERE ae.PRODUCAO = :producao AND ae.PRODUTO = :produto ORDER BY ae.ITEM LIMIT 1 FOR UPDATE`, { producao: ctx.PRODUCAO, produto: produtoPerda }, t);
	if (!emp) throw new ErroApontamento(422, `O produto ${produtoPerda} não é componente da ordem de produção ${ctx.PRODUCAO}: a perda não pode ser apontada.`);
	if (!numero(emp.setor)) throw new ErroApontamento(422, `O componente ${produtoPerda} - ${emp.descricao || ''} está sem setor no ajuste de empenho da ordem ${ctx.PRODUCAO}: informe o setor para apontar a perda.`);

	const estoque = require('../estoque/movimento');
	const mov = await estoque.movimentar({
		chave: ctx.PRODUCAO, item: numero(emp.item), tipo: 'PU', entSai: 'S', produto: produtoPerda, setor: numero(emp.setor), quantidade: qtd,
		unidade: emp.sigla || 'UND', itemUnid: numero(emp.item_unid), fatorVal: numero(emp.fator_val) || 1, fatorQtde: numero(emp.fator_qtde) || 1,
		valor: numero(emp.custo_medio), custoMedio: numero(emp.custo_medio), ultCusto: numero(emp.ult_custo), dia: momento.dia, hora: momento.hora,
		complemento: `Perda no apontamento - Ordem Produção: ${ctx.PRODUCAO} (${String(motivo.DESCRICAO || '').slice(0, 40)})`,
		documento: { tipo: 'PPCP_PERDA', chave: ctx.PRODUCAO, item: numero(emp.item) },
	}, { transaction: t, req, origem: req ? undefined : 'API', filial: numero(ctx.FILIAL) });
	await exec(`UPDATE ${PROD()}.ajuste_empenho SET PERDIDO = COALESCE(PERDIDO, 0) + :qtd WHERE PRODUCAO = :producao AND PRODUTO = :produto AND ITEM = :item`,
		{ qtd, producao: ctx.PRODUCAO, produto: produtoPerda, item: numero(emp.item) }, t);

	const [prox] = await q(`SELECT COALESCE(MAX(ITEM), 0) + 1 item FROM ${PROD()}.apon_perda WHERE PRODUCAO = :producao FOR UPDATE`, { producao: ctx.PRODUCAO }, t);
	const extras = {};
	if (await temColuna('apon_perda', 'OPERACAO_PRODUCAO_ID')) extras.OPERACAO_PRODUCAO_ID = numero(ctx.OPERACAO_PRODUCAO_ID) || null;
	if (await temColuna('apon_perda', 'MVTO_ID')) extras.MVTO_ID = mov && mov.codigo ? numero(mov.codigo) : null;
	if (await temColuna('apon_perda', 'SETOR')) extras.SETOR = numero(emp.setor);
	if (await temColuna('apon_perda', 'USUARIO_ID')) extras.USUARIO_ID = numero(usuarioId) || null;
	if (await temColuna('apon_perda', 'DATA_HORA')) extras.DATA_HORA = momento.dataHora;
	const colunas = ['ITEM', 'PRODUCAO', 'PRODUTO_ORIGINAL', 'PRODUTO_PERDA', 'QTDE', 'LOTE', 'MOTIVO', ...Object.keys(extras)];
	const valores = { ITEM: numero(prox && prox.item) || 1, PRODUCAO: ctx.PRODUCAO, PRODUTO_ORIGINAL: produtoPerda, PRODUTO_PERDA: produtoPerda, QTDE: qtd,
		LOTE: ctx.LOTE || null, MOTIVO: numero(motivo.CODIGO), ...extras };
	await exec(`INSERT INTO ${PROD()}.apon_perda (${colunas.join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, valores, t);
	return { item: valores.ITEM, produto: produtoPerda, descricao: emp.descricao, quantidade: qtd, motivo: motivo.DESCRICAO, setor: numero(emp.setor), mvto: mov ? mov.codigo : null };
}

/* ------------------------------------------------------------------ retalho */

/** Registro do retalho apontado (apon_retalho, criada por scripts_banco/script_ppcp_apontamento.sql); erro não é engolido. */
async function registrarRetalho(ctx, { produtoEngenharia, quantidade, unidade, dimensoes, observacao, usuarioId = 0, momento = agora() }, t) {
	return inserir(`INSERT INTO ${PROD()}.apon_retalho (PRODUCAO, OPERACAO_PRODUCAO_ID, PRODUTO_ORIGINAL, PRODUTO_ENGENHARIA, QTDE, UNIDADE, DIMENSOES, OBSERVACAO, DATA_HORA, USUARIO_ID)
		VALUES (:producao, :op, :original, :engenharia, :qtde, :unidade, :dimensoes, :observacao, :dataHora, :usuario)`, {
		producao: ctx.PRODUCAO, op: numero(ctx.OPERACAO_PRODUCAO_ID) || null, original: numero(ctx.PRODUTO), engenharia: numero(produtoEngenharia), qtde: numero(quantidade),
		unidade: unidade ? String(unidade).slice(0, 10) : null, dimensoes: dimensoes ? String(dimensoes).slice(0, 100) : null, observacao: observacao ? String(observacao).slice(0, 255) : null,
		dataHora: momento.dataHora, usuario: numero(usuarioId) || null,
	}, t);
}

/* ------------------------------------------------------------------ recurso e célula da operação */

/**
 * Troca o recurso (máquina/operador) só desta operação da OP (menu "Alterar Recurso" da consulta de operações do
 * desktop: UPDATE operacao_producao SET COD_RECURSO). Nunca altera o cadastro do recurso.
 */
async function alterarRecurso(ctx, recursoId, t) {
	exigirOpAberta(ctx);
	const comAtivo = await require('./roteiro').temColuna('recursos', 'ATIVO');
	const [r] = await q(`SELECT CODIGO, TRIM(NOME) NOME${comAtivo ? ", COALESCE(ATIVO, 'S') ATIVO" : ''} FROM ${PROD()}.recursos WHERE CODIGO = :c`, { c: numero(recursoId) }, t);
	if (!r) throw new ErroApontamento(422, `Recurso ${recursoId} não encontrado.`, { erros: ['recurso_id'] });
	if (r.ATIVO === 'N') throw new ErroApontamento(422, `O recurso ${r.CODIGO} - ${r.NOME} está inativo.`, { erros: ['recurso_id'] });
	await exec(`UPDATE ${PROD()}.operacao_producao SET COD_RECURSO = :r WHERE ID = :id`, { r: r.CODIGO, id: ctx.OPERACAO_PRODUCAO_ID }, t);
	return { de: { codigo: numero(ctx.COD_RECURSO), nome: ctx.RECURSO_NOME || '' }, para: { codigo: numero(r.CODIGO), nome: r.NOME } };
}

/** Troca a célula de trabalho só desta operação (menu "Alterar Célula": UPDATE operacao_producao SET COD_CELULA_TER). */
async function alterarCelula(ctx, celulaId, t) {
	exigirOpAberta(ctx);
	const comAtivo = await require('./roteiro').temColuna('celulas_trab', 'ATIVO');
	const [c] = await q(`SELECT CODIGO, TRIM(NOME) NOME${comAtivo ? ", COALESCE(ATIVO, 'S') ATIVO" : ''} FROM ${PROD()}.celulas_trab WHERE CODIGO = :c`, { c: numero(celulaId) }, t);
	if (!c) throw new ErroApontamento(422, `Célula de trabalho ${celulaId} não encontrada.`, { erros: ['celula_id'] });
	if (c.ATIVO === 'N') throw new ErroApontamento(422, `A célula de trabalho ${c.CODIGO} - ${c.NOME} está inativa.`, { erros: ['celula_id'] });
	await exec(`UPDATE ${PROD()}.operacao_producao SET COD_CELULA_TER = :c WHERE ID = :id`, { c: c.CODIGO, id: ctx.OPERACAO_PRODUCAO_ID }, t);
	return { de: { codigo: numero(ctx.COD_CELULA_TER), nome: ctx.CELULA_NOME || '' }, para: { codigo: numero(c.CODIGO), nome: c.NOME } };
}

/** Recurso do tipo máquina (recursos.TIPO = 'M') ligado à máquina escolhida no painel; null se não houver. */
async function recursoDaMaquina(maquinaId, t) {
	const comAtivo = await require('./roteiro').temColuna('recursos', 'ATIVO');
	const [r] = await q(`SELECT CODIGO FROM ${PROD()}.recursos WHERE TIPO = 'M' AND COD_TIPO = :m${comAtivo ? " AND COALESCE(ATIVO, 'S') <> 'N'" : ''} ORDER BY CODIGO LIMIT 1`,
		{ m: numero(maquinaId) }, t);
	return r ? numero(r.CODIGO) : null;
}

/* ------------------------------------------------------------------ apontamento em lote (painel) */

/** Fecha as pausas abertas da operação (retomada ou fim pelo painel). */
async function fecharParadas(codBarras, t) {
	return exec(`UPDATE ${PROD()}.apontamento_parada SET HORA_FIM = CURTIME() WHERE LIG_ID_OPERACAO = :cb AND HORA_FIM IS NULL`, { cb: codBarras }, t);
}

/** Entrada para o apontamento do painel: a última da operação; sem nenhuma, a entrada automática com a quantidade da OP. */
async function entradaParaLote(ctx, p, t, usuarioId) {
	const [e] = await q(`SELECT TRIM(COD_BARRAS_ENTRADA) cbe, COD_FORNECEDOR fornecedor FROM ${PROD()}.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb ORDER BY ID_ENTRADA DESC LIMIT 1`, { cb: ctx.COD_BARRAS }, t);
	if (e && e.cbe) return { cbe: e.cbe, fornecedor: numero(e.fornecedor), criada: null };
	const criada = await entradaAutomatica(ctx, p, t, { forcar: true, usuarioId });
	return { cbe: criada ? criada.codBarrasEntrada : null, fornecedor: 0, criada };
}

/**
 * Um evento do apontamento em lote do painel numa operação, gravado no mesmo modelo do apontamento direto:
 *   INICIO  não iniciada → entrada (automática, se não houver) + apontamento aberto + EM ANDAMENTO (ordem conferida);
 *           pausada → pausas fechadas + EM ANDAMENTO (retomada)
 *   PAUSA   em andamento → pausa aberta (motivo opcional: 0 = sem motivo) + PAUSADA
 *   FIM     pausas fechadas, apontamento aberto fechado com o restante (entradas − já produzido) + FINALIZADO + cascata;
 *           célula externa: conta a pagar do fornecedor da entrada (GERAR_CONTA_PAGAR_APONTAMENTO)
 * Devolve { erro } (estado que não permite o evento: nada é gravado no lote) ou o que mudou.
 */
async function eventoLote(ctx, tipo, { usuarioId = 0, motivoParadaId = 0, observacao = '' }, p, t) {
	exigirOpAberta(ctx);
	const nome = nomeSituacao(ctx.SITUACAO).toLowerCase();
	const r = { situacao: null, entrada: null, apontamento: null, parada: null, cascata: null, contaPagar: null, produzido: 0 };
	if (tipo === 'INICIO') {
		if (ctx.SITUACAO === SIT.FINALIZADO || ctx.SITUACAO === SIT.ANDAMENTO) return { erro: `${ctx.COD_BARRAS} (${nome})` };
		if (ctx.SITUACAO !== SIT.PAUSADA) await conferirOrdem(ctx, p, t);
		await fecharParadas(ctx.COD_BARRAS, t);
		if (!(await apontamentoAberto(ctx.COD_BARRAS, t))) {
			const ent = await entradaParaLote(ctx, p, t, usuarioId);
			r.entrada = ent.criada;
			r.apontamento = await inserirDetalhe(ctx, { codBarrasEntrada: ent.cbe, usuarioId }, t);
		}
		r.situacao = await definirSituacao(ctx, SIT.ANDAMENTO, t);
	} else if (tipo === 'PAUSA') {
		if (ctx.SITUACAO !== SIT.ANDAMENTO) return { erro: `${ctx.COD_BARRAS} (${nome})` };
		const x = await pausar(ctx, { motivoId: motivoParadaId, usuarioId }, t);
		r.parada = x.id;
		r.situacao = x.situacao;
	} else if (tipo === 'FIM') {
		if (ctx.SITUACAO === SIT.FINALIZADO) return { erro: `${ctx.COD_BARRAS} (${nome})` };
		await conferirOrdem(ctx, p, t);
		await fecharParadas(ctx.COD_BARRAS, t);
		const ent = await entradaParaLote(ctx, p, t, usuarioId);
		r.entrada = ent.criada;
		let aberto = await apontamentoAberto(ctx.COD_BARRAS, t);
		if (!aberto) aberto = await inserirDetalhe(ctx, { codBarrasEntrada: ent.cbe, usuarioId }, t);
		const { total } = await somaEntradas(ctx.COD_BARRAS, t);
		const produzido = Math.max(0, arred(total - (await somaProduzido(ctx.COD_BARRAS, t))));
		await exec(`UPDATE ${PROD()}.apontamento_detalhe SET DATA_FIM = CURDATE(), HORA_FIM = CURTIME(), PRODUZIDO = :produzido, COD_FORNECEDOR = :fornecedor,
				COD_BARRAS_APONTAMENTO = :cba, COD_BARRAS_ENTRADA = IF(COD_BARRAS_ENTRADA = '', IFNULL(:cbe, ''), COD_BARRAS_ENTRADA) WHERE ID_APONTAMENTO = :id`,
		{ produzido, fornecedor: ent.fornecedor, cba: codigoFilho(ctx.COD_BARRAS, '2', aberto), cbe: ent.cbe, id: aberto }, t);
		await atualizarTempoGasto(ctx.COD_BARRAS, t);
		r.apontamento = aberto;
		r.produzido = produzido;
		if (ctx.CELULA_TIPO === 'E' && produzido > 0) {
			r.contaPagar = ent.fornecedor
				? await gerarContaPagar(ctx, { idApontamento: aberto, fornecedorId: ent.fornecedor, produzido }, p, t)
				: { gerada: false, motivo: `Operação ${ctx.COD_BARRAS} de célula externa sem fornecedor na entrada: a conta a pagar não foi gerada (aponte pelo Apontamento direto informando o fornecedor).` };
		}
		r.situacao = await definirSituacao(ctx, SIT.FINALIZADO, t);
		r.cascata = await cascataAutomatica(ctx, r.situacao.de, p, t, { usuarioId });
	} else {
		throw new ErroApontamento(422, 'Tipo de apontamento inválido: use INICIO, PAUSA ou FIM.');
	}
	const obs = String(observacao || '').trim().slice(0, 500);
	if (obs) {
		await exec(`UPDATE ${PROD()}.apontamento SET OBSERVACAO = TRIM(CONCAT(IFNULL(OBSERVACAO, ''), IF(IFNULL(OBSERVACAO, '') = '', '', '\n'), :obs)) WHERE ID_REGISTRO = :id`,
			{ obs: `${agora().dataHora.slice(0, 16)} ${tipo}: ${obs}`, id: ctx.ID_REGISTRO }, t);
	}
	return r;
}

/* ------------------------------------------------------------------ apontamento direto: manual, fim da operação e observação */

const DIA_VALIDO = /^\d{4}-\d{2}-\d{2}$/;
const HORA_VALIDA = /^\d{2}:\d{2}(:\d{2})?$/;
const comSegundos = (h) => (String(h || '').length === 5 ? `${h}:00` : String(h || ''));

/**
 * Apontamento manual (quadro "Apontamento" do Apontamento direto do desktop, permissão 400.11: btnAddApontamentoClick
 * + Tdm_operacao.AdicionarApontamento): grava um apontamento já fechado com o início e o término informados, o
 * produzido e o perdido. Mesmas regras do apontamento pelo cronômetro (OP aberta, ordem das operações, APONTA_MAIS_QUE_OP,
 * fornecedor e entrada na célula externa, conta a pagar do fornecedor). Operação finalizada não recebe apontamento (no
 * desktop o quadro some). A operação não iniciada passa a em andamento, como o desktop. Validação: 422 com a lista.
 */
async function apontamentoManual(ctx, { dataInicio, horaInicio, dataFim, horaFim, produzido = 0, perdido = 0, fornecedorId = 0, codBarrasEntrada = null, usuarioId = 0 }, p, t) {
	exigirOpAberta(ctx);
	if (ctx.SITUACAO === SIT.FINALIZADO) throw new ErroApontamento(409, `A operação ${ctx.COD_BARRAS} já está finalizada: não recebe novos apontamentos.`);
	const erros = [];
	const hi = comSegundos(horaInicio);
	const hf = comSegundos(horaFim);
	if (!DIA_VALIDO.test(String(dataInicio || '')) || !HORA_VALIDA.test(String(horaInicio || ''))) erros.push('Informe a data e a hora de início.');
	if (!DIA_VALIDO.test(String(dataFim || '')) || !HORA_VALIDA.test(String(horaFim || ''))) erros.push('Informe a data e a hora de término.');
	if (!erros.length && `${dataFim} ${hf}` <= `${dataInicio} ${hi}`) erros.push('O término deve ser depois do início.');
	if (!erros.length && `${dataFim} ${hf}` > agora().dataHora) erros.push('O término não pode ser depois de agora.');
	if (produzido < 0 || perdido < 0) erros.push('Quantidade inválida.');
	else if (!(produzido > 0) && !(perdido > 0)) erros.push('Atenção, você não informou nenhuma quantidade. Verifique!');
	if (ctx.CELULA_TIPO === 'E' && !fornecedorId) erros.push('O fornecedor deve ser informado. Verifique!');
	if (erros.length) throw new ErroApontamento(422, erros.join(' '), { erros });
	await conferirOrdem(ctx, p, t);

	// Entrada do apontamento: a informada; na célula externa é obrigatória (a única da operação vale); na interna, opcional
	let entrada = null;
	if (codBarrasEntrada || ctx.CELULA_TIPO === 'E') entrada = await entradaDoApontamento(ctx, codBarrasEntrada, t);
	else {
		const entradas = await q(`SELECT TRIM(COD_BARRAS_ENTRADA) cbe FROM ${PROD()}.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb`, { cb: ctx.COD_BARRAS }, t);
		if (entradas.length === 1 && entradas[0].cbe) entrada = entradas[0].cbe;
	}
	if (!p.apontaMaisQueOp && produzido > 0) {
		if (produzido > numero(ctx.PRODUCAO_QTDE)) throw new ErroApontamento(400, 'Atenção, esta quantidade é maior que a produção. Verifique!');
		const ja = await somaProduzido(ctx.COD_BARRAS, t);
		const { total } = await somaEntradas(ctx.COD_BARRAS, t);
		if (ja + produzido > total) throw new ErroApontamento(400, 'Atenção, a quantidade apontada é maior que a produção. Verifique!');
	}

	const comUsuario = await temColuna('apontamento_detalhe', 'USUARIO_ID');
	const id = await inserir(`INSERT INTO ${PROD()}.apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_FIM, HORA_FIM, DATA_CADASTRO, PRODUZIDO, PERDIDO, COD_FORNECEDOR${entrada ? ', COD_BARRAS_ENTRADA' : ''}${comUsuario ? ', USUARIO_ID' : ''})
		VALUES (:cb, :di, :hi, :df, :hf, CURDATE(), :produzido, :perdido, :fornecedor${entrada ? ', :cbe' : ''}${comUsuario ? ', :usuario' : ''})`,
	{ cb: ctx.COD_BARRAS, di: dataInicio, hi, df: dataFim, hf, produzido, perdido, fornecedor: numero(fornecedorId), cbe: entrada, usuario: numero(usuarioId) || null }, t);
	const codBarrasApontamento = codigoFilho(ctx.COD_BARRAS, '2', id);
	await exec(`UPDATE ${PROD()}.apontamento_detalhe SET COD_BARRAS_APONTAMENTO = :cba WHERE ID_APONTAMENTO = :id`, { cba: codBarrasApontamento, id }, t);
	await atualizarTempoGasto(ctx.COD_BARRAS, t);

	let contaPagar = { gerada: false };
	if (ctx.CELULA_TIPO === 'E' && fornecedorId && produzido > 0) {
		contaPagar = await gerarContaPagar(ctx, { idApontamento: id, fornecedorId, produzido }, p, t);
	}
	const situacao = ctx.SITUACAO === SIT.NAO_INICIADA ? await definirSituacao(ctx, SIT.ANDAMENTO, t) : null;
	return { id, codBarrasApontamento, contaPagar, situacao };
}

/**
 * Finaliza a operação sem um apontamento aberto (botão "Gravar"/F10 do Apontamento direto do desktop, btnGravarClick):
 * só em andamento ou pausada; com apontamento aberto, 409 (a tela finaliza ou exclui o apontamento antes, como o
 * desktop pergunta). Fecha as pausas abertas, grava o tempo gasto e FINALIZADO, com a cascata dos parâmetros.
 */
async function finalizarOperacao(ctx, p, t, { usuarioId = 0 } = {}) {
	exigirOpAberta(ctx);
	if (ctx.SITUACAO === SIT.FINALIZADO) throw new ErroApontamento(409, `A operação ${ctx.COD_BARRAS} já está finalizada.`);
	if (ctx.SITUACAO === SIT.NAO_INICIADA) throw new ErroApontamento(409, `A operação ${ctx.COD_BARRAS} ainda não foi iniciada: registre a entrada e aponte a produção antes de finalizá-la.`);
	if (await apontamentoAberto(ctx.COD_BARRAS, t)) {
		throw new ErroApontamento(409, 'Há um apontamento em andamento nesta operação: finalize-o informando o produzido, ou exclua-o, antes de finalizar a operação.', { apontamento_aberto: true });
	}
	await conferirOrdem(ctx, p, t);
	const pausasFechadas = await fecharParadas(ctx.COD_BARRAS, t);
	await atualizarTempoGasto(ctx.COD_BARRAS, t);
	const situacao = await definirSituacao(ctx, SIT.FINALIZADO, t);
	const cascata = await cascataAutomatica(ctx, situacao.de, p, t, { usuarioId });
	return { situacao, cascata, pausasFechadas };
}

/** Observação da operação (aba "Observações"/F9 do desktop, apontamento.OBSERVACAO); devolve o texto anterior. */
async function gravarObservacao(ctx, texto, t) {
	const [a] = await q(`SELECT OBSERVACAO obs FROM ${PROD()}.apontamento WHERE ID_REGISTRO = :id FOR UPDATE`, { id: ctx.ID_REGISTRO }, t);
	const antes = a && a.obs ? String(a.obs) : '';
	await exec(`UPDATE ${PROD()}.apontamento SET OBSERVACAO = :obs WHERE ID_REGISTRO = :id`, { obs: texto || null, id: ctx.ID_REGISTRO }, t);
	return antes;
}

/* ------------------------------------------------------------------ auditoria */

const ROTULOS = {
	situacao: 'Situação', recurso: 'Recurso', celula: 'Célula de trabalho', entrada: 'Entrada', apontamento: 'Apontamento',
	parada: 'Pausa', perda: 'Perda', retalho: 'Retalho', produzido: 'Produzido', perdido: 'Perdido', observacao: 'Observação',
};

/** Log da operação (tabela apontamento, um registro por operação da OP). */
function registrarAuditoria(req, ctx, { acao = 'A', antes = {}, depois = {}, descricao = '', tabela = 'apontamento', registroId = null }) {
	if (!req) return Promise.resolve();
	return require('../../utils/auditoria').registrar(req, {
		tabela, entidade: tabela === 'apontamento' ? 'Operação da produção' : ({ apontamento_detalhe: 'Apontamento de produção', apontamento_entrada: 'Entrada na operação', apontamento_parada: 'Pausa da operação' }[tabela] || 'Apontamento'),
		registroId: registroId || ctx.ID_REGISTRO, acao, antes, depois, rotulos: ROTULOS,
		descricao: [`OP ${ctx.PRODUCAO}`, `operação ${ctx.COD_BARRAS}`, descricao].filter(Boolean).join('; '),
	});
}

const nomeSituacao = (s) => NOMES_SITUACAO[s] || s || '';

module.exports = {
	SIT, SITUACAO_OPERACAO, NOMES_SITUACAO, ErroApontamento, agora, codigoFilho, emTransacao,
	parametros, contexto, exigirOpAberta, conferirOrdem, definirSituacao, atualizarTempoGasto,
	somaEntradas, somaProduzido, criarEntrada, entradaAutomatica, excluirEntrada,
	apontamentoAberto, inserirDetalhe, iniciar, lerDetalhe, finalizarApontamento, excluirApontamento,
	paradaAberta, pausar, retomar, excluirParada, cascataAutomatica, todasFinalizadas, encerrarOpSeUltima,
	gerarContaPagar, valorUnidadeProduzida, registrarPerda, registrarRetalho,
	alterarRecurso, alterarCelula, recursoDaMaquina, registrarAuditoria, nomeSituacao, fecharParadas, entradaParaLote, eventoLote,
	apontamentoManual, finalizarOperacao, gravarObservacao,
};
