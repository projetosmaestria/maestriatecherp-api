const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const { mensagem } = require('../../middlewares/permissao_ppcp');
const consulta = require('./ordens_producao_consulta');
const encerramento = require('./ordens_producao_encerramento');
const estoqueMovimento = require('../../services/estoque/movimento');
const filiaisLiberada = (req, filial) => require('../../utils/filiais_usuario').liberada(req, filial);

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

/*
 * Ações do menu "Mais ações" da tela PPCP > Ordens de produção, portadas da consulta de ordens de produção do
 * SAX desktop (u_consultaOrdemProducao.pas / u_dm_ordem_producao.pas). Permissões conferidas na rota
 * (middlewares/permissao_ppcp.js); toda gravação é registrada na auditoria (tabela producoes).
 *
 *   POST   /ordens_producao/:id/estornar        424.07  reabre a OP encerrada e desfaz o movimento de estoque do encerramento
 *   DELETE /ordens_producao/:ids?motivo=        424.11  exclui OPs sem uso (tudo ou nada; 409 com os motivos)
 *   GET    /ordens_producao/:id/etiquetas       400.08  quantidade da OP e etiquetas já impressas
 *   POST   /ordens_producao/:id/etiquetas       400.08  registra a impressão (acima da quantidade da OP exige 703.01)
 *   GET    /ordens_producao/:id/relatorio       424.04  dados do relatório da OP (reimpressão exige 424.10)
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const consultar = (db, sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (db, sql, replacements, transaction) => db.query(sql, { replacements, transaction });
const servicoPrecos = require('../../services/precos');
const numero = (v) => Number(v) || 0;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

// Tipos de movimento de estoque gravados pelo encerramento (web e desktop): P = entrada do produto acabado;
// PU/PP/PST = saídas dos componentes; PSD/PED = entradas do substituído e da perda
const TIPOS_PRODUCAO = ['P', 'PU', 'PP', 'PSD', 'PST', 'PED'];

const ROTULOS = { situacao: 'Situação', termino: 'Término', etiquetas_impressas: 'Etiquetas impressas' };
const LOG = { tabela: 'producoes', entidade: 'Ordem de produção' };
const NOMES_SITUACAO = { A: 'Aberta', E: 'Encerrada' };

async function idVisivel(req, res) {
	return consulta.interno.idVisivel(req, res);
}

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
 * POST /ordens_producao/:id/estornar — Estornar (424.07), como btnEstornarClick + EstornarLancamentoEstoque do desktop:
 * reabre a OP (situação Aberta, término zerado), devolve ao estoque dos setores o que o encerramento movimentou
 * (cada movimento de produção da OP no sentido inverso: entrada vira saída e vice-versa), apaga esses movimentos e
 * desmarca os apontamentos encerrados parcialmente. Tudo numa transação.
 * Diferenças do desktop (correções): o desktop apaga só os movimentos P/PU mas devolve também PP/PSD/PST/PED (e soma de
 * volta até as entradas PSD/PED); aqui cada movimento é desfeito no seu sentido e apagado. As situações das operações
 * não são alteradas (o desktop volta todas para "EM ANDAMENTO"). Com lote/série, a OP encerrada pelo SAX Web volta os lotes
 * pelo log da rotina de estoque; a encerrada pelo desktop com lotes é estornada só no desktop.
 */
