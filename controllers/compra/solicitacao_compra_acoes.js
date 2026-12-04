const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const estoqueUnidades = require('../../services/estoque/unidades');
const regras = require('../../services/compras/solicitacao_compra');
const regrasServico = require('../../services/compras/solicitacao_servico');
const situacaoCalc = require('../../services/compras/solicitacao_situacao');
const c = require('./solicitacao_compra');
const sv = require('./solicitacao_servico');
const sn = require('./solicitacao_sem_cadastro');
const regrasSemCadastro = require('../../services/compras/item_sem_cadastro');

/*
 * Compras > Solicitações de compra: prévia (resumo), mudança de situação em lote (Atender, Rejeitar com motivo,
 * Voltar para aguardando — 343.06), exclusão em lote (343.04), conferência para "Criar cotação com as selecionadas"
 * (029.02) e as notificações ao solicitante. Tudo ou nada: se alguma selecionada não puder, nada é gravado e a
 * resposta 409 lista as que impedem (impedidas: [{ codigo, motivo }]).
 *
 * notificarSituacao() também é usada por cotacao_compra_acoes.js quando a cotação gera o orçamento e marca as
 * solicitações como atendidas.
 *
 * As ações em lote recebem as chaves tipadas da grid ("P-123" produto, "S-12" serviço; número puro = produto) e valem
 * para as duas tabelas (solic_compra e solic_servico), tudo ou nada. Desde 18/11/2026 também "N-12" (produto sem cadastro,
 * solic_compra_sem_cadastro — docs/compras/item_sem_cadastro.md).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const LIMITE_LOTE = 500;

/** Chaves do corpo ({ codigos: ['P-1', 'S-2', 'N-3', 4] }) separadas por tipo: { P: [..], S: [..], N: [..], total }. */
function codigosDoCorpo(req) {
	const r = regrasServico.separarChaves(Array.isArray(req.body && req.body.codigos) ? req.body.codigos : []);
	return { P: r.P, S: r.S, N: r.N, total: r.P.length + r.S.length + r.N.length };
}

const impedimento = (tipo, codigo, motivo) => ({ codigo, tipo, chave: regrasServico.chave(tipo, codigo), numero: regrasServico.numeroExibido(tipo, codigo), motivo });
const ordenarImpedidas = (lista) => lista.sort((a, b) => (a.tipo === b.tipo ? a.codigo - b.codigo : (a.tipo < b.tipo ? -1 : 1)));
const pedidasN = (pedidas) => pedidas.N || [];

/** Carrega as pedidas visíveis (produtos e serviços); as que não aparecem viram impedimento "não encontrada". */
async function carregarPedidas(req, pedidas, transaction) {
	const [produtos, servicos, semCadastro] = await Promise.all([
		pedidas.P.length ? c.carregarVarias(pedidas.P, { visivel: await c.visibilidade(req), transaction, travar: !!transaction }) : [],
		pedidas.S.length ? sv.carregarVarias(pedidas.S, { visivel: await sv.visibilidade(req), transaction, travar: !!transaction }) : [],
		pedidasN(pedidas).length ? sn.carregarVarias(pedidasN(pedidas), { visivel: await sn.visibilidade(req), transaction, travar: !!transaction }) : [],
	]);
	const faltando = [];
	const motivo = 'não encontrada (ou de empresa não liberada para você)';
	const temP = new Set(produtos.map((s) => Number(s.codigo)));
	const temS = new Set(servicos.map((s) => Number(s.codigo)));
	pedidas.P.filter((x) => !temP.has(x)).forEach((x) => faltando.push(impedimento('P', x, motivo)));
	pedidas.S.filter((x) => !temS.has(x)).forEach((x) => faltando.push(impedimento('S', x, motivo)));
	const temN = new Set(semCadastro.map((s) => Number(s.codigo)));
	pedidasN(pedidas).filter((x) => !temN.has(x)).forEach((x) => faltando.push(impedimento('N', x, motivo)));
	// Situação calculada (em compra, atendida pela nota, pedido cancelado...) para as regras das ações
	const lista = await c.comCalculo([...produtos, ...servicos, ...semCadastro], transaction);
	return {
		lista, produtos: lista.filter((x) => x.tipo === 'P'), servicos: lista.filter((x) => x.tipo === 'S'), semCadastro: lista.filter((x) => x.tipo === 'N'), faltando,
	};
}

/**
 * Avisa os solicitantes (sino) que as solicitações foram atendidas ou rejeitadas, sem avisar quem fez a ação.
 * Nunca derruba a gravação: falha só vai para o log.
 */
