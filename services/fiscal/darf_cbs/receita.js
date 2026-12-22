const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const configuracao = require('../credito_ibscbs/configuracao');
const cliente = require('../credito_ibscbs/cliente');
const licenca = require('../credito_ibscbs/licenca');
const { esperaInicial } = require('../credito_ibscbs/espera');
const { PRI, ErroDarf, exigir } = require('./estrutura');
const regras = require('./regras');
const consulta = require('./consulta');
const titulo = require('./titulo');

/*
 * Pedido do DARF à Receita (assíncrono, como os débitos: tíquete → situação → arquivo) e o que acontece quando ele fica
 * pronto: PDF guardado, título a pagar criado (produção) e, no DARF das notas, o abatimento nos títulos do fornecedor.
 * Gerar DARF e consultar a situação não gastam a cota do dia da Receita.
 */

const LINKS = { CONTRIBUINTE: 'accounting/cbs_debits', ADQUIRENTE: 'accounting/ibs_cbs_credits' };
const r2 = regras.r2;

const invalido = (problemas) => new ErroDarf(422, problemas.join('<br>'), { erros: problemas });

/**
 * Pede o DARF. corpo: { tipo, base, periodo, ids, opcao, valor, valores: { id: valor }, conferido, abater, criar_titulo,
 * filial, substituir_id, motivo }. Devolve { id, segundos }.
 */
