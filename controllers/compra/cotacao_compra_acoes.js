const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const calculo = require('../../services/compras/cotacao_compra');
const linkCalc = require('../../services/compras/cotacao_link');
const orcamentoCompra = require('./orcamento_compra');
const { interno: c } = require('./cotacao_compra');
const solicitacoesAcoes = require('./solicitacao_compra_acoes');
const semCadastro = require('./cotacao_sem_cadastro');
const semCadastroRegras = require('../../services/compras/item_sem_cadastro');

/*
 * Compras > Cotações: prévia, respostas digitadas pelo comprador, escolha dos vencedores (mapa comparativo),
 * geração dos orçamentos de compra, reabrir, cancelar, duplicar e excluir. As ações do menu de contexto da consulta
 * do desktop (VENDAS/Cotacao.pas): Reabrir cotação (029.03), Gerar orçamento a partir desta cotação e Gerar
 * orçamento para este fornecedor (aqui com 029.03 + 027.02, que o desktop não conferia).
 *
 * Geração dos orçamentos: um orçamento em aberto por fornecedor vencedor, pelo mesmo caminho do cadastro de
 * orçamentos (orcamento_compra.inclusao: validações, parâmetros da empresa, aprovação automática e totais), com o preço
 * e o desconto cotados, frete, previsão de entrega e as parcelas pelos prazos informados (ou 1 parcela no tipo de
 * recebimento padrão da empresa, como o desktop). Corrige os defeitos do desktop: o número do orçamento vem do INSERT
 * (não do "último do fornecedor no dia"), o desconto cotado é respeitado e só o vencedor sem preço bloqueia a geração.
 */

const P = () => bancoEmpresa.prefixo();
const { consultar, executar, numero, agora, dataBr, dataHoraBr, moedaBr, qtdBr } = c;

const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const naoEncontrada = (res) => res.status(404).json({ message: 'Cotação de compra não encontrada.' });

async function lerVisivel(req, codigo, opcoes = {}) {
	return c.carregar(codigo, { visivel: await c.visibilidade(req, 'c'), ...opcoes });
}

/* ---------- Prévia ---------- */

/** GET /cotacoes_compra/:id/resumo — dados da prévia da listagem. */
async function resumo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const k = await lerVisivel(req, codigoDe(req));
		if (!k) return naoEncontrada(res);
		const m = k.mapa;
		res.json({
			codigo: k.codigo, situacao: k.situacao, situacao_nome: k.situacao_nome, filial: k.filial, empresa: k.empresa,
			data_cadastro: k.data_cadastro, prazo_resposta: k.prazo_resposta, comprador: k.comprador_codigo ? { codigo: k.comprador_codigo, nome: k.comprador_nome } : null,
			setor: k.setor_nome || null, centro_custo: k.centro_custo_nome || null, observacoes: k.observacoes, mensagem_fornecedor: k.mensagem_fornecedor,
			criado_por: k.criado_por_nome || null, cancelada_em: k.cancelada_em, motivo_cancelamento: k.motivo_cancelamento || '', origem_cotacao: k.origem_cotacao || 0,
			total_itens: k.itens.length, total_servicos: k.servicos.length, total_sem_cadastro: k.pendentes_cadastro || 0,
			itens_sem_cadastro: m.itens.filter((i) => i.sem_cadastro).slice(0, 8).map((i) => ({
				id: i.sem_cadastro, tipo: i.tipo, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, cotacoes: i.cotacoes, menor_custo: i.menor_custo,
				vencedor: i.vencedor ? (k.fornecedores.find((f) => f.fornecedor === i.vencedor) || {}).nome : null, solicitacoes: i.solicitacoes || [],
			})),
			itens: m.itens.filter((i) => i.tipo !== 'S' && !i.sem_cadastro).slice(0, 8).map((i) => ({
				produto: i.produto, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, cotacoes: i.cotacoes, menor_custo: i.menor_custo,
				vencedor: i.vencedor ? (k.fornecedores.find((f) => f.fornecedor === i.vencedor) || {}).nome : null, solicitacao: i.solicitacao,
			})),
			servicos: m.itens.filter((i) => i.tipo === 'S' && !i.sem_cadastro).slice(0, 8).map((i) => ({
				servico: i.servico, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, cotacoes: i.cotacoes, menor_custo: i.menor_custo,
				vencedor: i.vencedor ? (k.fornecedores.find((f) => f.fornecedor === i.vencedor) || {}).nome : null, solicitacoes: i.solicitacoes || [],
			})),
			fornecedores: k.fornecedores.map((f) => {
				const r = m.fornecedores.find((x) => x.fornecedor === f.fornecedor) || {};
				return {
					fornecedor: f.fornecedor, nome: f.nome, cidade: f.cidade, uf: f.uf, email: f.email, celular: f.celular, telefone: f.telefone,
					situacao: f.resposta.situacao, situacao_nome: f.resposta.situacao_nome, respondeu: f.respondeu, respondido_em: f.resposta.respondido_em,
					itens_cotados: r.itens_cotados || 0, total_cotado: r.total_cotado || 0, itens_vencedor: r.itens_vencedor || 0, total_vencedor: r.total_vencedor || 0,
					orcamento: f.orcamento,
				};
			}),
			totais: { menor: m.total_menor, escolhido: m.total_escolhido, itens_sem_cotacao: m.itens_sem_cotacao, itens_sem_vencedor: m.itens_sem_vencedor },
			orcamentos: k.orcamentos,
			tipo_recebimento_padrao: (await c.regrasDaEmpresa(k.filial)).tipo_recebimento_padrao || null,
			permissoes: await c.permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro na prévia da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar a prévia da cotação.' });
	}
}

/* ---------- Respostas digitadas pelo comprador ---------- */

const TIPOS_FRETE = { '': 'Não informado', C: 'CIF (por conta do fornecedor)', F: 'FOB (por conta do comprador)' };

function descreverOferta(o) {
	if (!o) return '';
	if (o.disponivel === 'N') return 'não tem o item';
	if (!numero(o.preco)) return '';
	return [moedaBr(o.preco), numero(o.desconto) ? `desc. ${moedaBr(o.desconto)}/un` : '', numero(o.perc_ipi) ? `IPI ${qtdBr(o.perc_ipi)}%` : '',
		numero(o.prazo_entrega_dias) ? `${o.prazo_entrega_dias} dias` : '', o.marca ? `marca ${o.marca}` : '', o.codigo_fornecedor ? `cód. ${o.codigo_fornecedor}` : '']
		.filter(Boolean).join(' · ');
}

function descreverGeral(r) {
	return {
		contato_nome: r.contato_nome || '', contato_telefone: r.contato_telefone || '', contato_email: r.contato_email || '',
		prazos_dias: r.prazos_dias || '', condicao_pagamento: r.condicao_pagamento || '',
		tipo_frete: TIPOS_FRETE[r.tipo_frete || ''] || '', valor_frete: numero(r.valor_frete) ? moedaBr(r.valor_frete) : '',
		validade_proposta: dataBr(r.validade_proposta), prazo_entrega_dias: numero(r.prazo_entrega_dias) ? `${r.prazo_entrega_dias} dias` : '',
		observacao: r.observacao || '', recusa: r.situacao === 'D' ? `Recusou${r.motivo_recusa ? `: ${r.motivo_recusa}` : ''}` : '',
	};
}
const ROTULOS_GERAL = {
	contato_nome: 'Contato', contato_telefone: 'Telefone do contato', contato_email: 'E-mail do contato', prazos_dias: 'Prazos de pagamento (dias)', condicao_pagamento: 'Condição de pagamento', tipo_frete: 'Frete',
	valor_frete: 'Valor do frete', validade_proposta: 'Validade da proposta', prazo_entrega_dias: 'Prazo de entrega', observacao: 'Observação do fornecedor',
	recusa: 'Recusa',
};