async function notificarSituacao(lista, situacao, { usuario = 0, origem = '' } = {}) {
	const produtos = (lista || []).filter((s) => s.tipo !== 'S' && s.tipo !== 'N');
	const servicos = (lista || []).filter((s) => s.tipo === 'S');
	const semCadastro = (lista || []).filter((s) => s.tipo === 'N');
	const avisos = [...regras.notificacoes(produtos, situacao, { usuario, origem }), ...regrasServico.notificacoes(servicos, situacao, { usuario, origem }),
		...regrasSemCadastro.notificacoesSituacao(semCadastro, situacao, { usuario, origem })];
	for (const n of avisos) {
		try {
			await notificacao.criar(n.usuario, n.dados);
		} catch (erro) {
			console.error('Notificação da solicitação de compra:', erro.message);
		}
	}
}

/**
 * Para cotacao_compra_acoes.js: solicitações aguardando de uma cotação e produtos (lidas dentro da transação, antes
 * de marcar como atendidas), para depois chamar atendidasPelaCotacao().
 */
async function aguardandoDaCotacao(cotacao, produtos, transaction) {
	if (!cotacao || !produtos || !produtos.length) return [];
	return consultar(`SELECT s.CODIGO codigo, s.SOLICITANTE solicitante, s.PRODUTO produto, TRIM(p.DESCRICAO) descricao, s.FILIAL filial,
		s.QUANTIDADE quantidade, s.SITUACAO situacao
		FROM ${P()}_principal.solic_compra s LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = s.PRODUTO
		WHERE s.LIG_ID_COTACAO = :cotacao AND s.PRODUTO IN (:produtos) AND s.SITUACAO = 'W'`, { cotacao, produtos }, transaction).catch(() => []);
}

/** Para cotacao_compra_acoes.js: solicitações de serviço aguardando de uma cotação e serviços (dentro da transação). */
async function servicosAguardandoDaCotacao(cotacao, servicos, transaction) {
	if (!cotacao || !servicos || !servicos.length) return [];
	const linhas = await consultar(`SELECT ss.CODIGO codigo, ss.SOLICITANTE solicitante, ss.SERVICO servico, TRIM(cs.APLICACAO) descricao, ss.FILIAL filial,
		ss.QUANTIDADE quantidade, ss.SITUACAO situacao
		FROM ${P()}_principal.solic_servico ss LEFT JOIN ${P()}_publico.cad_serv cs ON cs.CODIGO = ss.SERVICO
		WHERE ss.LIG_ID_COTACAO = :cotacao AND ss.SERVICO IN (:servicos) AND ss.SITUACAO = 'W'`, { cotacao, servicos }, transaction).catch(() => []);
	return linhas.map((l) => ({ ...l, tipo: 'S' }));
}

/**
 * Depois que a cotação gerou o orçamento: histórico de cada solicitação ("entrou no orçamento X pela cotação Y") e o aviso
 * "entrou no orçamento X" aos solicitantes, um por orçamento (decisão 4). A gravada continua 'A' (decisão 3: o desktop não
 * oferece a solicitação de novo); a tela mostra "Em compra" pela situação calculada.
 */
async function atendidasPelaCotacao(req, lista, { cotacao } = {}) {
	if (!lista || !lista.length) return;
	const vinculo = require('./solicitacao_compra_vinculo');
	const porOrcamento = new Map();
	for (const s of lista) {
		const k = Number(s.orcamento) || 0;
		if (!porOrcamento.has(k)) porOrcamento.set(k, []);
		porOrcamento.get(k).push({ ...s, tipo: s.tipo === 'S' ? 'S' : 'P', situacao_calculada_nome: regras.SITUACOES.W });
	}
	for (const [orcamento, itens] of porOrcamento) {
		await vinculo.avisarEntrada(req, itens, { numero: orcamento, pedido: false, descricao: `entrou no orçamento ${orcamento} pela cotação ${cotacao}` });
	}
}

/** Motivo que impede a mudança de situação, com a situação calculada (em compra, atendida pela nota). */
function bloqueioDaSituacao(s, nova) {
	if (nova === 'W') return situacaoCalc.bloqueioVoltarAguardando(s);
	const motivo = regras.bloqueioSituacao(s, nova);
	if (motivo) return motivo;
	if (s.situacao_calculada === 'C' && s.compra) return `está em compra no ${s.compra.tipo === 'P' ? 'pedido' : 'orçamento'} ${s.compra.numero}`;
	if (s.situacao_calculada === 'A') return 'já foi atendida pelo faturamento';
	return '';
}