async function pedir(req, corpo = {}, opcoes = {}) {
	await exigir();
	const tipo = corpo.tipo === 'ADQUIRENTE' ? 'ADQUIRENTE' : 'CONTRIBUINTE';
	const opcao = regras.OPCOES.includes(corpo.opcao) ? corpo.opcao : 'PAGAMENTO_TOTAL';
	const previa = tipo === 'CONTRIBUINTE'
		? await consulta.previaContribuinte(req, { base: corpo.base, periodo: corpo.periodo, filial: corpo.filial })
		: await consulta.previaAdquirente(req, { ids: corpo.ids, filial: corpo.filial });
	consulta.exigirTodas({ c: { base: previa.base }, todas: previa.todas_filiais, faltam: previa.filiais_faltando });
	if (!previa.possui_credencial) throw new ErroDarf(409, 'Grave a credencial da Receita antes de gerar o DARF (botão Credencial).');
	if (!cliente.liberado(opcoes.env)) throw new ErroDarf(409, 'A busca na Receita está desligada neste servidor. Fale com o suporte da MaestriaTech para liberar (CBS_LIBERADO).');
	await licenca.exigir(previa.base, { env: opcoes.env, Erro: ErroDarf });

	let docs = [];
	let problemas;
	if (tipo === 'CONTRIBUINTE') {
		problemas = regras.problemasContribuinte({ saldo: previa.saldo, opcao, valor: corpo.valor });
		if (previa.pendencias > 0 && !corpo.conferido) problemas.push(`O período tem ${previa.pendencias} documento(s) pendente(s) de conferência. Marque "Conferi com o contador" para gerar mesmo assim.`);
	} else {
		const valores = corpo.valores || {};
		docs = previa.notas.map((n) => ({ ...n, valor: valores[n.id] }));
		problemas = regras.problemasAdquirente({ docs, opcao });
	}
	const aberto = tipo === 'CONTRIBUINTE' ? (previa.aberto ? [previa.aberto] : []) : previa.notas.filter((n) => n.darf_aberto).map((n) => n.darf_aberto);
	const substituir = Number(corpo.substituir_id) || 0;
	const idsAbertos = [...new Set(aberto.map((a) => a.id))];
	if (idsAbertos.length) {
		if (!substituir || idsAbertos.length > 1 || idsAbertos[0] !== substituir) {
			throw new ErroDarf(409, tipo === 'CONTRIBUINTE'
				? `Já há um DARF deste período ainda valendo (nº ${idsAbertos[0]}). Use "Gerar de novo" para substituí-lo.`
				: `Há nota em um DARF ainda valendo (nº ${idsAbertos.join(', ')}). Use "Gerar de novo" no DARF anterior ou tire a nota.`, { abertos: idsAbertos });
		}
		if (String(corpo.motivo || '').trim().length < 5) problemas.push('Informe o motivo de gerar o DARF de novo.');
	}
	const criarTitulo = corpo.criar_titulo !== false && corpo.criar_titulo !== 'N' && previa.ambiente === 'PRODUCAO';
	if (criarTitulo && previa.problemas_titulo.length) problemas.push(...previa.problemas_titulo, 'Ou desmarque "Criar o título no contas a pagar".');
	if (problemas.length) throw invalido(problemas);

	const c = await configuracao.ler(req, previa.base);
	const credencial = configuracao.credencial(c);
	if (!await configuracao.travar(previa.base)) throw new ErroDarf(409, 'Já há uma solicitação sendo enviada à Receita. Aguarde um instante.');
	let id;
	try {
		const parcial = opcao === 'PAGAMENTO_PARCIAL';
		const periodo = tipo === 'CONTRIBUINTE' ? regras.periodo(previa.periodo) : null;
		const saldoNaGeracao = tipo === 'CONTRIBUINTE' ? previa.saldo : r2(docs.reduce((s, d) => s + d.aApropriar, 0));
		const valorPedido = tipo === 'CONTRIBUINTE' ? (parcial ? r2(corpo.valor) : 0) : (parcial ? r2(docs.reduce((s, d) => s + r2(d.valor), 0)) : 0);
		id = await b.emTransacao(null, async (t) => {
			if (substituir) await substituirAnterior(req, substituir, String(corpo.motivo).trim().slice(0, 255), t);
			const novo = await b.inserir(`INSERT INTO ${PRI}.cbs_darf (CNPJ_BASE, TIPO, AMBIENTE, PERIODO, OPCAO, VALOR_PEDIDO, SALDO_NA_GERACAO, SITUACAO, SOLICITADO_EM,
					CONFERIDO_CONTADOR, PENDENCIAS, ABATER, CRIAR_TITULO, FILIAL, SUBSTITUI_ID, MOTIVO_SUBSTITUICAO, USUARIO_ID)
				VALUES (:base, :tipo, :ambiente, :periodo, :opcao, :valor, :saldo, 'SOLICITADO', NOW(), :conferido, :pendencias, :abater, :criar, :filial, :substitui, :motivo, :usuario)`, {
				base: previa.base, tipo, ambiente: previa.ambiente, periodo: periodo ? periodo.iso : null, opcao, valor: valorPedido, saldo: saldoNaGeracao,
				conferido: corpo.conferido ? 'S' : 'N', pendencias: previa.pendencias || 0, abater: tipo === 'ADQUIRENTE' && corpo.abater !== false && corpo.abater !== 'N' ? 'S' : 'N',
				criar: criarTitulo ? 'S' : 'N', filial: previa.filial, substitui: substituir || null, motivo: substituir ? String(corpo.motivo).trim().slice(0, 255) : null, usuario: Number(req.userId) || null,
			}, t);
			for (const d of docs) {
				await b.inserir(`INSERT INTO ${PRI}.cbs_darf_documento (DARF_ID, CHAVE, CREDITO_DOCUMENTO_ID, NOTA, VALOR_INFORMADO, VALOR_ESTIMADO)
					VALUES (:darf, :chave, :credito, :nota, :informado, :estimado)`, { darf: novo, chave: d.chave, credito: d.id, nota: d.nota, informado: parcial ? r2(d.valor) : null, estimado: d.aApropriar }, t);
			}
			return novo;
		});
		try {
			const corpoReceita = regras.corpoPedido(tipo, { periodoReceita: previa.periodo, opcao, valor: corpo.valor, docs });
			const r = await cliente.solicitarDarf(credencial, regras.CAMINHOS_API[tipo], previa.base, corpoReceita, opcoes);
			await b.executar(`UPDATE ${PRI}.cbs_darf SET TIQUETE = :tiquete, PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL :s SECOND) WHERE ID = :id`,
				{ tiquete: r.tiquete, s: esperaInicial(r.segundos), id });
			return { id, segundos: r.segundos };
		} catch (e) {
			await falhar(id, e.codigo, e.message);
			throw e;
		}
	} finally {
		await configuracao.soltar(previa.base);
	}
}

/** "Gerar de novo": o anterior vira SUBSTITUIDO, o título dele sai (se não foi pago) e o abatimento é desfeito. */
async function substituirAnterior(req, id, motivo, t) {
	const [d] = await b.consultar(`SELECT * FROM ${PRI}.cbs_darf WHERE ID = :id FOR UPDATE`, { id }, t);
	if (!d || !regras.ABERTAS.concat('VENCIDO', 'ERRO').includes(d.SITUACAO)) throw new ErroDarf(409, `O DARF ${id} não pode mais ser substituído.`);
	const excluido = await titulo.excluirDoSubstituido(d, t);
	const abatimento = await titulo.desfazerAbatimento(id, t);
	const avisos = [excluido.motivo, abatimento.pagos.length ? `Os títulos ${abatimento.pagos.join(', ')} do fornecedor já foram baixados com o abatimento.` : ''].filter(Boolean);
	await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = 'SUBSTITUIDO', PROXIMA_VERIFICACAO = NULL, MENSAGEM = :m WHERE ID = :id`,
		{ id, m: [`Substituído: ${motivo}`, ...avisos].join(' ').slice(0, 500) }, t);
	// Logs depois do commit (auditoria grava em outra conexão)
	t.afterCommit(async () => {
		if (excluido.excluido) await titulo.registrarExclusao(d, excluido.codigo);
		await titulo.registrarAbatimentos(d, abatimento.feitos, true);
	});
}

const falhar = (id, codigo, mensagem) => b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = 'ERRO', CODIGO_ERRO = :codigo, MENSAGEM = :mensagem, PROXIMA_VERIFICACAO = NULL WHERE ID = :id`,
	{ id, codigo: codigo ? String(codigo).slice(0, 60) : null, mensagem: String(mensagem || '').slice(0, 500) });

