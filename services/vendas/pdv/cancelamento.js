const auditoria = require('../../../utils/auditoria');
const sysnf = require('../../fiscal/sysnf');
const caixa = require('../../financeiro/caixa_balcao');
const baixa = require('../../financeiro/baixa');
const b = require('../../financeiro/baixa/banco');
const estoque = require('../../estoque/movimento');
const c = require('../conferencia/comum');
const regras = require('./regras');
const estacao = require('./estacao');
const autorizacao = require('./autorizacao');
const fiscal = require('./fiscal');
const consulta = require('./consulta');
const nextop = require('./nextop');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Cancelamento do cupom no SAX PDV (020.14, etapa 4, decisões de 19/12/2026). Só as vendas do caixa aberto do
 * operador nesta estação. Diferente do CancelarFatur do desktop (VENDAS/FuncoesVendas.pas), que recusa o faturamento
 * com título recebido, aqui a baixa feita na própria venda (dinheiro, PIX, cartão no caixa da sessão) é estornada junto.
 *
 * Ordem:
 *   1. confere tudo antes (estorno das baixas simulado, comissão paga, título recebido fora da venda): se algo impede,
 *      nada é enviado à SEFAZ;
 *   2. NFC-e autorizada: cancela na SEFAZ pelo SysNF (justificativa de 15 a 255 caracteres) e marca a venda CANCELANDO;
 *      NFC-e não enviada ou rejeitada: não há o que cancelar na SEFAZ (o número fica para inutilizar); pendente: consulta antes;
 *   3. numa transação: estorno das baixas (o dinheiro sai do caixa), estoque devolvido ao setor com o item marcado como
 *      cancelado, títulos e comissões não pagas apagados, faturamento cancelado (data, usuário e justificativa), a venda
 *      CANCELADA e os logs (auditoria e o log do desktop no mesmo texto do CancelarFatur).
 * Se a transação falhar depois da SEFAZ, a venda fica CANCELANDO e repetir o cancelamento conclui só o passo 3.
 */

const JUSTIFICATIVA_MIN = 15;

function justificativaDe(corpo) {
	const j = c.texto(corpo.justificativa).replace(/\s+/g, ' ');
	if (j.length < JUSTIFICATIVA_MIN || j.length > 255) throw new regras.ErroPdv(422, 'justificativa_invalida', `Informe o motivo do cancelamento com ${JUSTIFICATIVA_MIN} a 255 caracteres.`);
	return j;
}

async function exigir(req, liberadas) {
	if (liberadas.has('020.14') || (await c.temPermissao(req, '020.14'))) return;
	const nome = await c.nomePermissao('020.14');
	throw new regras.ErroPdv(403, 'precisa_autorizacao',
		`Sem permissão para cancelar um cupom já emitido. Peça a senha do supervisor ou a liberação em Cadastros > Colaboradores > Configurar Permissões > ${nome} (020.14).`,
		{ permissao: '020.14' });
}

/**
 * O que precisa ser desfeito e o que impede: baixas (simuladas) que precisam ser da sessão de caixa da venda,
 * títulos descontados, comissão paga.
 */