/**
 * Grava "aguardando" (dentro da transação) e desfaz os vínculos com o orçamento/pedido: LIG_ID_COTACAO = 0 e o item da
 * cotação deixa de apontar para a solicitação (pro_cota.LIG_ID_SOLICITACAO = 0, o mesmo que o desktop faz ao excluir a
 * cotação), o vínculo direto sai e, no serviço, LIG_ID_ORCAMENTO = 0. Na cotação em aberto sem orçamento para o item, a
 * solicitação continua ligada a ela (só a situação muda).
 */
async function voltarParaAguardando(lista, usuario, transaction) {
	for (const s of lista) {
		const manterCotacao = !s.compra && s.em_cotacao && s.cotacao_situacao === 'EA';
		if (s.tipo === 'N') {
			await executar(`UPDATE ${P()}_principal.solic_compra_sem_cadastro SET SITUACAO = 'W', MOTIVO_REJEICAO = '', ALTERADO_POR = :usuario, ALTERADO_EM = NOW(),
				LIG_ID_COTACAO = IF(:manter, LIG_ID_COTACAO, 0) WHERE CODIGO = :codigo`, { usuario, manter: manterCotacao ? 1 : 0, codigo: s.codigo }, transaction);
			continue;
		}
		if (s.tipo === 'S') {
			await executar(`UPDATE ${P()}_principal.solic_servico SET SITUACAO = 'W', MOTIVO_REJEICAO = '', ALTERADO_POR = :usuario, ALTERADO_EM = NOW(),
				LIG_ID_COTACAO = IF(:manter, LIG_ID_COTACAO, 0), LIG_ID_ORCAMENTO = 0 WHERE CODIGO = :codigo`,
			{ usuario, manter: manterCotacao ? 1 : 0, codigo: s.codigo }, transaction);
		} else {
			await executar(`UPDATE ${P()}_principal.solic_compra SET SITUACAO = 'W', MOTIVO_REJEICAO = NULL,
				LIG_ID_COTACAO = IF(:manter, LIG_ID_COTACAO, 0) WHERE CODIGO = :codigo`, { manter: manterCotacao ? 1 : 0, codigo: s.codigo }, transaction);
			if (s.compra) await executar(`UPDATE ${P()}_principal.pro_cota SET LIG_ID_SOLICITACAO = 0 WHERE LIG_ID_SOLICITACAO = :codigo`, { codigo: s.codigo }, transaction);
		}
		await executar(`DELETE FROM ${P()}_principal.solic_compra_vinculo WHERE TIPO = :tipo AND SOLICITACAO = :codigo`, { tipo: s.tipo === 'S' ? 'S' : 'P', codigo: s.codigo }, transaction);
	}
}

/** Agrupa as solicitações pelo orçamento/pedido (para um aviso por compra). */
function porCompra(lista) {
	const grupos = new Map();
	for (const s of lista) {
		const k = s.compra.numero;
		if (!grupos.has(k)) {
			const motivo = s.compra.situacao === 'RE' ? 'reprovado' : 'cancelado';
			grupos.set(k, { opcoes: { numero: k, pedido: s.compra.tipo === 'P', motivo, porque: s.aviso_compra || '' }, lista: [] });
		}
		grupos.get(k).lista.push(s);
	}
	return [...grupos.values()];
}

/** Grava os avisos no sino; falha só vai para o log. */
async function enviarAvisos(avisos) {
	for (const n of avisos) {
		try {
			await notificacao.criar(n.usuario, n.dados);
		} catch (erro) {
			console.error('Notificação da solicitação de compra:', erro.message);
		}
	}
}

/**
 * POST /solicitacoes_compra/situacao — { codigos: [..], situacao: 'A' | 'R' | 'W', motivo } — atende, rejeita (motivo
 * obrigatório) ou volta para aguardando (sem cotação ligada). Exige 343.06. Tudo ou nada (409 com as impedidas).
 */