module.exports.estornar = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const antes = await lerProducao(id);
		if (!antes) return consulta.interno.naoEncontrada(res, req.params.id);
		if (antes.SITUACAO !== 'E') return res.status(409).json({ message: 'Esta ordem de produção está aberta: só é possível estornar uma ordem encerrada.' });

		// Lotes/séries: o encerramento do SAX Web grava os lotes pela rotina única (mvto_lotes_series P/PU com a chave da
		// OP e o log de estoque), e o estorno os devolve pelo log. O encerramento do desktop (TIPO A com CHAVE 0, ou a
		// baixa dos componentes pelo ajuste de empenho sem movimento de lote) continua sendo estornado só no desktop.
		const [lotes] = await consultar(dbPrincipal, `SELECT
			(SELECT COUNT(*) FROM mvto_lotes_series WHERE PRODUCAO_ID = :id AND NOT (CHAVE_MVTO = :id AND TIPO IN ('P', 'PU'))) desktop,
			(SELECT COUNT(*) FROM mvto_lotes_series WHERE PRODUCAO_ID = :id AND CHAVE_MVTO = :id AND TIPO IN ('P', 'PU')) web,
			(SELECT COUNT(*) FROM lotes_series_empenho WHERE LIG_ID_PRODUCAO = :id) empenhos`, { id }).catch(() => [{ desktop: 0, web: 0, empenhos: 0 }]);
		if (numero(lotes.desktop) > 0 || (numero(lotes.empenhos) > 0 && !numero(lotes.web))) {
			return res.status(409).json({ message: 'Esta ordem de produção movimentou lotes/séries. O estorno com lote/série ainda é feito só no SAX desktop (PPCP > Ordem de Produção > Estornar).' });
		}

		// Movimentos do encerramento (lote de montagem — P/PU com o código do lote em CHAVE_MVTO —, retalhos e perdas do
		// apontamento ficam de fora: são do apontamento, não do encerramento)
		const movimentos = await consultar(dbPrincipal, `SELECT CODIGO, TIPO, ENT_SAI, PRODUTO, SETOR, QUANTIDADE, FATOR_QTDE FROM mvto_produtos
			WHERE CHAVE_MVTO = :id AND TIPO IN (:tipos) AND LOTE_MONTAGEM_ID IS NULL AND IFNULL(COMPLEMENTO, '') NOT LIKE 'Retalho%'
			AND IFNULL(COMPLEMENTO, '') NOT LIKE 'Perda no apontamento%'`, { id, tipos: TIPOS_PRODUCAO });
		const bloqueio = await bloqueioBalanco(antes.PRODUTO, movimentos.map((m) => numero(m.SETOR)));
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const finalizadas = await operacoesFinalizadasNoEncerramento(id);
		let custoRestaurado = null;
		const custoDoLog = await custoNoEncerramento(id);

		await dbPrincipal.transaction(async (transaction) => {
			const [op] = await consultar(dbPrincipal, `SELECT SITUACAO FROM ${PROD()}.producoes WHERE CODIGO = :id FOR UPDATE`, { id }, transaction);
			if (!op || op.SITUACAO !== 'E') throw new encerramento.ErroEncerramento(409, 'Esta ordem de produção já foi reaberta.');
			// Custo médio: volta ao valor de antes do encerramento (historico_custo_produto gravado nele), só se o custo atual
			// ainda for o que o encerramento gravou; se mudou depois (compra, outro encerramento), o estorno é recusado
			const [hist] = await consultar(dbPrincipal, `SELECT ID, PRODUTO_ID, VALOR_CUSTO_MEDIO_ATUAL, VALOR_CUSTO_MEDIO_NOVO FROM ${bancoEmpresa.banco('principal')}.historico_custo_produto
				WHERE ORDEM_PRODUCAO_ID = :id AND PRODUTO_ID = :produto ORDER BY ID DESC LIMIT 1 FOR UPDATE`, { id, produto: antes.PRODUTO }, transaction);
			if (hist) {
				const [cp] = await consultar(dbPrincipal, `SELECT CUSTO_MEDIO, ULT_CUSTO FROM ${PUB()}.cad_prod WHERE CODIGO = :produto FOR UPDATE`, { produto: antes.PRODUTO }, transaction);
				const centavos = (v) => Math.round(numero(v) * 100) / 100;
				if (centavos(cp && cp.CUSTO_MEDIO) !== centavos(hist.VALOR_CUSTO_MEDIO_NOVO)) {
					throw new encerramento.ErroEncerramento(409, `O custo médio do produto mudou depois do encerramento (o encerramento gravou ${qtd(hist.VALOR_CUSTO_MEDIO_NOVO)}; hoje é ${qtd(cp && cp.CUSTO_MEDIO)}). O estorno não foi feito para não sobrescrever essa alteração: confira o custo médio do produto antes de estornar.`);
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
		res.json({ success: true, message: `Ordem de produção ${id} reaberta. ${movimentos.length ? `${movimentos.length} movimento(s) de estoque do encerramento foram desfeitos.` : 'O encerramento não tinha movimento de estoque.'}${custoRestaurado ? ` O custo médio do produto voltou para ${qtd(custoRestaurado.para)}.` : ''}`, movimentos: movimentos.length, custo_medio_restaurado: !!custoRestaurado });
	} catch (erro) {
		if (erro instanceof encerramento.ErroEncerramento) return res.status(erro.status).json({ message: erro.message });
		if (estoqueMovimento.responderErro(res, erro)) return;
		console.error('Erro ao estornar a ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível estornar a ordem de produção agora. Nada foi alterado.' });
	}
};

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
	if (numero(p.separado) > 0) motivos.push('tem estoque separado (estorne a separação no SAX desktop)');
	if (numero(p.lotes)) motivos.push('movimentou lotes/séries');
	if (numero(p.arvores)) motivos.push('faz parte de uma árvore de produção');
	return motivos;
}

