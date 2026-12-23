const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const estoqueMovimento = require('../estoque/movimento');
const servicoPrecos = require('../precos');

/*
 * Estorno e exclusão da ordem de produção (serviço único): a regra de PPCP > Ordens de produção > Mais ações
 * (controllers/ppcp/ordens_producao_acoes.js) sem a parte HTTP, para que outras rotinas (ex.: um módulo instalado que
 * cria OPs) estornem ou excluam a OP que criaram conferindo as permissões delas, sem depender da visibilidade da tela
 * (400.12, ordens de outros usuários). Quem chama confere permissão e visibilidade; o serviço confere a situação, o uso,
 * o balanço e grava a auditoria (tabela producoes) com o usuário de `req`.
 *
 *   await estornarOrdem(id, { req })                → { mensagem, movimentos, custo_medio_restaurado }
 *   await excluirOrdens(ids, { req, motivo })       → { mensagem }   (tudo ou nada; motivo com 20 caracteres ou mais)
 *   await motivosDeUso(id, op)                      → motivos que impedem excluir (vazio = pode)
 * Erros: ErroOrdem (status 404/409/422, message, extra) — ou ErroEstoque da rotina de estoque.
 */

class ErroOrdem extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const consultar = (db, sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (db, sql, replacements, transaction) => db.query(sql, { replacements, transaction });
const numero = (v) => Number(v) || 0;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

// Tipos de movimento de estoque gravados pelo encerramento (web e desktop): P = entrada do produto acabado;
// PU/PP/PST = saídas dos componentes; PSD/PED = entradas do substituído e da perda
const TIPOS_PRODUCAO = ['P', 'PU', 'PP', 'PSD', 'PST', 'PED'];

const ROTULOS = { situacao: 'Situação', termino: 'Término', etiquetas_impressas: 'Etiquetas impressas' };
const LOG = { tabela: 'producoes', entidade: 'Ordem de produção' };
const NOMES_SITUACAO = { A: 'Aberta', E: 'Encerrada' };

const registroLog = (op) => ({
	situacao: NOMES_SITUACAO[op.SITUACAO] || op.SITUACAO,
	termino: op.TERMINO && String(op.TERMINO) > '1900' ? String(op.TERMINO).slice(0, 16) : '',
});

async function lerProducao(id, transaction = null) {
	const [op] = await consultar(dbProducao, `SELECT CODIGO, PRODUTO, QUANTIDADE, SITUACAO, FILIAL, LOTE_PRODUCAO,
		IF(TERMINO > '1900-01-01', DATE_FORMAT(TERMINO, '%Y-%m-%d %H:%i'), '') TERMINO,
		(SELECT TRIM(pr.DESCRICAO) FROM ${PUB()}.cad_prod pr WHERE pr.CODIGO = producoes.PRODUTO) DESCRICAO
		FROM producoes WHERE CODIGO = :id`, { id }, transaction);
	return op || null;
}

/** Custo médio e último custo exatos (de/para) gravados no log do último encerramento que alterou o custo. */
async function custoNoEncerramento(id) {
	try {
		const [r] = await dbPrincipal.query(`SELECT ALTERACOES FROM ${bancoEmpresa.banco('xlog')}.log_alteracao
			WHERE TABELA = 'producoes' AND REGISTRO_ID = :registro AND ALTERACOES LIKE '%custo_medio_produto%' ORDER BY ID DESC LIMIT 1`,
		{ replacements: { registro: String(id) }, type: QueryTypes.SELECT });
		if (!r) return null;
		const lista = JSON.parse(Buffer.isBuffer(r.ALTERACOES) ? r.ALTERACOES.toString('utf8') : r.ALTERACOES);
		const campo = (c) => lista.find((x) => x.campo === c) || {};
		const medio = campo('custo_medio_produto');
		const ultimo = campo('ultimo_custo_produto');
		if (medio.para === undefined || medio.para === '') return null;
		return { medioDe: medio.de, medioPara: medio.para, ultimoDe: ultimo.de, ultimoPara: ultimo.para };
	} catch (e) {
		return null;
	}
}

/**
 * Operações que o último encerramento finalizou (gravadas no log do encerramento, campo operacoes_finalizadas), para o
 * estorno voltá-las à situação anterior. Se o último registro com esse campo já é de um estorno, devolve vazio.
 */
async function operacoesFinalizadasNoEncerramento(id) {
	try {
		const [r] = await dbPrincipal.query(`SELECT ALTERACOES FROM ${bancoEmpresa.banco('xlog')}.log_alteracao
			WHERE TABELA = 'producoes' AND REGISTRO_ID = :registro AND ALTERACOES LIKE '%operacoes_finalizadas%' ORDER BY ID DESC LIMIT 1`,
		{ replacements: { registro: String(id) }, type: QueryTypes.SELECT });
		if (!r) return [];
		const campo = JSON.parse(Buffer.isBuffer(r.ALTERACOES) ? r.ALTERACOES.toString('utf8') : r.ALTERACOES).find((c) => c.campo === 'operacoes_finalizadas');
		return String((campo && campo.para) || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
	} catch (e) {
		console.error('Estorno da OP: não foi possível ler as operações finalizadas no encerramento', e.message);
		return [];
	}
}

// Balanço de inventário aberto ou encerrado depois de agora bloqueia o movimento de estoque (uFuncoesEstoque.pas)
async function bloqueioBalanco(produto, setores) {
	const [pr] = await consultar(dbPrincipal, `SELECT MARCA, GRUPO FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!pr) return null;
	for (const setor of [...new Set(setores.length ? setores : [0])]) {
		const [aberto] = await consultar(dbPrincipal, `SELECT CODIGO FROM balancos WHERE SITUACAO = 'A'
			AND (MARCA = 0 OR MARCA = :marca) AND (GRUPO = 0 OR GRUPO = :grupo) AND (SETOR = 0 OR SETOR = :setor) LIMIT 1`,
		{ marca: pr.MARCA || 0, grupo: pr.GRUPO || 0, setor });
		if (aberto) return `Há um balanço de inventário aberto (marca ${pr.MARCA}, grupo ${pr.GRUPO}, setor ${setor}): não é possível movimentar o estoque.`;
		const [encerrado] = await consultar(dbPrincipal, `SELECT CODIGO FROM balancos WHERE SITUACAO IN ('E', 'R')
			AND (MARCA = 0 OR MARCA = :marca) AND (GRUPO = 0 OR GRUPO = :grupo) AND (SETOR = 0 OR SETOR = :setor)
			AND CONCAT(DATA_ENCER, ' ', HORA_ENCER) > NOW() LIMIT 1`, { marca: pr.MARCA || 0, grupo: pr.GRUPO || 0, setor });
		if (encerrado) return `Não é possível movimentar o estoque com data anterior ao encerramento do último balanço (setor ${setor}).`;
	}
	return null;
}

/**
 * Estorno da OP encerrada, como btnEstornarClick + EstornarLancamentoEstoque do desktop:
 * reabre a OP (situação Aberta, término zerado), devolve ao estoque dos setores o que o encerramento movimentou
 * (cada movimento de produção da OP no sentido inverso: entrada vira saída e vice-versa), apaga esses movimentos e
 * desmarca os apontamentos encerrados parcialmente. Tudo numa transação.
 * Diferenças do desktop (correções): o desktop apaga só os movimentos P/PU mas devolve também PP/PSD/PST/PED (e soma de
 * volta até as entradas PSD/PED); aqui cada movimento é desfeito no seu sentido e apagado. As situações das operações
 * não são alteradas (o desktop volta todas para "EM ANDAMENTO"). Com lote/série, a OP encerrada pelo SAX Web volta os lotes
 * pelo log da rotina de estoque; a encerrada pelo desktop com lotes é estornada só no desktop.
 */
async function estornarOrdem(id, { req } = {}) {
	const antes = await lerProducao(id);
	if (!antes) throw new ErroOrdem(404, `Ordem de produção ${id} não encontrada.`);
	if (antes.SITUACAO !== 'E') throw new ErroOrdem(409, 'Esta ordem de produção está aberta: só é possível estornar uma ordem encerrada.');

	// Lotes/séries: o encerramento do SAX Web grava os lotes pela rotina única (mvto_lotes_series P/PU com a chave da
	// OP e o log de estoque), e o estorno os devolve pelo log. O encerramento do desktop (TIPO A com CHAVE 0, ou a
	// baixa dos componentes pelo ajuste de empenho sem movimento de lote) continua sendo estornado só no desktop.
	const [lotes] = await consultar(dbPrincipal, `SELECT
		(SELECT COUNT(*) FROM mvto_lotes_series WHERE PRODUCAO_ID = :id AND NOT (CHAVE_MVTO = :id AND TIPO IN ('P', 'PU'))) desktop,
		(SELECT COUNT(*) FROM mvto_lotes_series WHERE PRODUCAO_ID = :id AND CHAVE_MVTO = :id AND TIPO IN ('P', 'PU')) web,
		(SELECT COUNT(*) FROM lotes_series_empenho WHERE LIG_ID_PRODUCAO = :id) empenhos`, { id }).catch(() => [{ desktop: 0, web: 0, empenhos: 0 }]);
	if (numero(lotes.desktop) > 0 || (numero(lotes.empenhos) > 0 && !numero(lotes.web))) {
		throw new ErroOrdem(409, 'Esta ordem de produção movimentou lotes/séries. O estorno com lote/série ainda é feito só no MaestriaTech desktop (PPCP > Ordem de Produção > Estornar).');
	}

	// Movimentos do encerramento (lote de montagem — P/PU com o código do lote em CHAVE_MVTO —, retalhos e perdas do
	// apontamento ficam de fora: são do apontamento, não do encerramento)
	const movimentos = await consultar(dbPrincipal, `SELECT CODIGO, TIPO, ENT_SAI, PRODUTO, SETOR, QUANTIDADE, FATOR_QTDE FROM mvto_produtos
		WHERE CHAVE_MVTO = :id AND TIPO IN (:tipos) AND LOTE_MONTAGEM_ID IS NULL AND IFNULL(COMPLEMENTO, '') NOT LIKE 'Retalho%'
		AND IFNULL(COMPLEMENTO, '') NOT LIKE 'Perda no apontamento%'`, { id, tipos: TIPOS_PRODUCAO });
	const bloqueio = await bloqueioBalanco(antes.PRODUTO, movimentos.map((m) => numero(m.SETOR)));
	if (bloqueio) throw new ErroOrdem(409, bloqueio);
	const finalizadas = await operacoesFinalizadasNoEncerramento(id);
	let custoRestaurado = null;
	const custoDoLog = await custoNoEncerramento(id);

	await dbPrincipal.transaction(async (transaction) => {
		const [op] = await consultar(dbPrincipal, `SELECT SITUACAO FROM ${PROD()}.producoes WHERE CODIGO = :id FOR UPDATE`, { id }, transaction);
		if (!op || op.SITUACAO !== 'E') throw new ErroOrdem(409, 'Esta ordem de produção já foi reaberta.');
		// Custo médio: volta ao valor de antes do encerramento (historico_custo_produto gravado nele), só se o custo atual
		// ainda for o que o encerramento gravou; se mudou depois (compra, outro encerramento), o estorno é recusado
		const [hist] = await consultar(dbPrincipal, `SELECT ID, PRODUTO_ID, VALOR_CUSTO_MEDIO_ATUAL, VALOR_CUSTO_MEDIO_NOVO FROM ${bancoEmpresa.banco('principal')}.historico_custo_produto
			WHERE ORDEM_PRODUCAO_ID = :id AND PRODUTO_ID = :produto ORDER BY ID DESC LIMIT 1 FOR UPDATE`, { id, produto: antes.PRODUTO }, transaction);
		if (hist) {
			const [cp] = await consultar(dbPrincipal, `SELECT CUSTO_MEDIO, ULT_CUSTO FROM ${PUB()}.cad_prod WHERE CODIGO = :produto FOR UPDATE`, { produto: antes.PRODUTO }, transaction);
			const centavos = (v) => Math.round(numero(v) * 100) / 100;
			if (centavos(cp && cp.CUSTO_MEDIO) !== centavos(hist.VALOR_CUSTO_MEDIO_NOVO)) {
				throw new ErroOrdem(409, `O custo médio do produto mudou depois do encerramento (o encerramento gravou ${qtd(hist.VALOR_CUSTO_MEDIO_NOVO)}; hoje é ${qtd(cp && cp.CUSTO_MEDIO)}). O estorno não foi feito para não sobrescrever essa alteração: confira o custo médio do produto antes de estornar.`);
			}
			// Valores exatos do log do encerramento (o histórico guarda só 2 casas); sem o log, vale o histórico e o último custo fica
			const exato = custoDoLog && Math.abs(numero(custoDoLog.medioPara) - numero(cp && cp.CUSTO_MEDIO)) < 0.00001 ? custoDoLog : null;
			const anterior = exato ? numero(exato.medioDe) : numero(hist.VALOR_CUSTO_MEDIO_ATUAL);
			const ultimo = exato && Math.abs(numero(exato.ultimoPara) - numero(cp && cp.ULT_CUSTO)) < 0.00001 ? numero(exato.ultimoDe) : null;
			// Custo e histórico pelo serviço único de preços (services/precos)
			await servicoPrecos.gravarCusto({ produto: antes.PRODUTO, custoMedio: anterior, ultCusto: ultimo !== null ? ultimo : undefined }, { transaction, origem: 'ESTORNO_OP' });
			await servicoPrecos.custoMedio.excluirHistorico(hist.ID, { transaction });
			custoRestaurado = { de: numero(cp && cp.CUSTO_MEDIO), para: anterior, ultimo };
		}
		// Movimento e estoque do setor desfeitos juntos pela rotina única de estoque (services/estoque/movimento.js)
		await estoqueMovimento.estornarVarios(movimentos.map((m) => m.CODIGO), { transaction, req, documento: { tipo: 'PPCP', chave: id }, observacao: 'estorno do encerramento da ordem de produção' });
		await executar(dbPrincipal, `UPDATE ${PROD()}.apontamento_detalhe ad JOIN ${PROD()}.apontamento a ON a.COD_BARRAS = ad.LIG_ID_OPERACAO
			SET ad.ENCERRAMENTO_PARCIAL = 'N' WHERE a.PRODUCAO = :id`, { id }, transaction);
		// Operações que o encerramento finalizou voltam para em andamento (com apontamento) ou não iniciada
		if (finalizadas.length) {
			const ops = await consultar(dbPrincipal, `SELECT a.ID_REGISTRO id, TRIM(a.COD_BARRAS) barras,
				EXISTS (SELECT 1 FROM ${PROD()}.apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = a.COD_BARRAS) apontada
				FROM ${PROD()}.apontamento a WHERE a.PRODUCAO = :id AND a.ID_REGISTRO IN (:ids)`, { id, ids: finalizadas }, transaction);
			for (const o of ops) {
				await executar(dbPrincipal, `UPDATE ${PROD()}.apontamento SET SITUACAO = :s, DATA_TERMINO = '0000-00-00', HORA_TERMINO = '00:00:00' WHERE ID_REGISTRO = :id`,
					{ s: Number(o.apontada) ? 'EM ANDAMENTO' : 'NAO INICIADA', id: o.id }, transaction);
				await executar(dbPrincipal, `UPDATE ${PROD()}.operacao_producao SET SITUACAO = :s WHERE PRODUCAO = :producao AND COD_BARRAS = :barras`,
					{ s: Number(o.apontada) ? 'EM ANDAMENTO' : 'NÃO INICIADA', producao: id, barras: o.barras }, transaction);
			}
		}
		await executar(dbPrincipal, `UPDATE ${PROD()}.producoes SET SITUACAO = 'A', TERMINO = '0000-00-00 00:00:00' WHERE CODIGO = :id`, { id }, transaction);
	});

	const depois = await lerProducao(id);
	await auditoria.registrar(req, {
		...LOG, registroId: id, acao: 'A',
		antes: { ...registroLog(antes), operacoes_finalizadas: finalizadas.join(',') }, depois: { ...registroLog(depois), operacoes_finalizadas: '' },
		rotulos: { ...ROTULOS, operacoes_finalizadas: 'Operações finalizadas no encerramento' },
		descricao: `estorno do encerramento; ${movimentos.length} movimento(s) de estoque desfeito(s)${custoRestaurado ? '; custo médio do produto restaurado' : ''}`,
	});
	const mensagem = `Ordem de produção ${id} reaberta. ${movimentos.length ? `${movimentos.length} movimento(s) de estoque do encerramento foram desfeitos.` : 'O encerramento não tinha movimento de estoque.'}${custoRestaurado ? ` O custo médio do produto voltou para ${qtd(custoRestaurado.para)}.` : ''}`;
	return { mensagem, movimentos: movimentos.length, custo_medio_restaurado: !!custoRestaurado };
}

/** Motivos que impedem excluir cada OP (vazio = pode excluir). */
async function motivosDeUso(id, op) {
	const motivos = [];
	if (op.SITUACAO === 'E') motivos.push('está encerrada (estorne o encerramento antes)');
	const [p] = await consultar(dbProducao, `SELECT
		(SELECT COUNT(*) FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO WHERE a.PRODUCAO = :id) apontamentos,
		(SELECT COUNT(*) FROM apontamento_entrada e JOIN apontamento a ON a.COD_BARRAS = e.LIG_ID_OPERACAO WHERE a.PRODUCAO = :id) entradas,
		(SELECT COUNT(*) FROM apontamento_parada x JOIN apontamento a ON a.COD_BARRAS = x.LIG_ID_OPERACAO WHERE a.PRODUCAO = :id) paradas,
		(SELECT COUNT(*) FROM cad_apon c WHERE c.PRODUCAO = :id) antigos,
		(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.TIPO IN (:tipos) AND m.LOTE_MONTAGEM_ID IS NULL) movimentos,
		(SELECT COALESCE(SUM(COALESCE(l.QTDE_SEPARADA, 0)), 0) FROM ${PRI()}.lotes_series_orca l WHERE l.LIG_ID_PRODUCAO = :id) separado,
		(SELECT COUNT(*) FROM ${PRI()}.mvto_lotes_series l WHERE l.PRODUCAO_ID = :id) lotes,
		(SELECT COUNT(*) FROM ${PRI()}.arvore_producao x WHERE x.codigo_producao = :id) arvores`, { id, tipos: TIPOS_PRODUCAO });
	if (numero(p.apontamentos) + numero(p.antigos)) motivos.push(`tem ${numero(p.apontamentos) + numero(p.antigos)} apontamento(s) de produção`);
	if (numero(p.entradas)) motivos.push(`tem ${numero(p.entradas)} entrada(s) em operações`);
	if (numero(p.paradas)) motivos.push(`tem ${numero(p.paradas)} pausa(s) apontada(s)`);
	if (numero(p.movimentos)) motivos.push(`tem ${numero(p.movimentos)} movimento(s) de estoque (encerramento ou encerramento parcial)`);
	if (numero(p.separado) > 0) motivos.push('tem estoque separado (retire a separação em Mais ações > Separar estoque > Limpar separação)');
	if (numero(p.lotes)) motivos.push('movimentou lotes/séries');
	if (numero(p.arvores)) motivos.push('faz parte de uma árvore de produção');
	return motivos;
}

/**
 * Exclusão de OPs, como btnExcluirClick do desktop: OP encerrada, com
 * apontamentos, entradas, pausas, movimento de estoque, separação ou lote/série não é excluída (409 com os motivos,
 * e nenhuma é excluída). O motivo (mínimo de 20 caracteres) é obrigatório, como no desktop, e vai para o log.
 * Sem uso, apaga a OP e os dependentes numa transação: operações (apontamento, operacao_producao), componentes
 * (ajuste_empenho, apon_perda), pedidos de origem (ped_prod), características (carac_prod), imagens (fotos_producao) e etiquetas_producoes.
 * O pedido de venda não muda (só o vínculo com a produção é removido), como no desktop.
 */
async function excluirOrdens(ids, { req, motivo } = {}) {
	ids = [...new Set((ids || []).map(Number).filter((v) => Number.isInteger(v) && v > 0))];
	if (!ids.length) throw new ErroOrdem(422, 'Informe as ordens de produção a excluir.');
	motivo = String(motivo || '').trim();
	if (motivo.length < 20) throw new ErroOrdem(422, 'Informe o motivo da exclusão com pelo menos 20 caracteres.');

	const ordens = [];
	const emUso = [];
	for (const id of ids) {
		const op = await lerProducao(id);
		if (!op) throw new ErroOrdem(404, `Ordem de produção ${id} não encontrada.`);
		const motivos = await motivosDeUso(id, op);
		if (motivos.length) emUso.push({ codigo: id, motivos });
		ordens.push(op);
	}
	if (emUso.length) {
		const texto = emUso.map((u) => `OP ${u.codigo}: ${u.motivos.join('; ')}`).join('\n');
		throw new ErroOrdem(409, `Nenhuma ordem foi excluída. ${emUso.length === 1 ? 'Esta ordem está em uso' : 'Estas ordens estão em uso'}:\n${texto}\nDesmarque ${emUso.length === 1 ? 'a ordem' : 'essas ordens'} e exclua as demais.`, { em_uso: emUso });
	}

	await dbProducao.transaction(async (transaction) => {
		const r = { ids };
		for (const tabela of ['apon_perda', 'ajuste_empenho', 'ped_prod', 'carac_prod', 'operacao_producao', 'apontamento']) {
			await executar(dbProducao, `DELETE FROM ${tabela} WHERE PRODUCAO IN (:ids)`, r, transaction);
		}
		await require('./imagens_producao').excluirDasOrdens(ids, transaction);
		await executar(dbProducao, 'DELETE FROM etiquetas_producoes WHERE PRODUCOES_ID IN (:ids)', r, transaction);
		await executar(dbProducao, 'DELETE FROM producoes WHERE CODIGO IN (:ids)', r, transaction);
	});

	for (const op of ordens) {
		await auditoria.registrar(req, {
			...LOG, registroId: op.CODIGO, acao: 'E', antes: { ...registroLog(op), produto: `${op.PRODUTO} - ${op.DESCRICAO || ''}`, quantidade: qtd(op.QUANTIDADE), motivo },
			rotulos: { ...ROTULOS, produto: 'Produto', quantidade: 'Quantidade', motivo: 'Motivo' },
			descricao: `${op.DESCRICAO || `produto ${op.PRODUTO}`}; motivo: ${motivo}`.slice(0, 150),
		});
	}
	return { mensagem: ids.length === 1 ? `Ordem de produção ${ids[0]} excluída.` : `${ids.length} ordens de produção excluídas.` };
}

module.exports = { estornarOrdem, excluirOrdens, motivosDeUso, lerProducao, registroLog, ErroOrdem, TIPOS_PRODUCAO, LOG, ROTULOS };