async function situacao(req, res) {
	try {
		if (!(await c.exigir(req, res, 'situacao', 'alterar a situação de solicitações de compra'))) return;
		const nova = String((req.body && req.body.situacao) || '').toUpperCase();
		if (!regras.SITUACOES[nova]) return res.status(422).json({ message: 'Situação inválida.' });
		const pedidas = codigosDoCorpo(req);
		if (!pedidas.total) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
		if (pedidas.total > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
		let motivo = '';
		if (nova === 'R') {
			const m = regras.validarMotivo(req.body && req.body.motivo);
			if (m.erro) return res.status(422).json({ message: m.erro, erros: [m.erro] });
			motivo = m.motivo;
		}

		let antes = [];
		let impedidas = [];
		await db_principal.transaction(async (transaction) => {
			const { lista, faltando } = await carregarPedidas(req, pedidas, transaction);
			impedidas = [...faltando, ...lista.map((s) => impedimento(s.tipo, s.codigo, bloqueioDaSituacao(s, nova))).filter((x) => x.motivo)];
			if (impedidas.length) return;
			antes = lista;
			if (nova === 'W') {
				// Voltar para aguardando (decisão 5): desfaz os vínculos com o orçamento/pedido cancelado, reprovado, baixado sem
				// nota ou excluído; numa cotação ainda em aberto sem orçamento para o item, continua ligada a ela
				await voltarParaAguardando(lista, Number(req.userId) || 0, transaction);
				return;
			}
			if (pedidas.P.length) {
				await executar(`UPDATE ${P()}_principal.solic_compra SET SITUACAO = :nova, MOTIVO_REJEICAO = :motivo WHERE CODIGO IN (:codigos)`,
					{ nova, motivo: nova === 'R' ? c.paraLatin1(motivo) : null, codigos: pedidas.P }, transaction);
			}
			if (pedidas.S.length) {
				await executar(`UPDATE ${P()}_principal.solic_servico SET SITUACAO = :nova, MOTIVO_REJEICAO = :motivo, ALTERADO_POR = :usuario, ALTERADO_EM = NOW()
					WHERE CODIGO IN (:codigos)`,
				{ nova, motivo: nova === 'R' ? motivo : '', usuario: Number(req.userId) || 0, codigos: pedidas.S }, transaction);
			}
			if (pedidasN(pedidas).length) {
				await executar(`UPDATE ${P()}_principal.solic_compra_sem_cadastro SET SITUACAO = :nova, MOTIVO_REJEICAO = :motivo, ALTERADO_POR = :usuario, ALTERADO_EM = NOW()
					WHERE CODIGO IN (:codigos)`,
				{ nova, motivo: nova === 'R' ? motivo : '', usuario: Number(req.userId) || 0, codigos: pedidasN(pedidas) }, transaction);
			}
		});
		const verbo = { A: 'atendida', R: 'rejeitada', W: 'voltou para aguardando' }[nova];
		if (impedidas.length) {
			return res.status(409).json({
				message: `Nenhuma solicitação foi alterada: ${impedidas.length === 1 ? 'uma das marcadas não pode' : `${impedidas.length} das marcadas não podem`} mudar de situação.`,
				impedidas: ordenarImpedidas(impedidas),
			});
		}
		for (const s of antes) {
			const desfeito = nova === 'W' && s.aviso_compra ? ` (${s.aviso_compra})` : '';
			await auditoria.registrar(req, {
				...({ S: sv.LOG, N: sn.LOG }[s.tipo] || c.LOG), registroId: s.codigo, acao: 'A', descricao: `${verbo}${desfeito}`,
				antes: { situacao: s.situacao_calculada_nome || s.situacao_nome, motivo_rejeicao: s.motivo_rejeicao || '' },
				depois: { situacao: regras.SITUACOES[nova], motivo_rejeicao: nova === 'R' ? motivo : '' },
			});
		}
		if (nova === 'W') {
			// Aviso "voltou para aguardando: pedido X cancelado" só quando havia orçamento/pedido desfeito
			for (const grupo of porCompra(antes.filter((s) => s.compra))) {
				await enviarAvisos(situacaoCalc.avisos(grupo.lista, 'voltou', { usuario: Number(req.userId) || 0, ...grupo.opcoes }));
			}
		} else await notificarSituacao(antes.map((s) => ({ ...s, motivo })), nova, { usuario: Number(req.userId) || 0 });
		const qtd = antes.length;
		const plural = { A: 'atendidas', R: 'rejeitadas', W: 'voltaram para aguardando' }[nova];
		res.json({ message: qtd === 1 ? `Solicitação ${antes[0].numero} ${verbo}.` : `${qtd} solicitações ${plural}.`, codigos: antes.map((s) => s.codigo), chaves: antes.map((s) => s.chave) });
	} catch (erro) {
		console.error('Erro ao alterar a situação de solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao alterar a situação. Nada foi gravado.' });
	}
}