/**
 * Grava a resposta de um fornecedor nas tabelas da web e, com `copiarValorCota`, o preço e o desconto em valor_cota
 * (o que o desktop e o mapa leem). Caminho único da resposta digitada pelo comprador e da enviada pelo fornecedor na
 * página pública (cotacao_publica.js). `resposta` = saída de linkCalc.lerResposta. Opções: situacao, respondidoPor
 * ('C' comprador, 'F' fornecedor), usuario, respondidoEm, copiarValorCota, conferir(transaction) — confere algo mais
 * dentro da transação (ex.: o link continua válido) e lança erro com status para desistir.
 * Contato (telefone/e-mail) null mantém o que já estava gravado.
 */
async function gravarRespostaFornecedor(k, fornecedor, { geral, itens, servicos = [], semCadastro: ofertasSemCadastro = [] }, opcoes) {
	const { situacao, respondidoPor = null, usuario = 0, respondidoEm = null, copiarValorCota = true, conferir = null } = opcoes;
	const p = `${P()}_principal`;
	await db_principal.transaction(async (transaction) => {
		const [trava] = await consultar(`SELECT SITUACAO s FROM ${p}.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo: k.codigo }, transaction);
		if (!trava || trava.s !== 'EA') throw Object.assign(new Error('fechada'), { status: 409 });
		if (conferir) await conferir(transaction);
		await executar(`INSERT INTO ${p}.cotacao_fornecedor_resposta (COTACAO, FORNECEDOR, SITUACAO, RESPONDIDO_EM, RESPONDIDO_POR, RESPONDIDO_USUARIO,
				CONTATO_NOME, CONTATO_TELEFONE, CONTATO_EMAIL, CONDICAO_PAGAMENTO, PRAZOS_DIAS, TIPO_FRETE, VALOR_FRETE, VALIDADE_PROPOSTA, PRAZO_ENTREGA_DIAS,
				OBSERVACAO, MOTIVO_RECUSA, ALTERADO_EM)
			VALUES (:codigo, :fornecedor, :situacao, :respondidoEm, :respondidoPor, :usuario, :contato, COALESCE(:telefone, ''), COALESCE(:email, ''), :condicao,
				:prazos, :tipoFrete, :valorFrete, :validade, :prazoEntrega, :observacao, :motivo, :agora)
			ON DUPLICATE KEY UPDATE SITUACAO = VALUES(SITUACAO), RESPONDIDO_EM = VALUES(RESPONDIDO_EM), RESPONDIDO_POR = VALUES(RESPONDIDO_POR),
				RESPONDIDO_USUARIO = VALUES(RESPONDIDO_USUARIO), CONTATO_NOME = VALUES(CONTATO_NOME), CONTATO_TELEFONE = COALESCE(:telefone, CONTATO_TELEFONE),
				CONTATO_EMAIL = COALESCE(:email, CONTATO_EMAIL), CONDICAO_PAGAMENTO = VALUES(CONDICAO_PAGAMENTO),
				PRAZOS_DIAS = VALUES(PRAZOS_DIAS), TIPO_FRETE = VALUES(TIPO_FRETE), VALOR_FRETE = VALUES(VALOR_FRETE), VALIDADE_PROPOSTA = VALUES(VALIDADE_PROPOSTA),
				PRAZO_ENTREGA_DIAS = VALUES(PRAZO_ENTREGA_DIAS), OBSERVACAO = VALUES(OBSERVACAO), MOTIVO_RECUSA = VALUES(MOTIVO_RECUSA), ALTERADO_EM = VALUES(ALTERADO_EM)`, {
			codigo: k.codigo, fornecedor, situacao, respondidoEm, respondidoPor, usuario,
			contato: geral.contato_nome, telefone: geral.contato_telefone ?? null, email: geral.contato_email ?? null, condicao: geral.condicao_pagamento,
			prazos: geral.prazos_dias, tipoFrete: geral.tipo_frete, valorFrete: geral.valor_frete, validade: geral.validade_proposta || null,
			prazoEntrega: geral.prazo_entrega_dias, observacao: geral.observacao, motivo: geral.motivo_recusa, agora: agora().dataHora,
		}, transaction);
		const seq = k.fornecedores.findIndex((x) => x.fornecedor === fornecedor) + 1;
		for (const i of itens) {
			await executar(`INSERT INTO ${p}.cotacao_resposta_item (COTACAO, FORNECEDOR, PROD_SERV, COD_PROD_SERV, DISPONIVEL, PRECO, DESCONTO, PERC_IPI,
					PRAZO_ENTREGA_DIAS, MARCA, CODIGO_FORNECEDOR, OBSERVACAO, ALTERADO_EM)
				VALUES (:codigo, :fornecedor, 'P', :produto, :disponivel, :preco, :desconto, :ipi, :prazo, :marca, :cod, :obs, :agora)
				ON DUPLICATE KEY UPDATE DISPONIVEL = VALUES(DISPONIVEL), PRECO = VALUES(PRECO), DESCONTO = VALUES(DESCONTO), PERC_IPI = VALUES(PERC_IPI),
					PRAZO_ENTREGA_DIAS = VALUES(PRAZO_ENTREGA_DIAS), MARCA = VALUES(MARCA), CODIGO_FORNECEDOR = VALUES(CODIGO_FORNECEDOR),
					OBSERVACAO = VALUES(OBSERVACAO), ALTERADO_EM = VALUES(ALTERADO_EM)`, {
				codigo: k.codigo, fornecedor, produto: i.produto, disponivel: i.disponivel, preco: i.preco, desconto: i.desconto, ipi: i.perc_ipi,
				prazo: i.prazo_entrega_dias, marca: i.marca, cod: i.codigo_fornecedor, obs: i.observacao, agora: agora().dataHora,
			}, transaction);
			if (!copiarValorCota) continue;
			// Preço e desconto também em valor_cota (o desktop lê dali); sem preço, o item deixa de ser o escolhido
			await executar(`INSERT INTO ${p}.valor_cota (COTACAO, PROD_SERV, COD_PROD_SERV, FORNECEDOR, SEQ_FORN, VALOR, DESCONTO, MARCADO)
				VALUES (:codigo, 'P', :produto, :fornecedor, :seq, :preco, :desconto, 'N')
				ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), DESCONTO = VALUES(DESCONTO), MARCADO = IF(VALUES(VALOR) > 0, MARCADO, 'N')`,
			{ codigo: k.codigo, produto: i.produto, fornecedor, seq, preco: i.preco, desconto: i.desconto }, transaction);
		}
		// Serviços: mesma tabela, PROD_SERV 'S' (o que o CadCotacao.pas lê em valor_cota); prazo = prazo de execução
		for (const i of servicos) {
			await executar(`INSERT INTO ${p}.cotacao_resposta_item (COTACAO, FORNECEDOR, PROD_SERV, COD_PROD_SERV, DISPONIVEL, PRECO, DESCONTO, PERC_IPI,
					PRAZO_ENTREGA_DIAS, MARCA, CODIGO_FORNECEDOR, OBSERVACAO, ALTERADO_EM)
				VALUES (:codigo, :fornecedor, 'S', :servico, :disponivel, :preco, :desconto, 0, :prazo, '', '', :obs, :agora)
				ON DUPLICATE KEY UPDATE DISPONIVEL = VALUES(DISPONIVEL), PRECO = VALUES(PRECO), DESCONTO = VALUES(DESCONTO), PERC_IPI = 0,
					PRAZO_ENTREGA_DIAS = VALUES(PRAZO_ENTREGA_DIAS), OBSERVACAO = VALUES(OBSERVACAO), ALTERADO_EM = VALUES(ALTERADO_EM)`, {
				codigo: k.codigo, fornecedor, servico: i.servico, disponivel: i.disponivel, preco: i.preco, desconto: i.desconto,
				prazo: i.prazo_entrega_dias, obs: i.observacao, agora: agora().dataHora,
			}, transaction);
			if (!copiarValorCota) continue;
			await executar(`INSERT INTO ${p}.valor_cota (COTACAO, PROD_SERV, COD_PROD_SERV, FORNECEDOR, SEQ_FORN, VALOR, DESCONTO, MARCADO)
				VALUES (:codigo, 'S', :servico, :fornecedor, :seq, :preco, :desconto, 'N')
				ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), DESCONTO = VALUES(DESCONTO), MARCADO = IF(VALUES(VALOR) > 0, MARCADO, 'N')`,
			{ codigo: k.codigo, servico: i.servico, fornecedor, seq, preco: i.preco, desconto: i.desconto }, transaction);
		}
		// Itens sem cadastro: só nas tabelas da web (rascunho do fornecedor = fora do mapa, como os outros itens)
		await semCadastro.gravarOfertas(k.codigo, fornecedor, ofertasSemCadastro, { noMapa: copiarValorCota, respondidoPor }, transaction);
	});
}

/** Log da resposta: dados gerais e cada item, como a tela mostra (antes = o que estava gravado em `k`). */
async function registrarLogResposta(req, k, f, { geral, itens, servicos = [], semCadastro: ofertasSemCadastro = [] }, situacao, descricao) {
	const produtos = new Map(k.itens.map((i) => [i.produto, i]));
	const ofertasAntes = new Map(k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.tipo !== 'S').map((o) => [o.produto, o]));
	const rotulos = { ...ROTULOS_GERAL };
	const antes = descreverGeral({ ...f.resposta });
	const depois = descreverGeral({
		...geral, situacao,
		contato_telefone: geral.contato_telefone ?? f.resposta.contato_telefone, contato_email: geral.contato_email ?? f.resposta.contato_email,
	});
	for (const i of itens) {
		const chave = `item_${i.produto}`;
		rotulos[chave] = `${i.produto} - ${(produtos.get(i.produto) || {}).descricao || ''}`;
		antes[chave] = descreverOferta(ofertasAntes.get(i.produto));
		depois[chave] = descreverOferta(i);
	}
	const servicosCotacao = new Map((k.servicos || []).map((x) => [x.servico, x]));
	const servicosAntes = new Map(k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.tipo === 'S').map((o) => [o.servico, o]));
	for (const i of servicos) {
		const chave = `servico_${i.servico}`;
		rotulos[chave] = `Serviço ${i.servico} - ${(servicosCotacao.get(i.servico) || {}).descricao || ''}`;
		antes[chave] = descreverOferta(servicosAntes.get(i.servico));
		depois[chave] = descreverOferta(i);
	}
	const itensSemCadastro = new Map((k.itens_sem_cadastro || []).map((x) => [x.id, x]));
	const semCadastroAntes = new Map(k.ofertas.filter((o) => o.fornecedor === f.fornecedor && o.sem_cadastro).map((o) => [o.sem_cadastro, o]));
	for (const i of ofertasSemCadastro) {
		const chave = `sem_cadastro_${i.id}`;
		rotulos[chave] = `Sem cadastro: ${(itensSemCadastro.get(i.id) || {}).descricao || i.id}`;
		antes[chave] = semCadastroRegras.descreverOferta(semCadastroAntes.get(i.id));
		depois[chave] = semCadastroRegras.descreverOferta(i);
	}
	await auditoria.registrar(req, { ...c.LOG, registroId: k.codigo, acao: 'A', antes, depois, rotulos, descricao });
}

/**
 * PUT /cotacoes_compra/:id/respostas/:fornecedor — o comprador digita a resposta do fornecedor (telefone, PDF recebido):
 * { contato_nome, contato_telefone, contato_email, prazos_dias, condicao_pagamento, tipo_frete (C|F|''), valor_frete,
 *   validade_proposta, prazo_entrega_dias, observacao, recusou, motivo_recusa, itens: [{ produto, preco, desconto, perc_ipi,
 *   prazo_entrega_dias, marca, codigo_fornecedor, observacao, disponivel (S|N) }] }. Grava nas tabelas da web e copia preço
 * e desconto para valor_cota (o que o desktop lê). Exige 029.03; só cotação em aberto e fornecedor sem orçamento gerado.
 */
async function gravarResposta(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'digitar as respostas dos fornecedores'))) return;
		const codigo = codigoDe(req);
		const fornecedor = parseInt(req.params.fornecedor, 10) || 0;
		const k = await lerVisivel(req, codigo);
		if (!k) return naoEncontrada(res);
		if (k.situacao !== 'EA') return res.status(409).json({ message: `A cotação ${codigo} não está em aberto (${k.situacao_nome}). Reabra a cotação para mudar as respostas.` });
		const f = k.fornecedores.find((x) => x.fornecedor === fornecedor);
		if (!f) return res.status(404).json({ message: 'Este fornecedor não está na cotação.' });
		if (f.orcamento > 0) return res.status(409).json({ message: `O fornecedor ${f.nome} já tem o orçamento ${f.orcamento} gerado por esta cotação; as respostas dele não podem mais mudar.` });

		const resposta = linkCalc.lerResposta(req.body, k.itens, { servicos: k.servicos, semCadastro: abertosSemCadastro(k) });
		if (resposta.erros.length) return c.responderErros(res, resposta.erros, `Revise a resposta de ${f.nome}`);
		const { recusou, itens, servicos } = resposta;
		const comPreco = itens.some((i) => i.preco > 0) || servicos.some((i) => i.preco > 0) || resposta.semCadastro.some((i) => i.preco > 0);
		const situacao = recusou ? 'D' : (comPreco ? 'C' : (f.resposta.situacao === 'C' || f.resposta.situacao === 'D' ? 'N' : f.resposta.situacao || 'N'));
		const respondeu = situacao === 'C' || situacao === 'D';
		const usuario = Number(req.userId) || 0;
		await gravarRespostaFornecedor(k, fornecedor, resposta, {
			situacao, respondidoPor: respondeu ? 'C' : null, usuario: respondeu ? usuario : 0, respondidoEm: respondeu ? agora().dataHora : null,
		});
		await registrarLogResposta(req, k, f, resposta, situacao, `resposta de ${fornecedor} - ${f.nome} digitada pelo comprador`);
		res.json({ message: recusou ? `Recusa de ${f.nome} registrada.` : `Resposta de ${f.nome} gravada.`, situacao });
	} catch (erro) {
		if (erro.status === 409) return res.status(409).json({ message: 'A cotação não está mais em aberto.' });
		console.error('Erro ao gravar resposta da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao gravar a resposta do fornecedor. Nada foi gravado.' });
	}
}

/** Itens sem cadastro abertos no formato de lerResposta. */
const abertosSemCadastro = (k) => (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A')
	.map((i) => ({ id: i.id, tipo: i.tipo, descricao: i.descricao, rotulo: `${i.descricao} (sem cadastro)` }));

/**
 * Encerra os links dos fornecedores (todos ou os da lista) dentro da transação: tira o hash, marca LINK_REVOGADO_EM e
 * a situação X — menos para quem já respondeu ou recusou, que mantém C/D para o mapa. Usado ao gerar orçamentos,
 * cancelar e na revogação manual (cotacao_compra_link.js).
 */
async function encerrarLinks(codigo, transaction, fornecedores = null) {
	const p = `${P()}_principal`;
	const lista = fornecedores && fornecedores.length ? ' AND FORNECEDOR IN (:fornecedores)' : '';
	await executar(`UPDATE ${p}.cotacao_fornecedor_resposta SET LINK_REVOGADO_EM = IF(TOKEN_HASH IS NULL, LINK_REVOGADO_EM, :agora), TOKEN_HASH = NULL,
		SITUACAO = IF(SITUACAO IN ('C', 'D', 'R'), SITUACAO, 'X') WHERE COTACAO = :codigo${lista}`,
	{ codigo, fornecedores: fornecedores || [0], agora: agora().dataHora }, transaction);
}

/* ---------- Vencedores (mapa comparativo) ---------- */

/**
 * Grava os vencedores em valor_cota.MARCADO (um por item) e registra o log. `escolhas` = [[chave, fornecedor|null]],
 * chave 'P:<produto>' ou 'S:<servico>' (calculo.chaveDe).
 */
async function gravarVencedores(req, k, escolhas) {
	const p = `${P()}_principal`;
	const nomes = new Map(k.fornecedores.map((f) => [f.fornecedor, f.nome]));
	const antes = {};
	const depois = {};
	const rotulos = {};
	await db_principal.transaction(async (transaction) => {
		const [trava] = await consultar(`SELECT SITUACAO s FROM ${p}.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo: k.codigo }, transaction);
		if (!trava || trava.s !== 'EA') throw Object.assign(new Error('fechada'), { status: 409 });
		for (const [chaveItem, fornecedor] of escolhas) {
			const item = k.mapa.itens.find((i) => i.chave === chaveItem);
			if (item.sem_cadastro) {
				const chave = `sem_cadastro_${item.sem_cadastro}`;
				rotulos[chave] = `Sem cadastro: ${item.descricao}`;
				antes[chave] = item.vencedores.map((x) => nomes.get(x)).join(', ');
				depois[chave] = fornecedor ? nomes.get(fornecedor) : '';
				await semCadastro.gravarVencedor(k.codigo, item.sem_cadastro, fornecedor, transaction);
				continue;
			}
			const tipo = item.tipo === 'S' ? 'S' : 'P';
			const codigoItem = calculo.codigoDe(item);
			const chave = tipo === 'S' ? `servico_${codigoItem}` : `item_${codigoItem}`;
			rotulos[chave] = `${tipo === 'S' ? 'Serviço ' : ''}${codigoItem} - ${item.descricao}`;
			antes[chave] = item.vencedores.map((x) => nomes.get(x)).join(', ');
			depois[chave] = fornecedor ? nomes.get(fornecedor) : '';
			await executar(`UPDATE ${p}.valor_cota SET MARCADO = IF(FORNECEDOR = :fornecedor, 'S', 'N') WHERE COTACAO = :codigo AND PROD_SERV = :tipo AND COD_PROD_SERV = :item`,
				{ codigo: k.codigo, tipo, item: codigoItem, fornecedor: fornecedor || 0 }, transaction);
		}
	});
	await auditoria.registrar(req, { ...c.LOG, registroId: k.codigo, acao: 'A', antes, depois, rotulos, descricao: 'itens escolhidos no mapa comparativo' });
}