/**
 * DELETE /ordens_producao/:ids?motivo= — Excluir (424.11), como btnExcluirClick do desktop: OP encerrada, com
 * apontamentos, entradas, pausas, movimento de estoque, separação ou lote/série não é excluída (409 com os motivos,
 * e nenhuma é excluída). O motivo (mínimo de 20 caracteres) é obrigatório, como no desktop, e vai para o log.
 * Sem uso, apaga a OP e os dependentes numa transação: operações (apontamento, operacao_producao), componentes
 * (ajuste_empenho, apon_perda), pedidos de origem (ped_prod), características (carac_prod) e etiquetas_producoes.
 * O pedido de venda não muda (só o vínculo com a produção é removido), como no desktop.
 */
module.exports.excluir = async function (req, res) {
	try {
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v.trim()))).filter((v) => Number.isInteger(v) && v > 0))];
		if (!ids.length) return res.status(422).json({ message: 'Informe as ordens de produção a excluir.' });
		const motivo = String(req.query.motivo || (req.body && req.body.motivo) || '').trim();
		if (motivo.length < 20) return res.status(422).json({ message: 'Informe o motivo da exclusão com pelo menos 20 caracteres.' });

		const ordens = [];
		const emUso = [];
		for (const id of ids) {
			if (!(await visibilidade.liberada(req, id, { proprias: true }))) return consulta.interno.naoEncontrada(res, id);
			const op = await lerProducao(id);
			if (!op) return consulta.interno.naoEncontrada(res, id);
			const motivos = await motivosDeUso(id, op);
			if (motivos.length) emUso.push({ codigo: id, motivos });
			ordens.push(op);
		}
		if (emUso.length) {
			const texto = emUso.map((u) => `OP ${u.codigo}: ${u.motivos.join('; ')}`).join('\n');
			return res.status(409).json({
				message: `Nenhuma ordem foi excluída. ${emUso.length === 1 ? 'Esta ordem está em uso' : 'Estas ordens estão em uso'}:\n${texto}\nDesmarque ${emUso.length === 1 ? 'a ordem' : 'essas ordens'} e exclua as demais.`,
				em_uso: emUso,
			});
		}

		await dbProducao.transaction(async (transaction) => {
			const r = { ids };
			for (const tabela of ['apon_perda', 'ajuste_empenho', 'ped_prod', 'carac_prod', 'operacao_producao', 'apontamento']) {
				await executar(dbProducao, `DELETE FROM ${tabela} WHERE PRODUCAO IN (:ids)`, r, transaction);
			}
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
		res.json({ success: true, message: ids.length === 1 ? `Ordem de produção ${ids[0]} excluída.` : `${ids.length} ordens de produção excluídas.` });
	} catch (erro) {
		console.error('Erro ao excluir ordens de produção:', erro);
		res.status(500).json({ message: 'Não foi possível excluir as ordens de produção agora.' });
	}
};

async function etiquetasImpressas(id) {
	const [r] = await consultar(dbProducao, 'SELECT COALESCE(SUM(QUANTIDADE_ETIQUETAS_IMPRESSAS), 0) impressas FROM etiquetas_producoes WHERE PRODUCOES_ID = :id', { id });
	return numero(r.impressas);
}

/** GET /ordens_producao/:id/etiquetas — dados para a impressão das etiquetas do produto da OP. */
module.exports.etiquetasInfo = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await consulta.lerOrdem(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		const [lote] = await consultar(dbPrincipal, `SELECT TRIM(COALESCE(NULLIF(ls.LOTE, ''), ls.SERIE)) lote FROM mvto_lotes_series m
			JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = m.LOTE_SERIE WHERE m.PRODUCAO_ID = :id LIMIT 1`, { id }).catch(() => []);
		res.json({
			codigo: op.codigo, produto: op.produto, produto_descricao: op.produto_descricao, referencia: op.referencia, num_fabricante: op.num_fabricante,
			unidade: op.unidade, quantidade: op.quantidade, inicio: op.inicio, termino: op.termino, lote: (lote && lote.lote) || op.lote || '',
			impressas: await etiquetasImpressas(id),
			pode_exceder: await helper.verificarPermissao('703.01', req.userId),
		});
	} catch (erro) {
		console.error('Erro ao ler as etiquetas da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as etiquetas agora.' });
	}
};