/** Motivo que impede a exclusão: em cotação (regras) ou em compra / atendida pelo faturamento (o caminho é rejeitar). */
function bloqueioDaExclusao(s) {
	if (s && s.convertida) return `já virou a solicitação ${s.solicitacao_compra} (produto cadastrado); exclua ou rejeite a solicitação ${s.solicitacao_compra}`;
	const motivo = regras.bloqueioExclusao(s);
	if (motivo) return motivo;
	if (s.situacao_calculada === 'C' && s.compra) return `está em compra no ${s.compra.tipo === 'P' ? 'pedido' : 'orçamento'} ${s.compra.numero}`;
	if (s.situacao_calculada === 'A' && s.atendimento && s.atendimento.por_nota) return 'foi atendida pelo faturamento';
	return '';
}

/** Exclui as solicitações (tudo ou nada); devolve a resposta HTTP. */
async function excluirLista(req, res, pedidas) {
	if (!pedidas.total) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
	if (pedidas.total > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
	let antes = [];
	let impedidas = [];
	let anexos = new Map();
	await db_principal.transaction(async (transaction) => {
		const { lista, faltando } = await carregarPedidas(req, pedidas, transaction);
		impedidas = [...faltando, ...lista.map((s) => impedimento(s.tipo, s.codigo, bloqueioDaExclusao(s))).filter((x) => x.motivo)];
		if (impedidas.length) return;
		antes = lista;
		for (const [tipo, codigos] of [['P', pedidas.P], ['S', pedidas.S]]) {
			if (codigos.length) await executar(`DELETE FROM ${P()}_principal.solic_compra_vinculo WHERE TIPO = :tipo AND SOLICITACAO IN (:codigos)`, { tipo, codigos }, transaction);
		}
		if (pedidas.P.length) await executar(`DELETE FROM ${P()}_principal.solic_compra WHERE CODIGO IN (:codigos)`, { codigos: pedidas.P }, transaction);
		if (pedidas.S.length) {
			anexos = await sv.anexosDe(pedidas.S, transaction);
			await executar(`DELETE FROM ${P()}_principal.solic_servico_anexo WHERE SOLICITACAO IN (:codigos)`, { codigos: pedidas.S }, transaction);
			await executar(`DELETE FROM ${P()}_principal.solic_servico WHERE CODIGO IN (:codigos)`, { codigos: pedidas.S }, transaction);
		}
		if (pedidasN(pedidas).length) {
			const doN = await sn.anexosDe(pedidasN(pedidas), transaction);
			doN.forEach((v, k) => anexos.set(`N${k}`, v));
			await executar(`DELETE FROM ${P()}_principal.compra_sem_cadastro_anexo WHERE ORIGEM = 'S' AND ORIGEM_ID IN (:codigos)`, { codigos: pedidasN(pedidas) }, transaction);
			await executar(`DELETE FROM ${P()}_principal.solic_compra_sem_cadastro WHERE CODIGO IN (:codigos) AND SOLIC_COMPRA = 0`, { codigos: pedidasN(pedidas) }, transaction);
		}
	});
	if (impedidas.length) {
		const uma = pedidas.total === 1;
		return res.status(409).json({
			message: uma ? `A solicitação ${impedidas[0].numero} não pode ser excluída: ${impedidas[0].motivo}.` : `Nenhuma solicitação foi excluída: ${impedidas.length === 1 ? "uma das marcadas não pode" : `${impedidas.length} das marcadas não podem`} ser excluída${impedidas.length === 1 ? "" : "s"}.`,
			impedidas: ordenarImpedidas(impedidas),
		});
	}
	for (const s of antes) {
		if (s.tipo === 'N') await auditoria.registrar(req, { ...sn.LOG, registroId: s.codigo, acao: 'E', antes: regrasSemCadastro.paraLogSolicitacao({ ...s, anexos: anexos.get(`N${s.codigo}`) || [] }) });
		else if (s.tipo === 'S') await auditoria.registrar(req, { ...sv.LOG, registroId: s.codigo, acao: 'E', antes: regrasServico.paraLog({ ...s, anexos: anexos.get(s.codigo) || [] }) });
		else await auditoria.registrar(req, { ...c.LOG, registroId: s.codigo, acao: 'E', antes: regras.paraLog(s) });
	}
	return res.json({ message: antes.length === 1 ? `Solicitação ${antes[0].numero} excluída.` : `${antes.length} solicitações excluídas.` });
}

/** POST /solicitacoes_compra/excluir — { codigos } (343.04). */
async function excluirVarias(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		await excluirLista(req, res, codigosDoCorpo(req));
	} catch (erro) {
		console.error('Erro ao excluir solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir. Nada foi excluído.' });
	}
}

