const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const situacaoCalc = require('../../services/compras/solicitacao_situacao');
const regrasServico = require('../../services/compras/solicitacao_servico');
const estrutura = require('../../services/compras/solicitacao_estrutura');
const orcRegras = require('./orcamento_compra_regras');
const c = require('./solicitacao_compra');
const sv = require('./solicitacao_servico');

/*
 * Compras > Solicitações de compra: situação "Em compra" (docs/solicitacao_compra/01_situacao_em_compra.md).
 *
 *   GET  /solicitacoes_compra/vinculo/candidatas?chave=P-1&texto=   343.03  orçamentos/pedidos abertos da mesma empresa com o produto/serviço
 *   POST /solicitacoes_compra/vinculo                 { chave, orcamento }   343.03  liga a solicitação direto ao orçamento/pedido (decisão 8)
 *   POST /solicitacoes_compra/vinculo/desvincular     { chave }              343.03  desfaz o vínculo direto (volta para aguardando)
 *
 * E as rotinas usadas por outras telas:
 *   devolverDoOrcamento(orcamento, transaction) + depoisDeDevolver(req, ...)  reprovar/cancelar o orçamento ou pedido pela web
 *       devolve as solicitações ligadas a ele para aguardando (decisão 5), com auditoria e aviso "voltou para aguardando";
 *   vincularPelaNecessidade(req, orcamento, filial, produtos, transaction)    orçamentos gerados pela Necessidade de compra
 *       ligam as solicitações aguardando dos produtos (vínculo direto, origem N);
 *   avisarEntrada(req, lista, { numero, pedido, descricao })                  auditoria + aviso "entrou no orçamento/pedido X".
 *
 * Vincular grava SITUACAO = 'A' na solicitação (como a cotação faz ao gerar o orçamento, decisão 3: o desktop não a
 * oferece de novo); a tela mostra "Em compra" pelo cálculo. Desvincular volta para 'W'.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const nomeForn = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;

class ErroVinculo extends Error {
	constructor(status, message) { super(message); this.status = status; }
}

const MENSAGEM_SEM_CADASTRO = (numero, tipo) => (tipo === 'S'
	? `A solicitação ${numero} é de um serviço sem cadastro e não pode ser ligada direto a um orçamento ou pedido: associe-a ao cadastro de serviços ("Associar ao cadastro") ou leve-a para uma cotação e cadastre o serviço lá.`
	: `A solicitação ${numero} é de um produto sem cadastro e não pode ser ligada direto a um orçamento ou pedido: associe-a a um produto do cadastro ("Associar a um produto") ou leve-a para uma cotação e cadastre o produto lá.`);

/**
 * Solicitação (produto ou serviço) visível pela chave, com a situação calculada; null se não existir. Item sem cadastro
 * (N-12 ou serviço com descrição livre) lança ErroVinculo 422: precisa ser cadastrado/associado antes.
 */
async function solicitacaoDaChave(req, valor, transaction) {
	const chave = regrasServico.lerChave(valor);
	if (!chave) return null;
	// Produto sem cadastro (N-12): não vai direto para um orçamento — precisa virar produto antes (decisões de 18/11/2026)
	if (chave.tipo === 'N') throw new ErroVinculo(422, MENSAGEM_SEM_CADASTRO(`N-${chave.codigo}`, 'P'));
	const lida = chave.tipo === 'S'
		? await sv.carregar(chave.codigo, { visivel: await sv.visibilidade(req), transaction, travar: !!transaction })
		: await c.carregar(chave.codigo, { visivel: await c.visibilidade(req), transaction, travar: !!transaction });
	if (!lida) return null;
	if (chave.tipo === 'S' && !Number(lida.servico)) throw new ErroVinculo(422, MENSAGEM_SEM_CADASTRO(lida.numero, 'S'));
	const [s] = await c.comCalculo([lida], transaction);
	return s;
}