async function conferir(nota, sessaoVenda, diaVenda) {
	const erros = [];
	const titulos = await b.consultar(`SELECT CODIGO, TRIM(DOCUMENTO) DOCUMENTO, VALOR_PAGO, COALESCE(CONTA_DESCONTO, 0) CONTA_DESCONTO, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') DATA_PGTO
		FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota ORDER BY CODIGO`, { nota });
	const ident = (x) => `O título ${x.CODIGO}${x.DOCUMENTO ? ` (doc. ${x.DOCUMENTO})` : ''}`;
	const grupos = new Map();
	for (const x of titulos) {
		if (Number(x.CONTA_DESCONTO) > 0) erros.push(`${ident(x)} foi descontado no banco.`);
		if (!(Number(x.VALOR_PAGO) > 0)) continue;
		let r;
		try {
			r = await baixa.receber.estornar({ codigo: Number(x.CODIGO) }, { simular: true });
		} catch (e) {
			if (e instanceof b.ErroBaixa) { erros.push(e.message); continue; }
			throw e;
		}
		// A baixa da própria venda entrou no caixa da sessão da venda (ou, só PIX, numa conta no mesmo dia). Outra baixa
		// (ex.: título a prazo pago depois) não é desfeita pelo PDV.
		const daVenda = r.sessoes.length ? r.sessoes.every((s) => Number(s) === Number(sessaoVenda)) : x.DATA_PGTO === diaVenda;
		if (!daVenda) {
			erros.push(`${ident(x)} foi recebido fora desta venda: estorne o recebimento no MaestriaTech (Financeiro > Recebimentos) antes.`);
			continue;
		}
		if (!grupos.has(r.cod_baixa)) grupos.set(r.cod_baixa, Number(x.CODIGO));
	}
	const [paga] = await c.consultar(`SELECT COUNT(*) N FROM ${c.PRI()}.comis_pgto WHERE COD_NF = :nota AND (IFNULL(COMIS_PAGA, 0) > 0 OR DATA_PGTO >= '1900-01-01')`, { nota }).catch(() => [{ N: 0 }]);
	if (Number(paga && paga.N) > 0) erros.push('A comissão desta venda já foi paga.');
	return { erros, baixas: [...grupos.values()] };
}

/** Passo 3: o estorno no SAX, numa transação. */
async function estornar(req, { l, est, justificativa, lidas, baixas }) {
	const nota = Number(l.FATURAMENTO_ID);
	return b.emTransacao(null, async (t) => {
		const autorizadores = await autorizacao.consumir(t, lidas);
		for (const titulo of baixas) await baixa.receber.estornar({ codigo: titulo }, { transaction: t });
		const itens = await c.consultar(`SELECT CODIGO FROM ${c.PRI()}.mvto_produtos WHERE CHAVE_MVTO = :nota AND TIPO = 'F' AND CANCELADA <> 'S'`, { nota }, t);
		await estoque.estornarVarios(itens.map((i) => Number(i.CODIGO)), {
			transaction: t, req, documento: { tipo: 'NOTA', chave: nota }, observacao: `cancelamento do cupom (MaestriaTech PDV ${est ? est.nome : ''})`.trim(), manterItem: true,
		});
		await c.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE RECEBER_ID IN (SELECT CODIGO FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota)`, { nota }, t).catch((e) => {
			if (!c.tabelaNaoExiste(e)) throw e;
		});
		const apagados = await c.afetadas(`DELETE FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota`, { nota }, t);
		await c.executar(`DELETE FROM ${c.PRI()}.comis_pgto WHERE COD_NF = :nota AND IFNULL(COMIS_PAGA, 0) = 0 AND (DATA_PGTO IS NULL OR DATA_PGTO < '1900-01-01')`, { nota }, t);
		await c.executar(`DELETE FROM ${c.PRI()}.comis_ger WHERE COD_NF = :nota`, { nota }, t).catch((e) => {
			if (!c.tabelaNaoExiste(e)) throw e;
		});
		await c.executar(`UPDATE ${c.PRI()}.mvto_servicos SET CANCELADA = 'S' WHERE CHAVE_MVTO = :nota`, { nota }, t);
		await c.executar(`UPDATE ${c.PRI()}.cad_nf SET CANCELADA = 'S', DATA_CANCELAMENTO = CURDATE(), JUSTIFICATIVA_CANCELAMENTO = :j, VENDEDOR_ID_CANCELAMENTO = :u WHERE CODIGO = :nota`,
			{ nota, j: c.cortar(justificativa, 255), u: Number(req.userId) || 0 }, t);
		await c.executar(`UPDATE ${c.PRI()}.pdv_venda SET SITUACAO = 'CANCELADA', CANCELADA_EM = NOW(), CANCELADA_POR = :u, MOTIVO_CANCELAMENTO = :j WHERE ID = :id`,
			{ id: l.ID, u: Number(req.userId) || 0, j: c.cortar(justificativa, 255) }, t);

		// Log do desktop no texto do CancelarFatur (FuncoesVendas.pas) e auditoria
		const d = await c.primeira(`SELECT DATE_FORMAT(N.DATA_EMISSAO, '%d/%m/%Y') EMISSAO, N.FILIAL, TRIM(E.NOME_REDUZ) EMPRESA, N.TRANSACAO, TRIM(T.NOME) TRANSACAO_NOME,
				N.CODIGO_CLI_FOR, TRIM(CL.NOME) CLIENTE, N.TOTAL_NF
			FROM ${c.PRI()}.cad_nf N LEFT JOIN ${c.PRI()}.empresas E ON E.FILIAL = N.FILIAL
			LEFT JOIN ${c.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			LEFT JOIN ${c.PUB()}.cad_clie CL ON CL.CODIGO = N.CODIGO_CLI_FOR WHERE N.CODIGO = :nota`, { nota }, t);
		const numero = `${c.texto(l.SERIE_NUM) || c.texto(l.SERIE_NOME)}-${String(Number(l.NUMERO_NF)).padStart(9, '0')}`;
		const operador = await c.apelidoDe(req.userId, t);
		await c.logDesktop(t, req, operador, '5', `CANCELAMENTO DO FATURAMENTO - Número: ${numero}; Emissão: ${d.EMISSAO}; Empresa: ${d.FILIAL}/${c.texto(d.EMPRESA)}; Tipo: S; `
			+ `Transação: ${d.TRANSACAO}/${c.texto(d.TRANSACAO_NOME)}; Cliente/Fornec.: ${d.CODIGO_CLI_FOR}/${c.texto(d.CLIENTE)}; Valor: ${b.moeda(d.TOTAL_NF)} (MaestriaTech PDV; ${justificativa})`);
		if (apagados) await c.logDesktop(t, req, operador, '3', `${apagados} CONTA(S) RECEBER (CT_RECEB) DO FATURAMENTO ${numero} EXCLUIDA(S) AO CANCELAR FATURAMENTO (MaestriaTech PDV)`);
		for (const a of autorizadores) await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: 020.14 (${regras.AUTORIZAVEIS['020.14']}) AUTORIZADO POR ${a.apelido} NO CUPOM ${numero}`);
		// Nextop: o cupom da venda fica cancelado (a estação manda o cancelamento do cupom ao monitoramento)
		const cupomNextop = await nextop.cancelarDaNota(t, nota);
		return { autorizadores, numero, titulos_apagados: apagados, cupomNextop, total: Number(d.TOTAL_NF) || 0 };
	});
}

