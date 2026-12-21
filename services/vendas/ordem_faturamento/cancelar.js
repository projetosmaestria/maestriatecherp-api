const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const notificacao = require('../../../utils/notificacao');
const auditoria = require('../../../utils/auditoria');
const cancelamento = require('../../financeiro/faturamento_cancelamento');
const regras = require('./regras');
const fr = require('./faturar_regras');
const faturar = require('./faturar');

/*
 * Cancelar a Ordem de Faturamento (330.08) pelo SAX Web — decisões C1–C5 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md. Como o Cancelar1Click do desktop (VENDAS/OrdensFatur.pas
 * l. 472-588), nota a nota pelo serviço único de cancelamento (services/financeiro/faturamento_cancelamento.js: órgão
 * pelo SysNF e o CancelarFatur no SAX), cada nota na sua transação. Diferenças do desktop:
 *   - nota que não pode ser cancelada fica e é listada (pendência), sem parar as outras;
 *   - a ordem só vira "cancelada" (C) quando todas as notas foram canceladas; só então os pedidos e as parcelas saem da
 *     ordem (cad_orca.ORDEM_FATUR/DESC_ORDEM/FATUR_ORDEM e par_orca.ORDEM_FATUR zerados), sem forçar a situação AI do
 *     pedido (a situação já foi recalculada pela nota cancelada);
 *   - a ordem em aberto com notas (faturada em parte) também pode ser cancelada;
 *   - cancelamento parcial: a ordem faturada volta para "em aberto" (o que teve a nota cancelada ficou sem nota), para
 *     "Faturar os pendentes" ou cancelar de novo depois de resolver as pendências.
 * Em segundo plano, com o aviso no sino e a mesma trava do faturar/estornar.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const { ErroOrdem } = regras;
const descricaoDa = (n) => `${texto(n.SERIE_NOME) || 'série ?'}-${num(n.NUMERO_NF)}`;

async function ordemCancelavel(id, req) {
	const ordem = await faturar.ordemDoUsuario(id, req);
	if (texto(ordem.SITUACAO) === 'C') throw new ErroOrdem('invalido', `A ordem ${num(ordem.CODIGO)} já está cancelada.`);
	const notas = await faturar.notasDaOrdem(ordem.CODIGO);
	return { ordem, notas };
}

/**
 * GET /ordem_faturamento/:id/cancelar — prévia: cada nota da ordem com o que acontece (cancelada no órgão pelo SysNF,
 * só no SAX, já cancelada) ou o motivo de ficar. Não grava nada.
 */
async function previa(id, req, opcoes = {}) {
	const { ordem, notas } = await ordemCancelavel(id, req);
	const lista = [];
	for (const n of notas) {
		const base = { nota: helper.verificarCodificarPk(num(n.FATUR)), codigo: num(n.FATUR), descricao: descricaoDa(n), pedido: num(n.PEDIDO), total: num(n.TOTAL_NF) };
		try {
			const a = await cancelamento.analisar(num(n.FATUR), opcoes);
			const acao = a.ignorada ? 'ja_cancelada' : !a.pode ? null : (a.orgao.acao === 'sysnf' ? 'orgao' : (a.orgao.acao === 'ja_cancelada' ? 'so_sax_orgao_cancelado' : 'so_sax'));
			lista.push({ ...base, eletronico: a.resumo.eletronico, cancela: a.pode, ignorada: a.ignorada, acao, motivos: a.motivos });
		} catch (e) {
			lista.push({ ...base, cancela: false, ignorada: false, acao: null, motivos: [fr.motivoDoErro(e)] });
		}
	}
	const exec = faturar.emExecucao(ordem.CODIGO);
	const cancelam = lista.filter((x) => x.cancela);
	return {
		ordem: { codigo: helper.verificarCodificarPk(num(ordem.CODIGO)), codigo_real: num(ordem.CODIGO), situacao: texto(ordem.SITUACAO) },
		notas: lista,
		resumo: {
			notas: lista.length, cancelam: cancelam.length, total: fr.arred(cancelam.reduce((s, x) => s + x.total, 0)),
			no_orgao: cancelam.filter((x) => x.acao === 'orgao').length, ficam: lista.filter((x) => !x.cancela && !x.ignorada).length,
			ja_canceladas: lista.filter((x) => x.ignorada).length,
		},
		// A ordem vira cancelada só se todas as notas forem canceladas (decisão C2)
		ordem_cancelada_ao_fim: lista.every((x) => x.cancela || x.ignorada),
		justificativa: { minimo: cancelamento.JUSTIFICATIVA_MIN, maximo: cancelamento.JUSTIFICATIVA_MAX },
		em_execucao: exec ? exec.operacao : null,
	};
}