/** Orçamento/pedido visível (empresa e fornecedores liberados) com a quantidade do produto/serviço da solicitação. */
async function compraParaVincular(req, codigo, s, transaction) {
	if (!codigo) return null;
	const servico = s.tipo === 'S';
	const [k] = await consultar(`
		SELECT k.CODIGO codigo, k.FILIAL filial, k.SITUACAO situacao, IF(k.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(k.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       ${servico
		? `(SELECT COUNT(*) FROM ${PRI()}.ser_comp i WHERE i.ORDEM = k.CODIGO AND i.SERVICO = :item)`
		: `(SELECT COUNT(*) FROM ${PRI()}.pro_comp i WHERE i.ORDEM = k.CODIGO AND i.PRODUTO = :item)`} itens,
		       ${servico
		? `(SELECT MIN(i.SEQUENCIA) FROM ${PRI()}.ser_comp i WHERE i.ORDEM = k.CODIGO AND i.SERVICO = :item)`
		: `(SELECT MIN(i.SEQUENCIA) FROM ${PRI()}.pro_comp i WHERE i.ORDEM = k.CODIGO AND i.PRODUTO = :item)`} sequencia
		  FROM ${PRI()}.cad_comp k
		 WHERE k.CODIGO = :codigo${await orcRegras.visibilidade(req, 'k')}${transaction ? ' FOR UPDATE' : ''}`,
	{ codigo, item: n(servico ? s.servico : s.produto) }, transaction);
	return k ? { ...k, codigo: n(k.codigo), filial: n(k.filial), itens: n(k.itens), sequencia: n(k.sequencia), pedido: situacaoCalc.ehPedido(k.situacao, k.data_pedido) } : null;
}

const rotuloCompra = (pedido) => (pedido ? 'pedido' : 'orçamento');
const LOG_DE = (s) => (s.tipo === 'S' ? sv.LOG : c.LOG);

/** Auditoria + aviso "entrou no orçamento/pedido X" (depois de gravar; falhas só vão para o log). */
async function avisarEntrada(req, lista, { numero, pedido = false, descricao = '' } = {}) {
	if (!lista || !lista.length) return;
	const rotulo = rotuloCompra(pedido);
	for (const s of lista) {
		await auditoria.registrar(req, {
			...LOG_DE(s), registroId: s.codigo, acao: 'A',
			descricao: (descricao || `entrou no ${rotulo} ${numero}`).slice(0, 200),
			antes: { situacao: s.situacao_calculada_nome || situacaoCalc.SITUACOES.W },
			depois: { situacao: `${situacaoCalc.SITUACOES.C} (${rotulo} ${numero})` },
		}).catch((e) => console.error('Auditoria da solicitação de compra:', e.message));
	}
	await enviar(situacaoCalc.avisos(lista, 'compra', { usuario: n(req.userId), numero, pedido }));
}

async function enviar(avisos) {
	for (const a of avisos) {
		try {
			await notificacao.criar(a.usuario, a.dados);
		} catch (erro) {
			console.error('Notificação da solicitação de compra:', erro.message);
		}
	}
}

function responder(res, erro, contexto) {
	if (erro instanceof ErroVinculo) return res.status(erro.status).json({ message: erro.message });
	console.error(`${contexto}:`, erro);
	return res.status(500).json({ message: `${contexto}: erro inesperado. Nada foi gravado.` });
}

/**
 * GET /solicitacoes_compra/vinculo/candidatas?chave=P-1&texto=&offset=&limit= — orçamentos e pedidos em aberto (EA, AI,
 * AP, FP) da empresa da solicitação, com o produto/serviço dela, das empresas e fornecedores liberados (343.03).
 */