/** Confere a cotação para mexer nos vencedores; responde e devolve null se não puder. */
async function cotacaoParaVencedores(req, res) {
	if (!(await c.exigir(req, res, 'alterar', 'escolher os fornecedores dos itens'))) return null;
	const k = await lerVisivel(req, codigoDe(req));
	if (!k) { naoEncontrada(res); return null; }
	if (k.situacao !== 'EA') { res.status(409).json({ message: `A cotação ${k.codigo} não está em aberto (${k.situacao_nome}). Reabra a cotação para mudar os itens escolhidos.` }); return null; }
	return k;
}

/**
 * PUT /cotacoes_compra/:id/vencedores — { vencedores: [{ produto | servico | sem_cadastro (id do item), fornecedor|null }] };
 * só fornecedor que cotou o item.
 */
async function vencedores(req, res) {
	try {
		const k = await cotacaoParaVencedores(req, res);
		if (!k) return;
		const lista = Array.isArray(req.body && req.body.vencedores) ? req.body.vencedores : [];
		const erros = [];
		const escolhas = [];
		for (const v of lista) {
			const servico = parseInt(v && v.servico, 10) || 0;
			const produto = parseInt(v && v.produto, 10) || 0;
			const idSemCadastro = parseInt(v && v.sem_cadastro, 10) || 0;
			const chave = idSemCadastro ? calculo.chaveDe({ sem_cadastro: idSemCadastro }) : (servico ? calculo.chaveDe({ tipo: 'S', servico }) : calculo.chaveDe({ produto }));
			const fornecedor = parseInt(v && v.fornecedor, 10) || 0;
			const item = k.mapa.itens.find((i) => i.chave === chave);
			if (!item) {
				erros.push(idSemCadastro ? `O item sem cadastro ${idSemCadastro} não está mais aberto nesta cotação (já foi cadastrado ou retirado).`
					: (servico ? `O serviço ${servico} não está na cotação.` : `O produto ${produto} não está na cotação.`));
				continue;
			}
			if (fornecedor) {
				const o = item.ofertas[fornecedor];
				const f = k.fornecedores.find((x) => x.fornecedor === fornecedor);
				if (!f) { erros.push(`O fornecedor ${fornecedor} não está na cotação.`); continue; }
				if (!o || !o.cotado) { erros.push(`${f.nome} não informou preço para ${calculo.rotuloDe(item)}.`); continue; }
			}
			escolhas.push([chave, fornecedor || null]);
		}
		if (erros.length) return c.responderErros(res, erros, 'Revise os itens escolhidos');
		if (!escolhas.length) return res.status(422).json({ message: 'Nenhum item informado.' });
		await gravarVencedores(req, k, escolhas);
		res.json({ message: escolhas.length === 1 ? 'Item escolhido.' : `${escolhas.length} itens escolhidos.` });
	} catch (erro) {
		if (erro.status === 409) return res.status(409).json({ message: 'A cotação não está mais em aberto.' });
		console.error('Erro ao gravar os vencedores da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao gravar os itens escolhidos.' });
	}
}