/** DELETE /solicitacoes_compra/:id (343.04). */
async function excluir(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		const codigo = regras.inteiro(req.params.id);
		await excluirLista(req, res, { P: codigo ? [codigo] : [], S: [], N: [], total: codigo ? 1 : 0 });
	} catch (erro) {
		console.error('Erro ao excluir solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir a solicitação.' });
	}
}

/** DELETE /solicitacoes_compra/servico/:id (343.04). */
async function excluirServico(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		const codigo = regras.inteiro(req.params.id);
		await excluirLista(req, res, { P: [], S: codigo ? [codigo] : [], N: [], total: codigo ? 1 : 0 });
	} catch (erro) {
		console.error('Erro ao excluir solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao excluir a solicitação.' });
	}
}

/** DELETE /solicitacoes_compra/sem_cadastro/:id (343.04). */
async function excluirSemCadastro(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		const codigo = regras.inteiro(req.params.id);
		await excluirLista(req, res, { P: [], S: [], N: codigo ? [codigo] : [], total: codigo ? 1 : 0 });
	} catch (erro) {
		console.error('Erro ao excluir solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao excluir a solicitação.' });
	}
}

/**
 * POST /solicitacoes_compra/para_cotacao — { codigos } — confere se as marcadas podem ir para uma cotação nova
 * (aguardando, sem cotação, produto sem grade, todas da mesma empresa). Exige 343.01 e 029.02. 409 com as impedidas.
 */
async function paraCotacao(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		if (!(await c.exigir(req, res, 'cotacao', 'incluir cotações de compra'))) return;
		const pedidas = codigosDoCorpo(req);
		if (!pedidas.total) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
		if (pedidas.total > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
		const { lista: todas, produtos: lista, servicos, semCadastro, faltando } = await carregarPedidas(req, pedidas);
		const grades = lista.length ? await consultar(`SELECT CODIGO c FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:p) AND COALESCE(GRADE, 0) > 0`, { p: lista.map((s) => s.produto) }) : [];
		const comGrade = new Set(grades.map((g) => Number(g.c)));
		const impedidas = [...faltando];
		for (const s of lista) {
			if (s.situacao !== 'W') impedidas.push(impedimento('P', s.codigo, `está ${s.situacao_nome.toLowerCase()}`));
			else if (s.em_cotacao) impedidas.push(impedimento('P', s.codigo, `já está na cotação ${s.cotacao}`));
			else if (comGrade.has(Number(s.produto))) impedidas.push(impedimento('P', s.codigo, 'produto com grade (cotado pelo MaestriaTech desktop)'));
		}
		// Serviço: só aguardando, sem cotação e associado ao cadastro; o mesmo serviço em várias solicitações vira uma
		// linha da cotação (quantidades somadas e escopos juntados)
		for (const s of servicos) {
			const motivo = regrasServico.bloqueioCotacao(s, { semCadastro: true });
			if (motivo) impedidas.push(impedimento('S', s.codigo, motivo));
		}
		// Produto sem cadastro: aguardando, fora de cotação e ainda sem produto; vai como item sem cadastro (um por solicitação;
		// a tela da cotação pode juntar as iguais num item só)
		for (const s of semCadastro) {
			const motivo = s.convertida ? `já virou a solicitação ${s.solicitacao_compra}` : regras.bloqueioSituacao(s, 'A') || (s.em_cotacao ? `já está na cotação ${s.cotacao}` : '');
			if (motivo) impedidas.push(impedimento('N', s.codigo, motivo));
		}
		const empresas = [...new Set(todas.map((s) => Number(s.filial)))];
		if (!impedidas.length && empresas.length > 1) {
			return res.status(409).json({ message: `As marcadas são de ${empresas.length} empresas (${empresas.join(', ')}). Uma cotação é de uma empresa só: marque as solicitações de uma empresa por vez.` });
		}
		// Mesmo produto em duas solicitações: a cotação tem um item por produto (a tela da cotação soma e liga a primeira)
		const porProduto = new Map();
		for (const s of lista) {
			if (porProduto.has(Number(s.produto))) impedidas.push(impedimento('P', s.codigo, `mesmo produto da solicitação ${porProduto.get(Number(s.produto))} (a cotação tem um item por produto; leve uma de cada vez)`));
			else porProduto.set(Number(s.produto), s.codigo);
		}
		if (impedidas.length) {
			return res.status(409).json({ message: 'Algumas das marcadas não podem ir para uma cotação nova.', impedidas: ordenarImpedidas(impedidas) });
		}
		// Itens sem cadastro prontos para o corpo da cotação (itens_sem_cadastro): um por solicitação
		const comoItem = (s, tipo) => regrasSemCadastro.juntar([{
			codigo: s.codigo, tipo, descricao: tipo === 'S' ? s.descricao_livre || s.descricao : s.descricao, unidade: s.unidade, grupo: tipo === 'S' ? 0 : s.grupo,
			especificacao: tipo === 'S' ? s.escopo : s.especificacao, quantidade: s.quantidade, data: tipo === 'S' ? s.data_desejada : s.data_expec_receb,
		}]).item;
		const livres = servicos.filter((s) => !Number(s.servico));
		res.json({
			filial: empresas[0], codigos: lista.map((s) => s.codigo), servicos: servicos.filter((s) => Number(s.servico)).map((s) => s.codigo),
			sem_cadastro: semCadastro.map((s) => s.codigo), servicos_sem_cadastro: livres.map((s) => s.codigo),
			itens_sem_cadastro: [...semCadastro.map((s) => comoItem(s, 'N')), ...livres.map((s) => comoItem(s, 'S'))],
		});
	} catch (erro) {
		console.error('Erro ao conferir solicitações para a cotação:', erro);
		res.status(500).json({ message: 'Erro ao conferir as solicitações.' });
	}
}