async function candidatas(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'vincular solicitações de compra a orçamentos ou pedidos'))) return;
		const s = await solicitacaoDaChave(req, req.query.chave);
		if (!s) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const servico = s.tipo === 'S';
		const item = n(servico ? s.servico : s.produto);
		const valores = { filial: n(s.filial), item };
		const filtros = [`k.FILIAL = :filial`, `k.SITUACAO IN ('EA', 'AI', 'AP', 'FP')`,
			servico ? `EXISTS (SELECT 1 FROM ${PRI()}.ser_comp i WHERE i.ORDEM = k.CODIGO AND i.SERVICO = :item)`
				: `EXISTS (SELECT 1 FROM ${PRI()}.pro_comp i WHERE i.ORDEM = k.CODIGO AND i.PRODUTO = :item)`];
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			valores.numero = /^\d+$/.test(texto) ? Number(texto) : -1;
			filtros.push(`(k.CODIGO = :numero OR f.NOME_FANTASIA LIKE :texto OR f.RAZAO_SOCIAL LIKE :texto OR k.NUMERO LIKE :texto)`);
		}
		const onde = `${filtros.join(' AND ')}${await orcRegras.visibilidade(req, 'k')}`;
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
		const de = `${PRI()}.cad_comp k LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = k.FORNECEDOR`;
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${de} WHERE ${onde}`, valores);
		const linhas = await consultar(`
			SELECT k.CODIGO codigo, k.SITUACAO situacao, k.FORNECEDOR fornecedor, ${nomeForn('f')} fornecedor_nome, TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) uf,
			       DATE_FORMAT(k.DATA_CADASTRO, '%Y-%m-%d') data, IF(k.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(k.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
			       IF(k.DATA_RECEB > '1900-01-01', DATE_FORMAT(k.DATA_RECEB, '%Y-%m-%d'), NULL) previsao_entrega, NULLIF(TRIM(k.NUMERO), '') numero_fornecedor,
			       ${servico
		? `(SELECT SUM(i.QUANTIDADE) FROM ${PRI()}.ser_comp i WHERE i.ORDEM = k.CODIGO AND i.SERVICO = :item)`
		: `(SELECT SUM(i.QUANTIDADE) FROM ${PRI()}.pro_comp i WHERE i.ORDEM = k.CODIGO AND i.PRODUTO = :item)`} quantidade,
			       ${servico ? 'NULL' : `(SELECT TRIM(i.UNIDADE) FROM ${PRI()}.pro_comp i WHERE i.ORDEM = k.CODIGO AND i.PRODUTO = :item ORDER BY i.SEQUENCIA LIMIT 1)`} unidade,
			       (SELECT COUNT(*) FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.ORCAMENTO = k.CODIGO) vinculadas
			  FROM ${de}
			 WHERE ${onde}
			 ORDER BY k.CODIGO DESC
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });
		res.json({
			total: n(total),
			solicitacao: { chave: s.chave, numero: s.numero, filial: s.filial, item, descricao: s.descricao },
			data: linhas.map((l) => {
				const pedido = situacaoCalc.ehPedido(l.situacao, l.data_pedido);
				return {
					...l, codigo: n(l.codigo), pedido, tipo_nome: pedido ? 'Pedido' : 'Orçamento',
					situacao_nome: situacaoCalc.SITUACOES_COMPRA[l.situacao] || l.situacao,
					quantidade: l.quantidade === null ? null : n(l.quantidade), vinculadas: n(l.vinculadas),
				};
			}),
		});
	} catch (erro) {
		if (erro instanceof ErroVinculo) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao buscar orçamentos para vincular a solicitação:', erro);
		res.status(500).json({ message: 'Erro ao buscar os orçamentos e pedidos.' });
	}
}

/** POST /solicitacoes_compra/vinculo — { chave: 'P-12' | 'S-3', orcamento } (343.03). */
async function vincular(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'vincular solicitações de compra a orçamentos ou pedidos'))) return;
		await estrutura.garantir();
		const orcamento = n(req.body && req.body.orcamento);
		if (!orcamento) return res.status(422).json({ message: 'Escolha o orçamento ou pedido.', erros: ['Escolha o orçamento ou pedido.'] });
		let s = null;
		let k = null;
		let retrabalho = null;
		await db_principal.transaction(async (transaction) => {
			s = await solicitacaoDaChave(req, req.body && req.body.chave, transaction);
			if (!s) throw new ErroVinculo(404, 'Solicitação de compra não encontrada.');
			k = await compraParaVincular(req, orcamento, s, transaction);
			const motivo = situacaoCalc.bloqueioVincular(s, k);
			if (motivo) throw new ErroVinculo(409, `A solicitação ${s.numero} não pode ser vinculada: ${motivo}.`);
			const tipo = s.tipo === 'S' ? 'S' : 'P';
			await executar(`INSERT INTO ${PRI()}.solic_compra_vinculo (TIPO, SOLICITACAO, ORCAMENTO, SEQUENCIA, ORIGEM, CRIADO_POR, CRIADO_EM)
				VALUES (:tipo, :codigo, :orcamento, :sequencia, 'M', :usuario, NOW())
				ON DUPLICATE KEY UPDATE ORCAMENTO = VALUES(ORCAMENTO), SEQUENCIA = VALUES(SEQUENCIA), ORIGEM = 'M', CRIADO_POR = VALUES(CRIADO_POR), CRIADO_EM = NOW()`,
			{ tipo, codigo: s.codigo, orcamento, sequencia: k.sequencia, usuario: n(req.userId) }, transaction);
			// Como a cotação faz ao gerar o orçamento (decisão 3): gravada como atendida, para o desktop não oferecê-la de novo
			if (tipo === 'S') {
				await executar(`UPDATE ${PRI()}.solic_servico SET SITUACAO = 'A', ALTERADO_POR = :usuario, ALTERADO_EM = NOW() WHERE CODIGO = :codigo`,
					{ usuario: n(req.userId), codigo: s.codigo }, transaction);
			} else {
				await executar(`UPDATE ${PRI()}.solic_compra SET SITUACAO = 'A' WHERE CODIGO = :codigo`, { codigo: s.codigo }, transaction);
			}
			// O orçamento/pedido sem retrabalho recebe o da solicitação
			retrabalho = await require('../../services/ppcp/retrabalho_vinculos').propagarParaOrcamento(orcamento, [s], transaction);
		});
		if (retrabalho) {
			await auditoria.registrar(req, { ...require('./orcamento_compra').inclusao.LOG, registroId: orcamento, acao: 'A', descricao: `retrabalho da solicitação ${s.numero}`,
				antes: { retrabalho: '' }, depois: { retrabalho: retrabalho.texto } });
		}
		await avisarEntrada(req, [s], { numero: orcamento, pedido: k.pedido, descricao: `vinculada ao ${rotuloCompra(k.pedido)} ${orcamento}` });
		res.json({ message: `Solicitação ${s.numero} vinculada ao ${rotuloCompra(k.pedido)} ${orcamento}: agora está em compra.`, chave: s.chave, orcamento });
	} catch (erro) {
		responder(res, erro, 'Vincular a solicitação');
	}
}