/** Tira da ordem cancelada os pedidos e as parcelas (como o desktop, sem forçar a situação do pedido). */
async function liberarPedidos(ordem) {
	await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ORDEM_FATUR = 0, DESC_ORDEM = 0, FATUR_ORDEM = 0 WHERE ORDEM_FATUR = :ordem`, { ordem: num(ordem.CODIGO) });
	await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = 0 WHERE ORDEM_FATUR = :ordem`, { ordem: num(ordem.CODIGO) });
}

async function processar(estado, { ordem, notas, justificativa, req, liberarTrava, opcoes = {} }) {
	try {
		for (const n of notas) {
			const descricao = descricaoDa(n);
			try {
				const r = await cancelamento.cancelar(num(n.FATUR), { ...opcoes, justificativa, req });
				estado.notas.push({ nota: num(n.FATUR), descricao, pedido: num(n.PEDIDO), total: num(n.TOTAL_NF), situacao: r.situacao, no_orgao: !!r.orgao, ...(r.avisos && r.avisos.length ? { avisos: r.avisos } : {}) });
			} catch (e) {
				if (!(e instanceof cancelamento.ErroCancelamento)) console.error(`Cancelamento da ordem ${num(ordem.CODIGO)}: erro na nota ${num(n.FATUR)}:`, e);
				const motivo = e instanceof cancelamento.ErroCancelamento && e.extra && e.extra.motivos ? e.extra.motivos.join('; ') : fr.motivoDoErro(e);
				estado.pendencias.push({ nota: num(n.FATUR), descricao, pedido: num(n.PEDIDO), motivo, cancelada_no_orgao: !!(e && e.extra && e.extra.cancelada_no_orgao) });
			}
			estado.feitos += 1;
			await notificacao.atualizar(estado.notificacao, { parametros: estado, mensagem: `Cancelando a ordem ${num(ordem.CODIGO)}: ${estado.feitos} de ${estado.total}.` }).catch(() => null);
		}
		// Ordem cancelada só quando não sobra nota dela (decisão C2)
		estado.restantes = (await faturar.notasDaOrdem(ordem.CODIGO)).length;
		let cancelada = false;
		if (!estado.restantes && !estado.pendencias.length) {
			await liberarPedidos(ordem);
			await b.executar(`UPDATE ${b.PRI()}.ordens_fatur SET SITUACAO = 'C' WHERE CODIGO = :codigo AND SITUACAO <> 'C'`, { codigo: num(ordem.CODIGO) });
			cancelada = true;
		} else if (estado.notas.length) {
			// Parcial: o que teve a nota cancelada voltou a não ter nota, então a ordem faturada volta para "em aberto"
			// (como no faturar, a ordem só fica F com tudo faturado) e dá para "Faturar os pendentes" ou cancelar de novo
			await b.executar(`UPDATE ${b.PRI()}.ordens_fatur SET SITUACAO = 'A' WHERE CODIGO = :codigo AND SITUACAO = 'F'`, { codigo: num(ordem.CODIGO) });
		}
		const atual = await faturar.lerOrdem(ordem.CODIGO);
		estado.situacao_ordem = cancelada ? 'C' : texto(atual && atual.SITUACAO);

		if (estado.notas.length || cancelada) {
			await auditoria.registrar(req, {
				tabela: 'ordens_fatur', entidade: 'Ordem de faturamento', registroId: helper.verificarCodificarPk(num(ordem.CODIGO)), acao: 'A',
				rotulos: { situacao: 'Situação', notas: 'Notas canceladas', justificativa: 'Justificativa do cancelamento' },
				antes: { situacao: regras.SITUACOES[texto(ordem.SITUACAO)] || texto(ordem.SITUACAO), notas: '', justificativa: '' },
				depois: { situacao: regras.SITUACOES[estado.situacao_ordem] || estado.situacao_ordem, notas: estado.notas.map((x) => x.descricao).join(', '), justificativa },
				descricao: `Cancelamento da ordem ${num(ordem.CODIGO)} pelo MaestriaTech: ${estado.notas.length} nota(s) cancelada(s)${estado.pendencias.length ? `, ${estado.pendencias.length} não cancelada(s)` : ''}`,
			});
		}
		if (cancelada) {
			// Mesmo texto do desktop (OrdensFatur.pas, Cancelar1Click)
			await auditoria.logDesktop(req, '5', `CANCELAMENTO DA ORDEM DE FATURAMENTO - Cód.: ${num(ordem.CODIGO)}; Empresa: ${num(ordem.FILIAL)}; Transação: ${num(ordem.TRANSACAO)}; Data de cadastro: ${String(ordem.DATA_CADASTRO instanceof Date ? ordem.DATA_CADASTRO.toISOString() : ordem.DATA_CADASTRO || '').slice(0, 10)} (MaestriaTech)`);
		}
		if (estado.pendencias.length) {
			await auditoria.logDesktop(req, '5', `FATURAMENTOS NÃO CANCELADOS ATRAVÉS DO CANCELAMENTO DA ORDEM DE FATUR. - Cód.: ${num(ordem.CODIGO)}; ${estado.pendencias.map((x) => x.descricao).join(', ')}`);
		}

		const titulo = cancelada
			? `Ordem ${num(ordem.CODIGO)} cancelada: ${estado.notas.length} nota(s) cancelada(s)`
			: `Ordem ${num(ordem.CODIGO)}: ${estado.notas.length} nota(s) cancelada(s), ${estado.pendencias.length} não`;
		const mensagem = [
			`${estado.notas.length} nota(s) cancelada(s)${estado.notas.length ? `: ${estado.notas.slice(0, 30).map((x) => x.descricao).join(', ')}` : ''}.`,
			estado.pendencias.length ? `Não canceladas: ${estado.pendencias.slice(0, 20).map((x) => `${x.descricao} (${x.motivo})`).join('; ')}.` : '',
			cancelada ? 'A ordem foi cancelada e os pedidos saíram dela.' : 'A ordem não foi cancelada porque ainda tem notas: resolva as pendências e cancele de novo (ou fature de novo o que ficou sem nota).',
		].filter(Boolean).join(' ');
		await faturar.concluirExecucao(estado, { titulo, mensagem, situacao: estado.notas.length || !estado.pendencias.length ? 'C' : 'E' });
	} catch (e) {
		console.error(`Cancelamento da ordem ${num(ordem.CODIGO)}: erro em segundo plano:`, e);
		estado.erro = fr.motivoDoErro(e);
		await faturar.concluirExecucao(estado, { titulo: `Ordem ${num(ordem.CODIGO)}: cancelamento interrompido`, mensagem: `${estado.notas.length} nota(s) cancelada(s) antes do erro: ${estado.erro}`, situacao: 'E' });
	} finally {
		liberarTrava();
	}
}