/* ---------- Prévia ---------- */

/** Estoque atual e real por setor (empresas liberadas) com a fórmula de Parâmetros, como a aba Estoque do desktop. */
async function estoquePorSetor(req, produto) {
	const { lerFormula, calcularPosicao } = require('./movimentacao_estoque').estoqueReal;
	const setores = await consultar(`
		SELECT DISTINCT st.CODIGO setor, TRIM(st.NOME) nome, st.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		  FROM ${P()}_principal.prod_setor ps
		  JOIN ${P()}_principal.setores st ON st.CODIGO = ps.SETOR AND COALESCE(st.ATIVO, 'S') = 'S'
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = st.FILIAL
		 WHERE ps.PRODUTO = :produto AND ps.LIG_COD_REFERENCIA = 0${await filiais.condicao(req, 'st.FILIAL')}
		 ORDER BY st.FILIAL, st.NOME LIMIT 12`, { produto });
	if (!setores.length) return { setores: [], total_atual: 0, total_real: 0, formula: '' };
	const formula = await lerFormula();
	const linhas = await Promise.all(setores.map(async (s) => {
		const pos = await calcularPosicao({ setores: [s.setor], produto }, formula);
		const p = pos.get(produto) || pos.get(String(produto)) || [...pos.values()][0] || {};
		return { ...s, atual: numero(p.estoque_atual), real: numero(p.estoque_real) };
	}));
	const visiveis = linhas.filter((l) => l.atual || l.real);
	return {
		setores: visiveis,
		total_atual: linhas.reduce((t, l) => t + l.atual, 0),
		total_real: linhas.reduce((t, l) => t + l.real, 0),
		componentes: formula.componentes.filter((x) => x.ativo).map((x) => x.nome),
	};
}