/** POST /solicitacoes_compra/vinculo/desvincular — { chave } (343.03): tira o vínculo direto e volta para aguardando. */
async function desvincular(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'desvincular solicitações de compra de orçamentos ou pedidos'))) return;
		await estrutura.garantir();
		let s = null;
		let vinculo = null;
		await db_principal.transaction(async (transaction) => {
			s = await solicitacaoDaChave(req, req.body && req.body.chave, transaction);
			if (!s) throw new ErroVinculo(404, 'Solicitação de compra não encontrada.');
			const tipo = s.tipo === 'S' ? 'S' : 'P';
			[vinculo] = await consultar(`SELECT ORCAMENTO orcamento FROM ${PRI()}.solic_compra_vinculo WHERE TIPO = :tipo AND SOLICITACAO = :codigo FOR UPDATE`,
				{ tipo, codigo: s.codigo }, transaction);
			if (!vinculo) throw new ErroVinculo(409, `A solicitação ${s.numero} não está vinculada direto a um orçamento ou pedido (o vínculo pela cotação se desfaz cancelando o orçamento ou o pedido).`);
			if (s.situacao_calculada === 'A' && s.atendimento && s.atendimento.por_nota) {
				throw new ErroVinculo(409, `A solicitação ${s.numero} já foi atendida pela nota ${s.atendimento.nota || ''} e não pode ser desvinculada.`);
			}
			await executar(`DELETE FROM ${PRI()}.solic_compra_vinculo WHERE TIPO = :tipo AND SOLICITACAO = :codigo`, { tipo, codigo: s.codigo }, transaction);
			if (s.situacao !== 'R') {
				if (tipo === 'S') {
					await executar(`UPDATE ${PRI()}.solic_servico SET SITUACAO = 'W', ALTERADO_POR = :usuario, ALTERADO_EM = NOW() WHERE CODIGO = :codigo`,
						{ usuario: n(req.userId), codigo: s.codigo }, transaction);
				} else {
					await executar(`UPDATE ${PRI()}.solic_compra SET SITUACAO = 'W' WHERE CODIGO = :codigo`, { codigo: s.codigo }, transaction);
				}
			}
		});
		const numero = n(vinculo.orcamento);
		const pedido = s.compra ? s.compra.tipo === 'P' : false;
		await auditoria.registrar(req, {
			...LOG_DE(s), registroId: s.codigo, acao: 'A', descricao: `desvinculada do ${rotuloCompra(pedido)} ${numero}`,
			antes: { situacao: `${s.situacao_calculada_nome} (${rotuloCompra(pedido)} ${numero})` }, depois: { situacao: situacaoCalc.SITUACOES.W },
		}).catch((e) => console.error('Auditoria da solicitação de compra:', e.message));
		await enviar(situacaoCalc.avisos([s], 'voltou', { usuario: n(req.userId), numero, pedido, motivo: 'desvinculado' }));
		res.json({ message: `Solicitação ${s.numero} desvinculada do ${rotuloCompra(pedido)} ${numero}: voltou para aguardando.`, chave: s.chave });
	} catch (erro) {
		responder(res, erro, 'Desvincular a solicitação');
	}
}