/** POST /cotacoes_compra/:id/marcar_menores — escolhe em cada item o fornecedor de menor preço (como o desktop). */
async function marcarMenores(req, res) {
	try {
		const k = await cotacaoParaVencedores(req, res);
		if (!k) return;
		const menores = calculo.menoresPrecos(k.mapa).filter((m) => m.fornecedor);
		if (!menores.length) return res.status(422).json({ message: 'Nenhum fornecedor informou preço ainda. Digite as respostas antes de marcar os menores preços.' });
		await gravarVencedores(req, k, menores.map((m) => [m.chave, m.fornecedor]));
		const sem = k.mapa.itens.length - menores.length;
		res.json({ message: `Menor preço marcado em ${menores.length} ${menores.length === 1 ? 'item' : 'itens'}${sem ? `; ${sem} sem nenhum preço` : ''}.` });
	} catch (erro) {
		if (erro.status === 409) return res.status(409).json({ message: 'A cotação não está mais em aberto.' });
		console.error('Erro ao marcar os menores preços da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao marcar os menores preços.' });
	}
}

/* ---------- Gerar orçamentos ---------- */

/** Corpo do POST /orcamentos_compra montado a partir da cotação, para o fornecedor e os itens vencedores. */
async function corpoDoOrcamento(k, grupo, tipoRecebimento, unidades) {
	const f = k.fornecedores.find((x) => x.fornecedor === grupo.fornecedor);
	const r = f.resposta;
	const prazoItens = Math.max(0, ...grupo.itens.map((g) => numero(g.oferta.prazo_entrega_dias)));
	const prazoEntrega = numero(r.prazo_entrega_dias) || prazoItens || numero(f.prazo_cadastro);
	const tipoFrete = r.tipo_frete === 'C' || r.tipo_frete === 'F' ? r.tipo_frete : (numero(r.valor_frete) > 0 ? 'F' : 'S');
	const { prazos } = calculo.lerPrazos(r.prazos_dias);
	const obs = [`Orçamento gerado a partir da cotação ${k.codigo} (MaestriaTech).`];
	if (r.condicao_pagamento) obs.push(`Condição de pagamento: ${r.condicao_pagamento}`);
	if (r.validade_proposta) obs.push(`Validade da proposta: ${dataBr(r.validade_proposta)}`);
	if (r.observacao) obs.push(`Observação do fornecedor: ${r.observacao}`);
	const corpo = {
		filial: k.filial, fornecedor: f.fornecedor, comprador: k.comprador_codigo, solicitante: 0, setor: k.setor_codigo, centro_custo: k.centro_custo_codigo,
		status: null, data_recebimento: prazoEntrega ? calculo.somarDias(agora().data, prazoEntrega) : '', contato: String(r.contato_nome || '').slice(0, 20),
		numero_pedido_fornecedor: '', observacoes: obs.join('\n'), tipo_frete: tipoFrete, valor_frete: tipoFrete === 'S' ? 0 : numero(r.valor_frete), outras_despesas: 0,
		forma_pagamento: 0, primeiro_pgto: prazos[0] || 0, intervalo_pgto: prazos.length > 1 ? prazos[1] - prazos[0] : 0, tipo_recebimento: tipoRecebimento,
		// Serviços vão para ser_comp com o preço oferecido (valor_cota.VALOR, como o Cotacao.pas — não o ULT_CUSTO do cadastro,
		// que o CadCotacao.pas usa) em 2 casas; o desconto da oferta é por unidade e ser_comp guarda o total da linha
		servicos: grupo.itens.filter(({ item }) => item.tipo === 'S').map(({ item, oferta }) => ({
			servico: item.servico,
			quantidade: Math.round(numero(item.quantidade) * 100) / 100,
			unitario: Math.round(numero(oferta.preco) * 100) / 100,
			desconto: Math.round(numero(oferta.desconto) * numero(item.quantidade) * 100) / 100,
			aprovado: 'A',
		})),
		itens: grupo.itens.filter(({ item }) => item.tipo !== 'S').map(({ item, oferta }) => ({
			produto: item.produto,
			item_unidade: (unidades.get(item.produto) || 0) || undefined,
			quantidade: item.quantidade,
			unitario: oferta.preco,
			// valor_cota.DESCONTO é por unidade (como o desktop calcula ao gerar pela consulta)
			desconto: Math.round(numero(oferta.desconto) * item.quantidade * 100) / 100,
			complemento: [oferta.marca ? `Marca: ${oferta.marca}` : '', oferta.codigo_fornecedor ? `Cód. no fornecedor: ${oferta.codigo_fornecedor}` : ''].filter(Boolean).join(' · ').slice(0, 255),
		})),
		parcelas: [],
	};
	// Orçamento só de serviços: o frete é rateado nos produtos, então fica sem frete
	if (!corpo.itens.length) { corpo.tipo_frete = 'S'; corpo.valor_frete = 0; }
	return { corpo, prazos };
}