/** POST /pdv/vendas/:chave/cancelar — { justificativa, autorizacoes }. */
async function cancelar(req, chave, corpo = {}) {
	const l = await consulta.lerVenda(req, chave);
	const filial = Number(l.FILIAL);
	req.origemAuditoria = 'SAX_PDV';
	const est = await estacao.daMaquina(req, filial);
	const situacaoVenda = c.texto(l.SITUACAO);
	if (situacaoVenda === 'CANCELADA') throw new regras.ErroPdv(409, 'venda_cancelada', 'Esta venda já está cancelada.');
	if (situacaoVenda !== 'CANCELANDO') {
		const sessao = await caixa.abertaDoUsuario(null, req.userId);
		if (!sessao || Number(sessao.id) !== Number(l.CAIXA_SESSAO_ID) || !est || Number(l.ESTACAO_ID) !== est.id) {
			throw new regras.ErroPdv(422, 'fora_do_caixa', 'Só dá para cancelar aqui as vendas do seu caixa aberto nesta estação. As demais são canceladas no MaestriaTech (Faturamentos).');
		}
	}
	const justificativa = justificativaDe(corpo);
	const lidas = autorizacao.ler(req, corpo.autorizacoes);
	await exigir(req, new Set(lidas.keys()));

	const nota = Number(l.FATURAMENTO_ID);
	const conf = await conferir(nota, Number(l.CAIXA_SESSAO_ID), (c.dataSql(l.RECEBIDA_EM) || '').slice(0, 10));
	// CANCELANDO: a SEFAZ já cancelou, falta só concluir no SAX
	if (situacaoVenda !== 'CANCELANDO') conf.erros.push(...[...(await travaFiscal.motivosNotas(nota)).values()].map((m) => `Cupom de ${m}.`));
	if (conf.erros.length) throw new regras.ErroPdv(409, 'cancelamento_bloqueado', `O cupom não pode ser cancelado: ${conf.erros.join(' ')}`, { erros: conf.erros });

	// SEFAZ (só NFC-e autorizada; pendente é consultada antes)
	let sefaz = null;
	if (c.texto(l.MODELO) === '65' && situacaoVenda !== 'CANCELANDO') {
		let sit = await fiscal.situacaoDaNota(nota);
		if (sit.situacao === 'P' || sit.situacao === 'T') sit = (await fiscal.emitir(nota)) || sit;
		if (sit.situacao === 'P' || sit.situacao === 'T') {
			throw new regras.ErroPdv(409, 'nfce_pendente', 'A NFC-e está pendente na SEFAZ (sem resposta conclusiva). Tente de novo em instantes; se continuar, veja em F12 > Cupons pendentes.');
		}
		if (sit.situacao === 'A') {
			try {
				sefaz = await sysnf.nfce.cancelar(nota, { justificativa });
			} catch (e) {
				if (!(e && e.status)) throw e;
				throw new regras.ErroPdv(e.status === 504 ? 504 : 422, 'cancelamento_recusado', `A SEFAZ não cancelou a NFC-e: ${e.message}`);
			}
			await c.executar(`UPDATE ${c.PRI()}.pdv_venda SET SITUACAO = 'CANCELANDO', MOTIVO_CANCELAMENTO = :j WHERE ID = :id`, { id: l.ID, j: c.cortar(justificativa, 255) });
		}
	}

	let r;
	try {
		r = await estornar(req, { l, est, justificativa, lidas, baixas: conf.baixas });
	} catch (e) {
		const naSefaz = sefaz || situacaoVenda === 'CANCELANDO';
		console.error('MaestriaTech PDV: estorno do cancelamento', nota, e);
		const msg = e instanceof b.ErroBaixa || (e && e.status && e.message) ? e.message : 'falha ao gravar no banco';
		throw new regras.ErroPdv(naSefaz ? 500 : 422, naSefaz ? 'cancelamento_a_concluir' : 'cancelamento_recusado', naSefaz
			? `A NFC-e foi cancelada na SEFAZ, mas o estorno no MaestriaTech não terminou (${msg}). Repita o cancelamento para concluir.`
			: `O cupom não foi cancelado: ${msg}`);
	}
	await auditoria.registrar(req, {
		tabela: 'cad_nf', entidade: 'Faturamento', registroId: nota, acao: 'A',
		antes: { situacao: 'Ativo' }, depois: { situacao: 'Cancelado', justificativa },
		rotulos: { situacao: 'Situação', justificativa: 'Justificativa do cancelamento' },
		descricao: `cupom ${r.numero} cancelado no MaestriaTech PDV`,
	}).catch((e) => console.error('Log do cancelamento do PDV', e && e.message));
	return {
		chave: l.CHAVE, nota, numero: r.numero, cancelada: true, nfce_cancelada: !!sefaz || situacaoVenda === 'CANCELANDO',
		fora_do_prazo: !!(sefaz && sefaz.fora_do_prazo), autorizado_por: r.autorizadores,
		// cartão: o estorno é na maquininha
		cartoes: ((consulta.json(l.PAGAMENTOS) || {}).cartoes || []).map((x) => ({ nome: x.nome, valor: x.valor })),
		// PIX: a devolução ao cliente é feita pelo aplicativo do banco (o estorno no SAX tira o valor da conta do PIX)
		pix: Number((consulta.json(l.PAGAMENTOS) || {}).pix) || 0,
		// Nextop: cupom e total para o CancelamentoCupom da estação (null sem a integração)
		nextop: r.cupomNextop ? { cupom: r.cupomNextop, total: r.total } : null,
	};
}

module.exports = { cancelar, conferir, JUSTIFICATIVA_MIN };