/**
 * POST /ordens_producao/:id/etiquetas { quantidade } — registra a impressão, como uImpressaoEtiquetaOrdemProducao:
 * se as já impressas + as novas passarem da quantidade da OP, exige 703.01 (Imprimir quantidade superior de
 * etiquetas). Soma em etiquetas_producoes e registra no log.
 */
module.exports.etiquetasRegistrar = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const quantidade = parseInt(req.body && req.body.quantidade, 10);
		if (!(quantidade > 0 && quantidade <= 10000)) return res.status(422).json({ message: 'Informe a quantidade de etiquetas (de 1 a 10.000).' });
		const op = await lerProducao(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		const impressas = await etiquetasImpressas(id);
		if (impressas + quantidade > numero(op.QUANTIDADE) && !(await helper.verificarPermissao('703.01', req.userId))) {
			return res.status(403).json({
				message: `As etiquetas já impressas (${impressas}) mais as que deseja imprimir (${quantidade}) passam da quantidade da produção (${qtd(op.QUANTIDADE)}).<br><br>${mensagem('703.01')}`,
			});
		}
		const [existe] = await consultar(dbProducao, 'SELECT ID FROM etiquetas_producoes WHERE PRODUCOES_ID = :id LIMIT 1', { id });
		if (existe) {
			await executar(dbProducao, 'UPDATE etiquetas_producoes SET QUANTIDADE_ETIQUETAS_IMPRESSAS = QUANTIDADE_ETIQUETAS_IMPRESSAS + :quantidade WHERE ID = :registro', { quantidade, registro: existe.ID });
		} else {
			await executar(dbProducao, 'INSERT INTO etiquetas_producoes (PRODUCOES_ID, QUANTIDADE_ETIQUETAS, QUANTIDADE_ETIQUETAS_IMPRESSAS) VALUES (:id, :total, :quantidade)',
				{ id, total: Math.round(numero(op.QUANTIDADE)), quantidade });
		}
		await auditoria.registrar(req, {
			...LOG, registroId: id, acao: 'A', antes: { etiquetas_impressas: String(impressas) }, depois: { etiquetas_impressas: String(impressas + quantidade) },
			rotulos: ROTULOS, descricao: `impressão de ${quantidade} etiqueta(s)`,
		});
		res.json({ success: true, impressas: impressas + quantidade });
	} catch (erro) {
		console.error('Erro ao registrar as etiquetas da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível registrar a impressão das etiquetas agora.' });
	}
};

/**
 * GET /ordens_producao/:id/relatorio — dados do relatório da OP (relatorioModeloOrdemDeProducao.fr3 do desktop):
 * cabeçalho, componentes, roteiro de operações e pedidos. Como o desktop (ImprimeRelatorioLOG), cada emissão fica
 * em impressao_relatorios e a reimpressão exige 424.10 (Reimprimir relatórios).
 */
module.exports.relatorio = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await consulta.lerOrdem(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);

		const DESCRICAO = 'SAX Web - Ordem de produção';
		const [anterior] = await consultar(dbPrincipal, `SELECT COUNT(*) qtd FROM impressao_relatorios
			WHERE MODULO = 'PCP' AND REGISTRO_ID = :registro AND FILTRO_ID = 'codigo' AND (DESCRICAO_RELATORIO = :descricao OR DESCRICAO_RELATORIO LIKE '%rdem de Produ%')`,
		{ registro: String(id), descricao: DESCRICAO }).catch(() => [{ qtd: 0 }]);
		const reimpressao = numero(anterior.qtd) > 0;
		if (reimpressao && !(await helper.verificarPermissao('424.10', req.userId))) {
			return res.status(403).json({ message: `O relatório desta ordem de produção já foi emitido.<br><br>${mensagem('424.10')}` });
		}
		await executar(dbPrincipal, `INSERT INTO impressao_relatorios (USUARIO_ID, MODULO, DESCRICAO_RELATORIO, FR3_ID, DATA_IMPRESSAO, COMPUTADOR, REGISTRO_ID, FILTRO_ID)
			VALUES (:usuario, 'PCP', :descricao, 0, NOW(), 'SAX Web', :registro, 'codigo')`, { usuario: Number(req.userId) || 0, descricao: DESCRICAO, registro: String(id) })
			.catch((e) => console.error('Relatório da OP: não foi possível registrar a emissão', e.message));

		const [operacoes, componentes, pedidos, [empresa]] = await Promise.all([
			consulta.interno.lerOperacoes(id), consulta.interno.lerComponentes(id), consulta.interno.lerPedidos(id),
			consultar(dbPrincipal, `SELECT TRIM(RAZAO_SOCIAL) razao_social, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) nome FROM empresas WHERE FILIAL = :filial`, { filial: op.filial }),
		]);
		res.json({ ...op, empresa_dados: empresa || null, operacoes, componentes, pedidos, reimpressao });
	} catch (erro) {
		console.error('Erro ao montar o relatório da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório da ordem de produção agora.' });
	}
};