/**
 * POST /cotacoes_compra/:id/gerar_orcamentos — { fornecedores?: [codigos], tipo_recebimento? }. Um orçamento em aberto
 * por fornecedor vencedor (todos, ou só os informados — "Gerar orçamento para este fornecedor"). Tudo ou nada: com
 * qualquer problema, nada é gravado e a resposta 422 lista os problemas. Exige 029.03 e 027.02.
 */
async function gerarOrcamentos(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'gerar orçamentos pela cotação'))) return;
		if (!(await c.exigir(req, res, 'orcamento', 'incluir orçamentos de compra (a geração pela cotação cria orçamentos)'))) return;
		const codigo = codigoDe(req);
		const k = await lerVisivel(req, codigo);
		if (!k) return naoEncontrada(res);
		if (k.situacao !== 'EA') return res.status(409).json({ message: `A cotação ${codigo} não está em aberto (${k.situacao_nome}). Reabra a cotação para gerar orçamentos.` });

		const pedidos = Array.isArray(req.body && req.body.fornecedores) ? req.body.fornecedores.map((x) => parseInt(x, 10)).filter((x) => x > 0) : [];
		const problemas = [];
		if (!k.filial) problemas.push('Escolha a empresa da cotação (Editar) para gerar os orçamentos.');
		if (!k.setor_codigo) problemas.push('Escolha o setor de estoque da cotação (Editar) para gerar os orçamentos.');
		if (!k.comprador_codigo) problemas.push('Escolha o comprador da cotação (Editar) para gerar os orçamentos.');
		const { grupos: todosGrupos, problemas: doMapa, sem_cadastro: semCadastroEscolhidos } = calculo.gruposParaOrcamento(k.mapa, { fornecedores: pedidos });
		// Gerar todos: pula quem já tem orçamento desta cotação; pedido para um fornecedor que já tem: avisa
		const jaGerados = todosGrupos.filter((g) => (k.fornecedores.find((x) => x.fornecedor === g.fornecedor) || {}).orcamento > 0);
		const grupos = todosGrupos.filter((g) => !jaGerados.includes(g));
		problemas.push(...doMapa);
		if (pedidos.length || !grupos.length) {
			for (const g of jaGerados) {
				const f = k.fornecedores.find((x) => x.fornecedor === g.fornecedor);
				problemas.push(`${f.nome} já tem o orçamento ${f.orcamento} gerado por esta cotação.`);
			}
		}
		if (!grupos.length && !problemas.length) {
			return res.status(422).json({ message: pedidos.length
				? 'Nenhum item está escolhido para este fornecedor. Escolha os itens no mapa comparativo antes de gerar.'
				: 'Nenhum item está escolhido. Use "Marcar menores preços" ou escolha o fornecedor de cada item no mapa comparativo.' });
		}
		const regras = await c.regrasDaEmpresa(k.filial);
		const tipoRecebimento = parseInt(req.body && req.body.tipo_recebimento, 10) || regras.tipo_recebimento_padrao;
		if (!tipoRecebimento) problemas.push('Informe o tipo de pagamento das parcelas (o tipo de recebimento padrão da empresa não está configurado em Empresa > Parâmetros).');

		// Unidade de compra: a padrão de entrada (como o desktop)
		const produtos = [...new Set(grupos.flatMap((g) => g.itens.filter((i) => i.item.tipo !== 'S').map((i) => i.item.produto)))];
		const unidades = new Map();
		if (produtos.length) {
			const linhas = await consultar(`SELECT PRODUTO p, ITEM i FROM ${P()}_publico.unid_prod WHERE PRODUTO IN (:produtos) ORDER BY PRODUTO, (PADR_ENT = 'S') DESC, ITEM`, { produtos });
			for (const l of linhas) if (!unidades.has(Number(l.p))) unidades.set(Number(l.p), Number(l.i));
		}

		const preparados = [];
		if (!problemas.length) {
			for (const g of grupos) {
				const { corpo, prazos } = await corpoDoOrcamento(k, g, tipoRecebimento, unidades);
				// 1ª passagem calcula o total (mesma regra do cadastro); a 2ª valida com as parcelas pelos prazos
				const previa = await orcamentoCompra.inclusao.preparar(req, corpo);
				corpo.parcelas = calculo.parcelasPelosPrazos(previa.dados.totalGeral, prazos, agora().data);
				const preparado = await orcamentoCompra.inclusao.preparar(req, corpo);
				problemas.push(...preparado.erros.map((e) => `${g.nome}: ${e}`));
				preparados.push({ grupo: g, preparado });
			}
		}
		if (problemas.length) {
			// Item sem cadastro escolhido: a tela mostra "Cadastrar" / "Associar" em cada um (itens_sem_cadastro)
			if (semCadastroEscolhidos.length) {
				const esc = (e) => String(e).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
				return res.status(422).json({
					message: `Não foi possível gerar os orçamentos:<ul class="text-left mb-0">${problemas.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`,
					erros: problemas, itens_sem_cadastro: semCadastroEscolhidos,
				});
			}
			return c.responderErros(res, problemas, 'Não foi possível gerar os orçamentos');
		}

		const usuario = Number(req.userId) || 0;
		const p = `${P()}_principal`;
		const gerados = [];
		const atendidas = [];
		let situacaoNova = 'EA';
		await db_principal.transaction(async (transaction) => {
			const [trava] = await consultar(`SELECT SITUACAO s FROM ${p}.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!trava || trava.s !== 'EA') throw Object.assign(new Error('fechada'), { status: 409, message: `A cotação ${codigo} não está mais em aberto.` });
			const ja = await consultar(`SELECT FORNECEDOR f, ORCAMENTO o FROM ${p}.for_cota WHERE COTACAO = :codigo AND FORNECEDOR IN (:fs) AND ORCAMENTO > 0`,
				{ codigo, fs: preparados.map((x) => x.grupo.fornecedor) }, transaction);
			if (ja.length) throw Object.assign(new Error('gerado'), { status: 409, message: `Outro usuário acabou de gerar o orçamento ${ja.map((x) => x.o).join(', ')} desta cotação. Atualize a tela.` });
			for (const { grupo, preparado } of preparados) {
				const id = await orcamentoCompra.inclusao.gravar(preparado, usuario, transaction);
				await executar(`UPDATE ${p}.for_cota SET ORCAMENTO = :id, TOTAL = :total WHERE COTACAO = :codigo AND FORNECEDOR = :fornecedor`,
					{ id, total: preparado.dados.totalGeral, codigo, fornecedor: grupo.fornecedor }, transaction);
				const itensGrupo = grupo.itens.filter((i) => i.item.tipo !== 'S').map((i) => i.item.produto);
				const servicosGrupo = grupo.itens.filter((i) => i.item.tipo === 'S').map((i) => i.item.servico);
				// Solicitações dos itens gerados ficam atendidas (como o desktop); o solicitante é avisado depois
				if (itensGrupo.length) {
					atendidas.push(...(await solicitacoesAcoes.aguardandoDaCotacao(codigo, itensGrupo, transaction)).map((s) => ({ ...s, orcamento: id })));
					await executar(`UPDATE ${p}.solic_compra SET SITUACAO = 'A' WHERE LIG_ID_COTACAO = :codigo AND PRODUTO IN (:itens) AND SITUACAO = 'W'`,
						{ codigo, itens: itensGrupo }, transaction);
				}
				// Solicitações de serviço também (o desktop não marca as de serviço; elas são só da web)
				if (servicosGrupo.length) {
					atendidas.push(...(await solicitacoesAcoes.servicosAguardandoDaCotacao(codigo, servicosGrupo, transaction)).map((s) => ({ ...s, orcamento: id })));
					await executar(`UPDATE ${p}.solic_servico SET SITUACAO = 'A', LIG_ID_ORCAMENTO = :id, ALTERADO_POR = :usuario, ALTERADO_EM = NOW()
						WHERE LIG_ID_COTACAO = :codigo AND SERVICO IN (:servicos) AND SITUACAO = 'W'`, { codigo, servicos: servicosGrupo, id, usuario }, transaction);
				}
				// Retrabalho das solicitações atendidas (o mesmo em todas) passa para o orçamento gerado
				const retrabalho = await require('../../services/ppcp/retrabalho_vinculos').propagarParaOrcamento(id,
					atendidas.filter((s) => s.orcamento === id).map((s) => ({ tipo: s.servico !== undefined ? 'S' : 'P', codigo: s.codigo })), transaction);
				if (retrabalho) preparado.log.retrabalho = retrabalho.texto;
				gerados.push({ codigo: id, fornecedor: grupo.fornecedor, nome: grupo.nome, total: preparado.dados.totalGeral, itens: itensGrupo.length, servicos: servicosGrupo.length, preparado });
			}
			// Quem já tem orçamento não responde mais pelo link
			await encerrarLinks(codigo, transaction, gerados.map((g) => g.fornecedor));
			// Aprovada quando todo fornecedor com item escolhido já tem orçamento
			const pendentes = await consultar(`SELECT COUNT(DISTINCT v.FORNECEDOR) n FROM ${p}.valor_cota v JOIN ${p}.for_cota f ON f.COTACAO = v.COTACAO AND f.FORNECEDOR = v.FORNECEDOR
				WHERE v.COTACAO = :codigo AND v.MARCADO = 'S' AND v.VALOR > 0 AND f.ORCAMENTO = 0`, { codigo }, transaction);
			// Item sem cadastro escolhido e ainda aberto também segura a cotação em aberto
			const [semCadastroPendentes] = await consultar(semCadastro.SQL_ESCOLHIDOS_ABERTOS(), { codigo }, transaction);
			if (!Number(pendentes[0].n) && !Number(semCadastroPendentes.n)) {
				situacaoNova = 'AP';
				await executar(`UPDATE ${p}.cad_cota SET SITUACAO = 'AP' WHERE CODIGO = :codigo`, { codigo }, transaction);
				await encerrarLinks(codigo, transaction);
				await executar(`INSERT INTO ${p}.cotacao_complemento (COTACAO, ENCERRADA_EM, ALTERADO_POR, ALTERADO_EM) VALUES (:codigo, :agora, :usuario, :agora)
					ON DUPLICATE KEY UPDATE ENCERRADA_EM = VALUES(ENCERRADA_EM), ALTERADO_POR = VALUES(ALTERADO_POR), ALTERADO_EM = VALUES(ALTERADO_EM)`,
				{ codigo, agora: agora().dataHora, usuario }, transaction);
			}
		});

		await solicitacoesAcoes.atendidasPelaCotacao(req, atendidas, { cotacao: codigo, orcamentos: [...new Set(atendidas.map((s) => s.orcamento))] })
			.catch((e) => console.error('Solicitações atendidas pela cotação:', e.message));
		for (const g of gerados) {
			await auditoria.registrar(req, { ...orcamentoCompra.inclusao.LOG, registroId: g.codigo, acao: 'I', depois: g.preparado.log, descricao: `gerado pela cotação de compra ${codigo}` });
		}
		const antesOrc = k.orcamentos.map((o) => `${o.codigo} (${o.nome})`).join('; ');
		const depoisOrc = [...k.orcamentos.map((o) => `${o.codigo} (${o.nome})`), ...gerados.map((g) => `${g.codigo} (${g.nome})`)].join('; ');
		await auditoria.registrar(req, {
			...c.LOG, registroId: codigo, acao: 'A', descricao: 'orçamentos gerados',
			antes: { situacao: k.situacao_nome, orcamentos: antesOrc }, depois: { situacao: calculo.SITUACOES[situacaoNova], orcamentos: depoisOrc },
		});
		res.status(201).json({
			message: gerados.length === 1 ? `Orçamento ${gerados[0].codigo} gerado para ${gerados[0].nome}.` : `${gerados.length} orçamentos gerados.`,
			situacao: situacaoNova,
			orcamentos: gerados.map(({ preparado, ...g }) => ({ ...g, aprovado_automatico: !!preparado.param.aprovar_automatico })),
		});
	} catch (erro) {
		if (erro.status === 409) return res.status(409).json({ message: erro.message });
		console.error('Erro ao gerar orçamentos pela cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao gerar os orçamentos. Nada foi gravado.' });
	}
}

/* ---------- Reabrir, cancelar, duplicar, excluir ---------- */

/** POST /cotacoes_compra/:id/reabrir — volta para em aberto (aprovada ou cancelada), como o "Reabrir cotação" do desktop (029.03). */
async function reabrir(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'reabrir cotações de compra'))) return;
		const codigo = codigoDe(req);
		const k = await lerVisivel(req, codigo);
		if (!k) return naoEncontrada(res);
		if (k.situacao === 'EA') return res.status(409).json({ message: `A cotação ${codigo} já está em aberto.` });
		const p = `${P()}_principal`;
		await db_principal.transaction(async (transaction) => {
			await executar(`UPDATE ${p}.cad_cota SET SITUACAO = 'EA' WHERE CODIGO = :codigo`, { codigo }, transaction);
			await executar(`UPDATE ${p}.cotacao_complemento SET ENCERRADA_EM = NULL, CANCELADA_EM = NULL, CANCELADA_POR = 0, MOTIVO_CANCELAMENTO = '',
				ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE COTACAO = :codigo`, { codigo, usuario: Number(req.userId) || 0, agora: agora().dataHora }, transaction);
			// Os links continuam encerrados: quem não respondeu volta a "aguardando" e o comprador gera um link novo
			await executar(`UPDATE ${p}.cotacao_fornecedor_resposta SET SITUACAO = 'N' WHERE COTACAO = :codigo AND SITUACAO = 'X'`, { codigo }, transaction);
			// Cancelada: as solicitações dos itens que ainda aguardam e estão livres voltam para esta cotação
			if (k.situacao === 'RE') {
				await executar(`UPDATE ${p}.solic_compra s JOIN ${p}.pro_cota pc ON pc.LIG_ID_SOLICITACAO = s.CODIGO AND pc.COTACAO = :codigo
					SET s.LIG_ID_COTACAO = :codigo WHERE s.SITUACAO = 'W' AND COALESCE(s.LIG_ID_COTACAO, 0) = 0`, { codigo }, transaction);
				// Serviços: as solicitações juntadas em cada serviço (cotacao_servico_complemento.SOLICITACOES)
				const ids = (k.servicos || []).flatMap((x) => x.solicitacoes || []);
				if (ids.length) {
					await executar(`UPDATE ${p}.solic_servico SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ids) AND SITUACAO = 'W' AND LIG_ID_COTACAO = 0`,
						{ codigo, ids }, transaction);
				}
				// Itens sem cadastro abertos: as solicitações juntadas que continuam livres
				await semCadastro.aoReabrir(k, transaction);
			}
		});
		await auditoria.registrar(req, { ...c.LOG, registroId: codigo, acao: 'A', descricao: 'reaberta', antes: { situacao: k.situacao_nome }, depois: { situacao: calculo.SITUACOES.EA } });
		res.json({ message: `Cotação ${codigo} reaberta.${k.orcamentos.length ? ` Os orçamentos já gerados (${k.orcamentos.map((o) => o.codigo).join(', ')}) continuam ligados a ela.` : ''}` });
	} catch (erro) {
		console.error('Erro ao reabrir cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao reabrir a cotação.' });
	}
}

/** POST /cotacoes_compra/:id/cancelar — { motivo } — cancela (RE) a cotação em aberto sem orçamento gerado; encerra os links (029.03). */
async function cancelar(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'cancelar cotações de compra'))) return;
		const codigo = codigoDe(req);
		const k = await lerVisivel(req, codigo);
		if (!k) return naoEncontrada(res);
		if (k.situacao !== 'EA') return res.status(409).json({ message: `Só a cotação em aberto pode ser cancelada (esta está ${k.situacao_nome.toLowerCase()}).` });
		if (k.orcamentos.length) {
			return res.status(409).json({ message: `A cotação ${codigo} já gerou ${k.orcamentos.length === 1 ? 'o orçamento' : 'os orçamentos'} ${k.orcamentos.map((o) => `${o.codigo} (${o.nome})`).join(', ')} e não pode ser cancelada. Cancele ou exclua os orçamentos em Compras > Orçamentos.`, orcamentos: k.orcamentos });
		}
		const motivo = String((req.body && req.body.motivo) || '').trim();
		if (motivo.length > 500) return res.status(422).json({ message: 'Motivo do cancelamento: até 500 caracteres.' });
		const usuario = Number(req.userId) || 0;
		const p = `${P()}_principal`;
		await db_principal.transaction(async (transaction) => {
			await executar(`UPDATE ${p}.cad_cota SET SITUACAO = 'RE' WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { codigo }, transaction);
			await executar(`INSERT INTO ${p}.cotacao_complemento (COTACAO, CANCELADA_EM, CANCELADA_POR, MOTIVO_CANCELAMENTO, ENCERRADA_EM, ALTERADO_POR, ALTERADO_EM)
				VALUES (:codigo, :agora, :usuario, :motivo, :agora, :usuario, :agora)
				ON DUPLICATE KEY UPDATE CANCELADA_EM = VALUES(CANCELADA_EM), CANCELADA_POR = VALUES(CANCELADA_POR), MOTIVO_CANCELAMENTO = VALUES(MOTIVO_CANCELAMENTO),
					ENCERRADA_EM = VALUES(ENCERRADA_EM), ALTERADO_POR = VALUES(ALTERADO_POR), ALTERADO_EM = VALUES(ALTERADO_EM)`,
			{ codigo, agora: agora().dataHora, usuario, motivo }, transaction);
			// As solicitações que aguardavam ficam livres para outra cotação (o item guarda o vínculo para reabrir)
			await executar(`UPDATE ${p}.solic_compra SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W'`, { codigo }, transaction);
			await executar(`UPDATE ${p}.solic_servico SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W'`, { codigo }, transaction);
			await semCadastro.aoCancelar(codigo, transaction);
			await encerrarLinks(codigo, transaction);
		});
		await auditoria.registrar(req, {
			...c.LOG, registroId: codigo, acao: 'A', descricao: 'cancelada',
			antes: { situacao: k.situacao_nome, motivo_cancelamento: '' }, depois: { situacao: calculo.SITUACOES.RE, motivo_cancelamento: motivo },
		});
		res.json({ message: `Cotação ${codigo} cancelada.` });
	} catch (erro) {
		console.error('Erro ao cancelar cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao cancelar a cotação.' });
	}
}