/**
 * Solicitações ligadas ao orçamento/pedido (vínculo direto, cotação ou LIG_ID_ORCAMENTO do serviço) cujo orçamento atual
 * é este, sem as rejeitadas. Usado ao reprovar/cancelar pela web (dentro da transação).
 */
async function ligadasAoOrcamento(orcamento, transaction) {
	await estrutura.garantir();
	const produtos = await consultar(`
		SELECT DISTINCT s.CODIGO c FROM ${PRI()}.solic_compra s
		 WHERE s.SITUACAO <> 'R' AND (
		       s.CODIGO IN (SELECT vk.SOLICITACAO FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.TIPO = 'P' AND vk.ORCAMENTO = :orcamento)
		    OR s.CODIGO IN (SELECT pc.LIG_ID_SOLICITACAO FROM ${PRI()}.for_cota fc
		         JOIN ${PRI()}.valor_cota vc ON vc.COTACAO = fc.COTACAO AND vc.FORNECEDOR = fc.FORNECEDOR AND vc.PROD_SERV = 'P' AND vc.MARCADO = 'S'
		         JOIN ${PRI()}.pro_cota pc ON pc.COTACAO = vc.COTACAO AND pc.PRODUTO = vc.COD_PROD_SERV
		        WHERE fc.ORCAMENTO = :orcamento AND pc.LIG_ID_SOLICITACAO > 0)
		    OR (s.LIG_ID_COTACAO > 0 AND (s.LIG_ID_COTACAO, s.PRODUTO) IN (SELECT vc.COTACAO, vc.COD_PROD_SERV FROM ${PRI()}.for_cota fc
		         JOIN ${PRI()}.valor_cota vc ON vc.COTACAO = fc.COTACAO AND vc.FORNECEDOR = fc.FORNECEDOR AND vc.PROD_SERV = 'P' AND vc.MARCADO = 'S'
		        WHERE fc.ORCAMENTO = :orcamento)))`, { orcamento }, transaction);
	const servicos = await consultar(`
		SELECT ss.CODIGO c FROM ${PRI()}.solic_servico ss
		 WHERE ss.SITUACAO <> 'R' AND (ss.LIG_ID_ORCAMENTO = :orcamento
		    OR ss.CODIGO IN (SELECT vk.SOLICITACAO FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.TIPO = 'S' AND vk.ORCAMENTO = :orcamento))`, { orcamento }, transaction);
	const [cp, cs] = await Promise.all([
		produtos.length ? c.carregarVarias(produtos.map((x) => x.c), { transaction, travar: true }) : [],
		servicos.length ? sv.carregarVarias(servicos.map((x) => x.c), { transaction, travar: true }) : [],
	]);
	const lista = await c.comCalculo([...cp, ...cs], transaction);
	return lista.filter((s) => s.compra && Number(s.compra.numero) === Number(orcamento));
}

/**
 * Reprovar/cancelar o orçamento ou pedido pela web (dentro da transação, depois de gravar a situação dele): as solicitações
 * ligadas voltam para aguardando na hora (decisão 5) — W, sem vínculo direto, LIG_ID_COTACAO = 0, item da cotação solto
 * (pro_cota.LIG_ID_SOLICITACAO = 0) e, no serviço, LIG_ID_ORCAMENTO = 0. Devolve a lista para depoisDeDevolver().
 */
async function devolverDoOrcamento(orcamento, transaction) {
	const lista = await ligadasAoOrcamento(orcamento, transaction);
	for (const s of lista) {
		if (s.tipo === 'S') {
			await executar(`UPDATE ${PRI()}.solic_servico SET SITUACAO = 'W', LIG_ID_COTACAO = 0, LIG_ID_ORCAMENTO = 0, ALTERADO_EM = NOW() WHERE CODIGO = :codigo`, { codigo: s.codigo }, transaction);
		} else {
			await executar(`UPDATE ${PRI()}.solic_compra SET SITUACAO = 'W', LIG_ID_COTACAO = 0 WHERE CODIGO = :codigo`, { codigo: s.codigo }, transaction);
			await executar(`UPDATE ${PRI()}.pro_cota SET LIG_ID_SOLICITACAO = 0 WHERE LIG_ID_SOLICITACAO = :codigo`, { codigo: s.codigo }, transaction);
		}
		await executar(`DELETE FROM ${PRI()}.solic_compra_vinculo WHERE TIPO = :tipo AND SOLICITACAO = :codigo`, { tipo: s.tipo === 'S' ? 'S' : 'P', codigo: s.codigo }, transaction);
	}
	return lista;
}