/**
 * POST /ordens_producao/:id/saldo (424.02) — "criar uma nova produção baseada nessa com o restante que falta", como o
 * Encerrar da consulta do desktop (TotalAProduzir): depois de encerrar uma OP que produziu menos que a quantidade, cria
 * uma OP nova do mesmo produto com o restante. A OP nova é gerada pelo mesmo serviço do Gerador de OPs (roteiro padrão
 * do produto, operações e empenho proporcional da estrutura), na empresa da OP original; os pedidos de venda não são
 * copiados (no desktop a OP nova também começa sem pedidos). Uma OP de saldo por ordem.
 */
module.exports.criarSaldo = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await lerProducao(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		if (op.SITUACAO !== 'E') return res.status(409).json({ message: 'A ordem com o saldo é criada depois de encerrar a ordem de produção.' });
		const [p] = await consultar(dbProducao, `SELECT COALESCE(SUM(b.PRODUZIDO), 0) produzido FROM apontamento a
			JOIN apontamento_detalhe b ON b.LIG_ID_OPERACAO = a.COD_BARRAS
			WHERE a.PRODUCAO = :id AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM apontamento x WHERE x.PRODUCAO = a.PRODUCAO)`, { id });
		const restante = Math.round((numero(op.QUANTIDADE) - numero(p.produzido)) * 100000) / 100000;
		if (!(numero(p.produzido) > 0) || !(restante > 0)) return res.status(422).json({ message: 'Esta ordem produziu a quantidade toda (ou não tem produção apontada): não há saldo para uma nova ordem.' });
		const marca = `Saldo da ordem de produção ${id}`;
		const [existe] = await consultar(dbProducao, 'SELECT CODIGO FROM producoes WHERE OBSERVACOES LIKE :marca LIMIT 1', { marca: `${marca}%` });
		if (existe) return res.status(409).json({ message: `A ordem ${existe.CODIGO} já foi criada com o saldo desta ordem.` });

		// Mesmo serviço da tela e do Gerador de OPs (services/ppcp/ordem_producao.js): roteiro, componentes e operações do
		// produto pela regra de sempre, na empresa da OP de origem (se liberada; senão, a do login), com a auditoria de inclusão
		const servico = require('../../services/ppcp/ordem_producao');
		let nova;
		try {
			nova = await servico.criarOrdem({
				produto: op.PRODUTO, quantidade: restante, filial: (await filiaisLiberada(req, op.FILIAL)) ? op.FILIAL : undefined,
				inicio: servico.formatarDataHora(new Date()), observacoes: `${marca} (${qtd(restante)} de ${qtd(op.QUANTIDADE)}).`,
			}, { req, origem: 'saldo', descricao: `saldo da OP ${id}`, extra: { origem: `OP ${id}` } });
		} catch (erroServico) {
			if (erroServico instanceof servico.ErroOrdem) return res.status(erroServico.status).json({ message: `Não foi possível criar a ordem com o saldo. ${erroServico.message}`, erros: erroServico.problemas });
			throw erroServico;
		}
		const codigo = Number(nova.codigo);
		res.json({ success: true, codigo, quantidade: restante, message: `Ordem de produção ${codigo} criada com o saldo de ${qtd(restante)} da ordem ${id}.` });
	} catch (erro) {
		console.error('Erro ao criar a ordem com o saldo:', erro);
		res.status(500).json({ message: 'Não foi possível criar a ordem com o saldo agora.' });
	}
};