/** POST /cotacoes_compra/:id/duplicar — nova cotação em aberto com os mesmos itens e fornecedores ativos, sem preços (029.02). */
async function duplicar(req, res) {
	try {
		if (!(await c.exigir(req, res, 'novo', 'incluir cotações de compra'))) return;
		const origem = codigoDe(req);
		const k = await lerVisivel(req, origem);
		if (!k) return naoEncontrada(res);
		if (!k.filial || !(await require('../../utils/filiais_usuario').liberada(req, k.filial))) {
			return res.status(422).json({ message: 'Esta cotação não tem empresa liberada para você: duplique uma cotação com empresa ou crie uma nova.' });
		}
		const usuario = Number(req.userId) || 0;
		const regras = await c.regrasDaEmpresa(k.filial);
		const prazo = new Date(Date.now() + regras.prazo_resposta_dias * 86400000);
		const pad = (n) => String(n).padStart(2, '0');
		const dados = {
			filial: k.filial, comprador: usuario || k.comprador_codigo, setor: k.setor_codigo, centro_custo: k.centro_custo_codigo || 0,
			prazo_resposta: `${prazo.getFullYear()}-${pad(prazo.getMonth() + 1)}-${pad(prazo.getDate())} 17:00:00`, mensagem: k.mensagem_fornecedor || '',
			observacoes: k.observacoes || '', origem,
			itens: k.itens.filter((i) => !i.com_grade).map((i) => ({ produto: i.produto, nome: i.descricao, unidade: i.unidade, quantidade: i.quantidade, data_previsao: '', solicitacao: 0 })),
			servicos: (k.servicos || []).filter((x) => x.ativo).map((x) => ({
				servico: x.servico, nome: x.descricao, quantidade: x.quantidade, unidade: x.unidade, escopo: x.escopo, local_execucao: x.local_execucao, data_desejada: '', solicitacoes: [],
			})),
			fornecedores: k.fornecedores.filter((f) => f.ativo).map((f) => ({ fornecedor: f.fornecedor, nome: f.nome })),
			// Itens sem cadastro ainda abertos vão sem as solicitações e sem as ofertas
			itens_sem_cadastro: semCadastro.paraDuplicar(k),
		};
		if (!dados.itens.length && !dados.servicos.length && !dados.itens_sem_cadastro.length) return res.status(422).json({ message: 'A cotação não tem produtos nem serviços para duplicar.' });
		const codigo = await db_principal.transaction(async (transaction) => {
			const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.cad_cota (DATA_CADASTRO, COMPRADOR, CENTRO_CUSTO, FILIAL, SETOR, OBSERVACOES, SITUACAO)
				VALUES (:data, :comprador, :centro, :filial, :setor, :observacoes, 'EA')`,
			{ replacements: { data: agora().data, comprador: dados.comprador, centro: dados.centro_custo, filial: dados.filial, setor: dados.setor, observacoes: dados.observacoes }, transaction, type: QueryTypes.INSERT });
			await c.gravarEstrutura(id, dados, usuario, transaction, { nova: true });
			return id;
		});
		const nova = await c.carregar(codigo);
		await auditoria.registrar(req, { ...c.LOG, registroId: codigo, acao: 'I', depois: c.paraLog(nova), descricao: `duplicada da cotação ${origem}` });
		res.status(201).json({ message: `Cotação ${codigo} criada a partir da ${origem}. Confira o prazo para resposta e as quantidades.`, codigo });
	} catch (erro) {
		console.error('Erro ao duplicar cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao duplicar a cotação. Nada foi gravado.' });
	}
}

/**
 * Exclui as cotações (tudo ou nada): só em aberto ou cancelada e sem orçamento gerado; senão 409 com o que impede.
 * Apaga itens, serviços, fornecedores, valores e as tabelas da web; as solicitações voltam a aguardar, como o desktop.
 */
async function excluirLista(req, res, codigos) {
	if (!(await c.exigir(req, res, 'excluir', 'excluir cotações de compra'))) return;
	const lista = [...new Set(codigos.map((x) => Number(helper.verificarDecodificarPk(x)) || 0).filter((x) => x > 0))].slice(0, 200);
	if (!lista.length) return res.status(422).json({ message: 'Informe as cotações a excluir.' });
	const visivel = await c.visibilidade(req, 'c');
	const cotacoes = [];
	for (const codigo of lista) {
		const k = await c.carregar(codigo, { visivel });
		if (!k) return res.status(404).json({ message: `Cotação de compra ${codigo} não encontrada.` });
		cotacoes.push(k);
	}
	const impedidas = cotacoes.filter((k) => k.orcamentos.length || !['EA', 'RE'].includes(k.situacao)).map((k) => ({
		codigo: k.codigo,
		motivo: k.orcamentos.length ? `gerou ${k.orcamentos.length === 1 ? 'o orçamento' : 'os orçamentos'} ${k.orcamentos.map((o) => o.codigo).join(', ')}` : `está ${k.situacao_nome.toLowerCase()}`,
	}));
	if (impedidas.length) {
		return res.status(409).json({
			message: `Nenhuma cotação foi excluída: ${impedidas.length === 1 ? 'a cotação' : 'as cotações'} abaixo já ${impedidas.length === 1 ? 'tem' : 'têm'} orçamento gerado ou não ${impedidas.length === 1 ? 'está' : 'estão'} em aberto. Desmarque e exclua as demais, ou cancele.<ul class="text-left mb-0">${impedidas.map((x) => `<li>Cotação ${x.codigo}: ${x.motivo}</li>`).join('')}</ul>`,
			impedidas,
		});
	}
	const p = `${P()}_principal`;
	await db_principal.transaction(async (transaction) => {
		const r = { codigos: lista };
		await executar(`DELETE a FROM ${p}.cotacao_link_acesso a JOIN ${p}.cotacao_fornecedor_resposta x ON x.ID = a.RESPOSTA_ID WHERE x.COTACAO IN (:codigos)`, r, transaction);
		for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'cotacao_servico_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
			await executar(`DELETE FROM ${p}.${t} WHERE COTACAO IN (:codigos)`, r, transaction);
		}
		await executar(`UPDATE ${p}.solic_compra SET SITUACAO = 'W', LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO IN (:codigos)`, r, transaction);
		await executar(`UPDATE ${p}.solic_servico SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO IN (:codigos) AND SITUACAO = 'W'`, r, transaction);
		await semCadastro.aoExcluir(lista, transaction);
		await executar(`DELETE FROM ${p}.cad_cota WHERE CODIGO IN (:codigos)`, r, transaction);
	});
	for (const k of cotacoes) await auditoria.registrar(req, { ...c.LOG, registroId: k.codigo, acao: 'E', antes: c.paraLog(k) });
	res.json({ message: lista.length === 1 ? `Cotação ${lista[0]} excluída.` : `${lista.length} cotações excluídas.`, excluidas: lista });
}

/** DELETE /cotacoes_compra/:id */
async function excluir(req, res) {
	try {
		await excluirLista(req, res, [req.params.id]);
	} catch (erro) {
		console.error('Erro ao excluir cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir a cotação. Nada foi excluído.' });
	}
}

/** POST /cotacoes_compra/excluir — { codigos: [..] } (selecionados na grid, tudo ou nada). */
async function excluirVarias(req, res) {
	try {
		await excluirLista(req, res, Array.isArray(req.body && req.body.codigos) ? req.body.codigos : []);
	} catch (erro) {
		console.error('Erro ao excluir cotações de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir as cotações. Nada foi excluído.' });
	}
}

module.exports = {
	resumo, gravarResposta, vencedores, marcarMenores, gerarOrcamentos, reabrir, cancelar, duplicar, excluir, excluirVarias,
	// Usados por cotacao_compra_link.js e cotacao_publica.js
	interno: { gravarRespostaFornecedor, registrarLogResposta, encerrarLinks },
};