/** Depois de devolver (fora da transação): auditoria de cada solicitação e o aviso "voltou para aguardando". */
async function depoisDeDevolver(req, lista, { orcamento, pedido = false, motivo = 'cancelado' } = {}) {
	if (!lista || !lista.length) return;
	const rotulo = rotuloCompra(pedido);
	const porque = motivo === 'reprovado' ? `orçamento ${orcamento} reprovado` : `${rotulo} ${orcamento} cancelado`;
	for (const s of lista) {
		await auditoria.registrar(req, {
			...LOG_DE(s), registroId: s.codigo, acao: 'A', descricao: `voltou para aguardando: ${porque}`,
			antes: { situacao: `${s.situacao_calculada_nome} (${rotulo} ${orcamento})` }, depois: { situacao: situacaoCalc.SITUACOES.W },
		}).catch((e) => console.error('Auditoria da solicitação de compra:', e.message));
	}
	await enviar(situacaoCalc.avisos(lista, 'voltou', { usuario: n(req.userId), numero: orcamento, pedido, motivo, porque }));
}

/**
 * Necessidade de compra: o orçamento gerado para os produtos liga (vínculo direto, origem N) as solicitações aguardando
 * desses produtos na mesma empresa, das empresas liberadas, que não estão em cotação nem em outro orçamento. Dentro da
 * transação; devolve a lista para avisarEntrada().
 */
async function vincularPelaNecessidade(req, { orcamento, filial, produtos }, transaction) {
	const lista = [...new Set((produtos || []).map(n).filter(Boolean))];
	if (!orcamento || !lista.length) return [];
	await estrutura.garantir();
	const candidatas = await consultar(`
		SELECT s.CODIGO c FROM ${PRI()}.solic_compra s
		 WHERE s.SITUACAO = 'W' AND s.FILIAL = :filial AND s.PRODUTO IN (:lista) AND COALESCE(s.LIG_ID_COTACAO, 0) = 0
		   AND NOT EXISTS (SELECT 1 FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.TIPO = 'P' AND vk.SOLICITACAO = s.CODIGO)
		   AND NOT EXISTS (SELECT 1 FROM ${PRI()}.pro_cota pc JOIN ${PRI()}.cad_cota cc ON cc.CODIGO = pc.COTACAO AND cc.SITUACAO = 'EA'
		                    WHERE pc.LIG_ID_SOLICITACAO = s.CODIGO)${await filiais.condicao(req, 's.FILIAL')}
		 FOR UPDATE`, { filial: n(filial), lista }, transaction);
	if (!candidatas.length) return [];
	const carregadas = await c.comCalculo(await c.carregarVarias(candidatas.map((x) => x.c), { transaction }), transaction);
	const livres = carregadas.filter((s) => s.situacao_calculada === 'W');
	for (const s of livres) {
		const [seq] = await consultar(`SELECT MIN(SEQUENCIA) q FROM ${PRI()}.pro_comp WHERE ORDEM = :orcamento AND PRODUTO = :produto`, { orcamento, produto: s.produto }, transaction);
		await executar(`INSERT INTO ${PRI()}.solic_compra_vinculo (TIPO, SOLICITACAO, ORCAMENTO, SEQUENCIA, ORIGEM, CRIADO_POR, CRIADO_EM)
			VALUES ('P', :codigo, :orcamento, :sequencia, 'N', :usuario, NOW())
			ON DUPLICATE KEY UPDATE ORCAMENTO = VALUES(ORCAMENTO), SEQUENCIA = VALUES(SEQUENCIA), ORIGEM = 'N', CRIADO_POR = VALUES(CRIADO_POR), CRIADO_EM = NOW()`,
		{ codigo: s.codigo, orcamento, sequencia: n(seq && seq.q), usuario: n(req.userId) }, transaction);
		await executar(`UPDATE ${PRI()}.solic_compra SET SITUACAO = 'A' WHERE CODIGO = :codigo`, { codigo: s.codigo }, transaction);
	}
	return livres;
}

module.exports = {
	candidatas, vincular, desvincular,
	devolverDoOrcamento, depoisDeDevolver, vincularPelaNecessidade, avisarEntrada, ligadasAoOrcamento,
};