/**
 * POST /ordem_faturamento/:id/cancelar — corpo { justificativa (15 a 255), notas? }. Cancela em segundo plano as notas
 * da ordem (todas, ou só as de `notas`). 422 sem justificativa válida, com a ordem já cancelada ou sem notas (ordem sem
 * notas é excluída, não cancelada); 409 se já houver uma execução. Devolve { notificacao, total, message }.
 */
async function iniciar(id, corpo, req, opcoes = {}) {
	let justificativa;
	try { justificativa = cancelamento.justificativaValida(corpo && corpo.justificativa); } catch (e) { throw new ErroOrdem('invalido', e.message); }
	const { ordem, notas: todas } = await ordemCancelavel(id, req);
	if (!todas.length) throw new ErroOrdem('invalido', `A ordem ${num(ordem.CODIGO)} não tem notas: para desistir dela, use Excluir.`);
	let notas = todas;
	const escolhidas = Array.isArray(corpo && corpo.notas) ? new Set(corpo.notas.map((v) => num(helper.verificarDecodificarPk(v)) || num(v)).filter(Boolean)) : null;
	if (escolhidas && escolhidas.size) notas = notas.filter((n) => escolhidas.has(num(n.FATUR)));

	const liberarTrava = faturar.travar(ordem.CODIGO, 'cancelar');
	try {
		await faturar.encerrarAbandonadas(ordem.CODIGO);
		const estado = {
			operacao: 'cancelar', ordem: num(ordem.CODIGO), total: notas.length, feitos: 0, notas: [], pendencias: [],
			inicio: notificacao.agora().dataHora, usuario: num(req.userId), justificativa,
		};
		estado.notificacao = await notificacao.criar(req.userId, {
			tipo: faturar.TIPO_NOTIFICACAO, titulo: `Cancelando a ordem ${num(ordem.CODIGO)}`, mensagem: `Cancelando a ordem ${num(ordem.CODIGO)}: 0 de ${notas.length}.`,
			link: faturar.LINK(ordem.CODIGO), registroTabela: 'ordens_fatur', registroId: num(ordem.CODIGO), situacao: 'P', parametros: estado,
		});
		setImmediate(() => processar(estado, { ordem, notas, justificativa, req, liberarTrava, opcoes }));
		return {
			notificacao: estado.notificacao, total: notas.length,
			message: `Cancelamento da ordem ${num(ordem.CODIGO)} iniciado: ${notas.length} nota(s). O sino avisa quando terminar.`,
		};
	} catch (e) {
		liberarTrava();
		throw e;
	}
}

module.exports = { previa, iniciar, processar, liberarPedidos };