/** Confere um pedido aberto e, pronto, grava o DARF, o PDF, o título e o abatimento. Devolve { situacao, mensagem }. */
async function verificar(id, { opcoes = {} } = {}) {
	await exigir();
	const reservou = await b.executar(`UPDATE ${PRI}.cbs_darf SET PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 2 MINUTE)
		WHERE ID = :id AND SITUACAO = 'SOLICITADO' AND TIQUETE IS NOT NULL AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW())`, { id });
	const [q] = await b.consultar(`SELECT *, TIMESTAMPDIFF(HOUR, SOLICITADO_EM, NOW()) HORAS FROM ${PRI}.cbs_darf WHERE ID = :id`, { id });
	if (!q) throw new ErroDarf(404, 'DARF não encontrado.');
	if (!reservou) return { situacao: q.SITUACAO, mensagem: q.MENSAGEM };
	let credencial;
	try { credencial = configuracao.credencial(await configuracao.ler(null, q.CNPJ_BASE)); } catch (e) {
		await falhar(id, null, e.message);
		return { situacao: 'ERRO', mensagem: e.message };
	}
	let lido;
	try {
		const s = await cliente.situacao(credencial, q.TIQUETE, opcoes);
		if (s.situacao === 'ERRO' || s.situacao === 'EXPIRADA') {
			await falhar(id, s.codigo, s.mensagem || 'A Receita não conseguiu gerar o DARF.');
			return { situacao: 'ERRO', mensagem: s.mensagem };
		}
		if (s.situacao !== 'CONCLUIDA') {
			// A Receita encerra o pedido em 4 horas
			if (Number(q.HORAS) >= 5) { await falhar(id, null, 'A Receita não gerou o DARF em 4 horas. Peça de novo.'); return { situacao: 'ERRO' }; }
			await b.executar(`UPDATE ${PRI}.cbs_darf SET PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 20 SECOND) WHERE ID = :id`, { id });
			return { situacao: 'SOLICITADO' };
		}
		lido = regras.lerRetorno(await cliente.baixar(credencial, q.TIQUETE, opcoes));
	} catch (e) {
		if (!(e instanceof cliente.ErroReceita)) throw e;
		await b.executar(`UPDATE ${PRI}.cbs_darf SET MENSAGEM = :m WHERE ID = :id`, { m: e.message.slice(0, 500), id });
		throw e;
	}
	if (!lido.gerado) {
		await falhar(id, lido.codigo, lido.mensagem);
		return { situacao: 'ERRO', mensagem: lido.mensagem };
	}
	let pdf = null;
	let avisoPdf = '';
	if (lido.link) {
		try { pdf = await cliente.baixarPdf(lido.link, opcoes); } catch (e) { avisoPdf = `O PDF não pôde ser baixado (${e.message}); use a linha digitável ou o PIX.`; }
	} else avisoPdf = 'A Receita não mandou o link do PDF; use a linha digitável ou o PIX.';
	await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = 'GERADO', GERADO_EM = NOW(), VENCIMENTO = :vencimento, VALOR_PRINCIPAL = :principal, VALOR_MULTA = :multa,
			VALOR_JUROS = :juros, VALOR_TOTAL = :total, CODIGO_BARRAS = :cb, CHAVE_PIX = :pix, PDF = :pdf, PROXIMA_VERIFICACAO = NULL, CODIGO_ERRO = NULL, MENSAGEM = :m WHERE ID = :id`, {
		id, vencimento: lido.vencimento, principal: lido.principal, multa: lido.multa, juros: lido.juros, total: lido.total, cb: lido.codigoBarras, pix: lido.pix, pdf, m: avisoPdf || null,
	});
	// Número do DARF para ligar o pagamento que a Receita informar depois (script_pagamentos_cbs)
	if (lido.numero && (await exigir()).numeroDarf) await b.executar(`UPDATE ${PRI}.cbs_darf SET NUMERO_DARF = :n WHERE ID = :id`, { n: lido.numero, id });
	const posGeracao = await aoGerar(id);
	return { situacao: 'GERADO', mensagem: [avisoPdf, ...posGeracao.avisos].filter(Boolean).join(' ') };
}

/** Título e abatimento do DARF recém-gerado. Erro aqui não desfaz o DARF: vira aviso na mensagem. */
async function aoGerar(id) {
	const [d] = await b.consultar(`SELECT D.*, DATE_FORMAT(D.PERIODO, '%Y-%m-%d') PERIODO_ISO, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO_ISO FROM ${PRI}.cbs_darf D WHERE ID = :id`, { id });
	const avisos = [];
	let criado = null;
	let abatimento = { feitos: [], sobras: [] };
	try {
		await b.emTransacao(null, async (t) => {
			if (d.CRIAR_TITULO === 'S' && d.AMBIENTE === 'PRODUCAO') {
				criado = await titulo.criar(d, t);
				await b.executar(`UPDATE ${PRI}.cbs_darf SET PAGAR_ID = :p, ANEXO_ID = :a WHERE ID = :id`, { p: criado.pagarId, a: criado.anexoId, id }, t);
			}
			if (d.TIPO === 'ADQUIRENTE' && d.ABATER === 'S' && d.AMBIENTE === 'PRODUCAO') {
				const docs = await b.consultar(`SELECT * FROM ${PRI}.cbs_darf_documento WHERE DARF_ID = :id ORDER BY ID`, { id }, t);
				const base = docs.map((x) => ({ ...x, valor: x.VALOR_INFORMADO === null ? x.VALOR_ESTIMADO : x.VALOR_INFORMADO }));
				abatimento = await titulo.abater(regras.ratear(d.VALOR_PRINCIPAL, base), t);
			}
		});
	} catch (e) {
		criado = null;
		abatimento = { feitos: [], sobras: [] };
		avisos.push(`O título no contas a pagar não foi criado: ${String(e.message).replace(/<[^>]+>/g, ' ').slice(0, 300)}`);
	}
	if (criado) await titulo.registrarInclusao(d, criado);
	if (abatimento.feitos.length) await titulo.registrarAbatimentos(d, abatimento.feitos);
	if (abatimento.sobras.length) avisos.push(`Sem título aberto do fornecedor para abater R$ ${r2(abatimento.sobras.reduce((s, x) => s + x.valor, 0)).toFixed(2).replace('.', ',')}.`);
	if (avisos.length) {
		await b.executar(`UPDATE ${PRI}.cbs_darf SET MENSAGEM = TRIM(CONCAT(IFNULL(MENSAGEM, ''), ' ', :m)) WHERE ID = :id`, { m: avisos.join(' ').slice(0, 400), id });
	}
	return { avisos, pagarId: criado && criado.pagarId };
}

/** Pedidos abertos com a hora da conferência vencida (rotina). Avisa quem pediu. */
async function verificarPendentes(opcoes = {}) {
	const linhas = await b.consultar(`SELECT ID, USUARIO_ID, TIPO FROM ${PRI}.cbs_darf WHERE SITUACAO = 'SOLICITADO' AND TIQUETE IS NOT NULL
		AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW()) LIMIT 20`);
	for (const l of linhas) {
		try {
			const r = await verificar(Number(l.ID), { opcoes });
			if (r.situacao === 'SOLICITADO') continue;
			await aoTerminar(l, r);
		} catch (e) { console.error(`[DARF CBS] ${l.ID}:`, e.message); }
	}
	return linhas.length;
}

async function aoTerminar(l, r) {
	if (!l.USUARIO_ID || !['GERADO', 'ERRO'].includes(r.situacao)) return;
	const ok = r.situacao === 'GERADO';
	await notificacao.criar(Number(l.USUARIO_ID), {
		tipo: 'AVISO', titulo: ok ? 'DARF da CBS pronto' : 'A Receita não gerou o DARF da CBS', link: LINKS[l.TIPO], registroTabela: 'cbs_darf', registroId: Number(l.ID), situacao: ok ? 'C' : 'E',
		mensagem: ok ? `O DARF nº ${l.ID} está pronto para pagar.${r.mensagem ? ` ${r.mensagem}` : ''}` : (r.mensagem || 'A Receita recusou o pedido.'),
	}).catch(() => {});
}

module.exports = { pedir, verificar, verificarPendentes, aoGerar, aoTerminar, falhar, LINKS };