/** GET /solicitacoes_compra/:id/resumo — dados para a prévia da listagem. */
async function resumo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const lida = await c.carregar(req.params.id, { visivel: await c.visibilidade(req) });
		if (!lida) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const [s] = await c.comCalculo([lida]);
		const faturamento = await c.faturamentoDe(req, s);
		const verCusto = await c.pode(req, 'custos');
		const ff = await filiais.condicao(req, 'nf.FILIAL');
		const [estoque, outras, [compra], [produto], cotacao, permissoes, decimais] = await Promise.all([
			estoquePorSetor(req, Number(s.produto)).catch((e) => { console.error('Prévia da solicitação (estoque):', e.message); return null; }),
			consultar(`SELECT s.CODIGO codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, s.QUANTIDADE quantidade, s.FILIAL filial,
				${c.nomeColaborador('v')} solicitante_nome, COALESCE(s.LIG_ID_COTACAO, 0) cotacao
				FROM ${P()}_principal.solic_compra s LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0
				WHERE s.PRODUTO = :produto AND s.SITUACAO = 'W' AND s.CODIGO <> :codigo${await c.visibilidade(req)}
				ORDER BY s.CODIGO DESC LIMIT 10`, { produto: s.produto, codigo: s.codigo }),
			// Quantidade, unidade e unitário na unidade da nota (mvto_produtos guarda a quantidade na unidade base)
			consultar(`SELECT nf.CODIGO nota_codigo, nf.NUMERO_NF numero, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data,
				${estoqueUnidades.sql.colunasItem('m')}, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor
				FROM ${P()}_principal.mvto_produtos m
				JOIN ${P()}_principal.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
				JOIN ${P()}_principal.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C'
				LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR
				WHERE m.PRODUTO = :produto AND m.TIPO = 'F' AND COALESCE(m.CANCELADA, 'N') = 'N' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.CLI_FOR = 'F'${ff}
				ORDER BY m.DATA_MVTO DESC, nf.CODIGO DESC LIMIT 1`, { produto: s.produto }).catch(() => []),
			consultar(`SELECT p.ULT_CUSTO ult_custo, p.ESTOQUE_MIN estoque_min, p.ATIVO ativo,
				(SELECT TRIM(g.NOME) FROM ${P()}_publico.cad_pgru g WHERE g.CODIGO = p.GRUPO AND p.GRUPO > 0) grupo,
				(SELECT TRIM(m.DESCRICAO) FROM ${P()}_publico.cad_pmar m WHERE m.CODIGO = p.MARCA AND p.MARCA > 0) marca
				FROM ${P()}_publico.cad_prod p WHERE p.CODIGO = :produto`, { produto: s.produto }).catch(() => []),
			s.cotacao ? cotacaoLigada(s) : null,
			c.permissoesDoUsuario(req),
			c.decimaisDaEmpresa(s.filial),
		]);
		const aviso = c.mensagemPermissao('ver os custos dos produtos', c.PERMISSAO.custos);
		res.json({
			...s,
			produto_link: require('../../utils/helper.util').verificarCodificarPk(s.produto),
			produto_info: produto ? { grupo: produto.grupo || '', marca: produto.marca || '', estoque_min: numero(produto.estoque_min), ativo: produto.ativo } : null,
			estoque,
			outras_aguardando: outras.map((o) => ({ ...o, quantidade: numero(o.quantidade), cotacao: Number(o.cotacao) || null })),
			ultima_compra: compra ? { ...compra, ...estoqueUnidades.camposItem(compra), unitario: verCusto ? numero(compra.unitario) : null } : null,
			custos: verCusto ? { ultimo_custo: numero(produto && produto.ult_custo) } : { bloqueado: true, mensagem: aviso },
			cotacao_info: cotacao,
			faturamento,
			bloqueio_alteracao: regras.bloqueioAlteracao(s) || null,
			bloqueio_voltar_aguardando: situacaoCalc.bloqueioVoltarAguardando(s) || null,
			bloqueio_exclusao: bloqueioDaExclusao(s) || null,
			permissoes,
			decimais_quantidade: decimais,
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar a prévia da solicitação.' });
	}
}

/** Cotação ligada: situação, quantidade cotada e o orçamento gerado para o produto (fornecedor escolhido). */
async function cotacaoLigada(s) {
	const [k] = await consultar(`SELECT c.CODIGO codigo, c.SITUACAO situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data,
		(SELECT pc.QUANTIDADE FROM ${P()}_principal.pro_cota pc WHERE pc.COTACAO = c.CODIGO AND pc.PRODUTO = :produto LIMIT 1) quantidade
		FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = :cotacao`, { cotacao: s.cotacao, produto: s.produto });
	if (!k) return null;
	const orcamentos = await consultar(`SELECT fc.ORCAMENTO orcamento, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor
		FROM ${P()}_principal.valor_cota v
		JOIN ${P()}_principal.for_cota fc ON fc.COTACAO = v.COTACAO AND fc.FORNECEDOR = v.FORNECEDOR AND fc.ORCAMENTO > 0
		LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = v.FORNECEDOR
		WHERE v.COTACAO = :cotacao AND v.PROD_SERV = 'P' AND v.COD_PROD_SERV = :produto AND v.MARCADO = 'S'`, { cotacao: s.cotacao, produto: s.produto }).catch(() => []);
	const nomes = { EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' };
	return { ...k, quantidade: k.quantidade === null ? null : numero(k.quantidade), situacao_nome: nomes[k.situacao] || k.situacao, orcamentos };
}

module.exports = { situacao, excluir, excluirServico, excluirSemCadastro, excluirVarias, paraCotacao, resumo, notificarSituacao, aguardandoDaCotacao, servicosAguardandoDaCotacao, atendidasPelaCotacao, bloqueioDaExclusao };
