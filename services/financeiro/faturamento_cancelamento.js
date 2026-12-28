const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const locacaoSerie = require('../estoque/locacao_serie');
const estornoPedido = require('../vendas/faturar_pedido/estorno');
const credito = require('./baixa/credito');
const exclusao = require('./faturamento_exclusao');
const wms = require('../estoque/wms_nota');
const travaFiscal = require('../contabil/fechamento_fiscal/trava_documentos');
const contaCorrenteVendedor = require('../vendas/conta_corrente_vendedor/faturamento');

/*
 * Cancelamento do faturamento de saída — serviço único (decisão C1 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md), usado pelo Gerenciador de faturamentos
 * (POST /faturamentos/:id/cancelar, 033.03) e pelo Cancelar da ordem de faturamento (330.08).
 *
 * Diferente da exclusão (services/financeiro/faturamento_exclusao.js), a nota fica, marcada como cancelada. Como o
 * CancelarFatur do desktop (VENDAS/FuncoesVendas.pas l. 10947-12460):
 *   1. no órgão: a nota eletrônica autorizada é cancelada pelo SysNF quando a empresa o usa para o documento (NF-e,
 *      NFC-e ou NFS-e, com a justificativa de 15 a 255 caracteres); sem o SysNF a nota autorizada é cancelada no SAX
 *      desktop (o serviço do desktop não tem cancelamento). Já cancelada no órgão (situação C): só o passo 2;
 *   2. no SAX: o estoque volta pela rotina única (os itens ficam na nota com CANCELADA = 'S'), mvto_saldos e ref_mvto
 *      saem, o pedido recebe de volta o que a nota levou (quantidades, lotes, parcelas e situação recalculada — na nota
 *      da ordem de recebimentos, só a parcela do título), os títulos em aberto da nota são excluídos e os que existiam
 *      antes dela (parcela do contrato, título recebido da ordem de recebimentos) só são desligados, as comissões não
 *      pagas, as notas referenciadas, DI/adições e o crédito do cliente gerado pela nota saem, a nota sai da ordem de
 *      faturamento, os serviços ficam CANCELADA = 'S' e a nota recebe CANCELADA = 'S', a data, a justificativa e quem
 *      cancelou. Com o WMS ligado (ATIVAR_RECURSOS_WMS), o endereçamento da nota no armazém é desfeito na mesma transação
 *      (services/estoque/wms_nota.js, como OrdensFatur.pas l. 518-545 e UNotaFiscalUtils.pas l. 164-190).
 *      A conta corrente do vendedor recebe os lançamentos contrários (24/12/2026, como o estornarFaturamento do desktop).
 *      Auditoria campo a campo e o log do desktop ("CANCELAMENTO DO FATURAMENTO - ...", e os do WMS).
 * Fica de fora (motivo na prévia): nota de entrada, nota não transmitida (use Excluir/Estornar), aguardando a Receita,
 * denegada, título pago/com baixa ou boleto, título do responsável financeiro baixado, comissão paga, crédito do cliente
 * já usado, balanço encerrado depois da nota, devolução lançada, cheques.
 * O passo 2 roda numa transação; se falhar depois do cancelamento no órgão, a mensagem diz que a nota já está cancelada
 * no órgão e repetir o cancelamento só refaz o passo 2.
 */

const P = () => bancoEmpresa.prefixo();
const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const tab = (banco, tabela) => exclusao.nomeTabela(banco, tabela);
const existe = async (banco, tabela) => (await exclusao.existentes()).has(tab(banco, tabela).toLowerCase());

const JUSTIFICATIVA_MIN = 15;
const JUSTIFICATIVA_MAX = 255;

class ErroCancelamento extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

/** Justificativa limpa (espaços) e conferida: de 15 a 255 caracteres (o desktop e a SEFAZ exigem 15). */
function justificativaValida(v) {
	const j = texto(v).replace(/\s+/g, ' ');
	if (j.length < JUSTIFICATIVA_MIN || j.length > JUSTIFICATIVA_MAX) {
		throw new ErroCancelamento(422, `Informe a justificativa do cancelamento, de ${JUSTIFICATIVA_MIN} a ${JUSTIFICATIVA_MAX} caracteres.`);
	}
	return j;
}

/* Vínculos da nota que impedem o cancelamento pelo SAX Web: [banco, tabela, coluna, descrição, condição extra] */
const VINCULOS_CANCELAMENTO = [
	['principal', 'comis_pgto', 'COD_NF', 'comissão já paga', "(IFNULL(comis_paga, 0) > 0 OR DATA_PGTO >= '1900-01-01')"],
	['principal', 'cad_nf', 'NF_DEVOLVIDA', 'devolução lançada para esta nota', "CANCELADA <> 'S'"],
	['financeiro', 'caixa_mvto_credito_cliente_nf', 'NOTA_FISCAL_ID', 'crédito do cliente usado no caixa'],
	['financeiro', 'cheques', 'CHAVE_MVTO', 'cheques recebidos'],
	['financeiro', 'che_emit', 'CHAVE_MVTO', 'cheques emitidos'],
	// A guia aponta para a conta a pagar, que sai no cancelamento: sem isto o banco recusaria depois de a SEFAZ já ter cancelado
	['principal', 'gnre', 'NOTA_FISCAL_ID', 'guia GNRE transmitida', exclusao.GNRE_TRANSMITIDA],
];

/** Nota com o que o cancelamento precisa (cabeçalho, documento eletrônico, títulos). null se não existe. */
async function lerNota(codigo) {
	const [n] = await exclusao.lerNotas([num(codigo)]);
	if (!n) return null;
	const [extra] = await consultar(`SELECT IFNULL(CANCELADA, 'N') AS cancelada, TRIM(IFNULL(SITUACAO_NFSE, '')) AS situacao_nfse,
		DATE_FORMAT(DATA_EMISSAO, '%Y-%m-%d') AS emissao, TRANSACAO AS transacao
		FROM ${P()}_principal.cad_nf WHERE CODIGO = :codigo`, { codigo: num(codigo) });
	Object.assign(n, extra || {});
	n.titulos = await exclusao.titulosDaNota(n.codigo);
	n.guiasGnre = await exclusao.guiasGnre(n.codigo);
	return n;
}

/**
 * O que acontece no órgão: { acao: 'sysnf' | 'nenhuma' | 'ja_cancelada', tipo, nome } ou { motivo } quando a nota não
 * pode ser cancelada pelo SAX Web. `documento` = roteador do SysNF (services/fiscal/sysnf/roteador.js).
 */
function caminhoNoOrgao(doc) {
	if (!doc || !doc.tipo) return { acao: 'nenhuma' }; // série sem documento eletrônico: só no SAX
	const nome = doc.nome || doc.tipo;
	const s = texto(doc.situacao).toUpperCase() || 'N';
	if (s === 'C') return { acao: 'ja_cancelada', tipo: doc.tipo, nome };
	if (s === 'A') {
		if (doc.usa_sysnf) return { acao: 'sysnf', tipo: doc.tipo, nome };
		return { motivo: `a ${nome} está autorizada e a empresa não a emite pelo SysNF: cancele no MaestriaTech desktop` };
	}
	if (s === 'D') return { motivo: `a ${nome} foi denegada: trate no MaestriaTech desktop` };
	if (s === 'T' || s === 'P') return { motivo: `a ${nome} está aguardando a resposta do órgão: consulte a situação antes de cancelar` };
	// N (não transmitida) ou R (rejeitada): não há o que cancelar no órgão; o desktop tentaria e pararia
	return { motivo: `a ${nome} não foi autorizada (${s === 'R' ? 'rejeitada' : 'não transmitida'}): use Excluir no Gerenciador de faturamentos ou Estornar na ordem` };
}

/** Motivos que impedem cancelar (lista vazia = pode). Não grava nada. */
async function motivosDaNota(nota, doc) {
	const motivos = [];
	if (texto(nota.ent_sai).toUpperCase() === 'E') motivos.push('nota de entrada: cancele no MaestriaTech desktop');
	const orgao = caminhoNoOrgao(doc);
	if (orgao.motivo) motivos.push(orgao.motivo);
	// Já cancelada no órgão: o cancelamento é fato, e concluir no SAX continua liberado com o mês fechado
	if (orgao.acao !== 'ja_cancelada') motivos.push(...(await travaFiscal.motivosNotas(nota.codigo)).values());

	for (const [banco, tabela, coluna, descricao, extra] of VINCULOS_CANCELAMENTO) {
		if (!(await existe(banco, tabela))) continue;
		const [l] = await consultar(`SELECT 1 AS achou FROM ${tab(banco, tabela)} WHERE ${coluna} = :codigo ${extra ? `AND ${extra}` : ''} LIMIT 1`, { codigo: nota.codigo });
		if (l) motivos.push(descricao);
	}
	if (await existe('financeiro', 'cred_clie')) {
		const creditos = await exclusao.creditosDaNota(nota.codigo);
		if (creditos.length) {
			const mapa = await credito.usos(null, creditos);
			const usados = creditos.filter((c) => (mapa.get(c) || { baixas: [] }).baixas.length);
			if (usados.length) motivos.push(`crédito do cliente gerado pela nota já usado numa baixa (lançamento ${usados.join(', ')})`);
		}
	}
	// Títulos: os que a nota gerou (excluídos) não podem ter baixa nem cobrança; os que existiam antes dela só são desligados
	const pago = (t) => num(t.pago) || num(t.valor_pago) > 0;
	const gerados = nota.titulos.filter((t) => !num(t.preservar));
	const pagos = gerados.filter(pago);
	if (pagos.length) motivos.push(`título(s) já pago(s): ${pagos.map((t) => t.documento || t.codigo).join(', ')} (estorne a baixa antes)`);
	const contratoPagos = nota.titulos.filter((t) => pago(t) && num(t.preservar) && !num(t.recebimento));
	if (contratoPagos.length) motivos.push(`título da parcela do contrato já recebido: ${contratoPagos.map((t) => t.documento || t.codigo).join(', ')} (estorne a baixa antes)`);
	const responsavel = await estornoPedido.titulosResponsavelBaixados(nota.codigo).catch(() => []);
	if (responsavel.length) motivos.push(`título(s) do responsável financeiro já pago(s): ${responsavel.map((t) => t.DOCUMENTO || t.CODIGO).join(', ')}`);
	for (const [banco, tabela, coluna, descricao, tipo, colunaTipo] of exclusao.VINCULOS_TITULO) {
		if (!(await existe(banco, tabela))) continue;
		for (const t of gerados.filter((x) => !tipo || x.tipo === tipo)) {
			const [l] = await consultar(`SELECT 1 AS achou FROM ${tab(banco, tabela)} WHERE ${coluna} = :codigo ${colunaTipo ? `AND ${colunaTipo} = :tipo` : ''} LIMIT 1`,
				{ codigo: t.codigo, tipo: t.tipo });
			if (l) { motivos.push(`título ${t.documento || t.codigo} com ${descricao}`); break; }
		}
	}
	const balanco = await exclusao.balancoPosterior(nota);
	if (balanco) motivos.push(`balanço ${balanco.codigo} encerrado em ${balanco.encerramento}, depois da nota, abrange produtos dela`);
	return [...new Set(motivos)];
}

/**
 * Analisa uma nota: { nota, documento, orgao, ignorada, motivos, pode }. `ignorada` = já cancelada (CANCELADA = 'S').
 * `opcoes.roteador` (testes) substitui o roteador do SysNF.
 */
async function analisar(codigo, opcoes = {}) {
	const nota = await lerNota(codigo);
	if (!nota) throw new ErroCancelamento(404, `Faturamento ${num(codigo)} não encontrado.`);
	const roteador = opcoes.roteador || require('../fiscal/sysnf/roteador');
	const doc = await roteador.documento(nota.codigo);
	const resumo = {
		codigo: num(nota.codigo), numero: num(nota.numero_nf), serie: texto(nota.serie_nome), filial: num(nota.filial),
		documento: exclusao.documentoNota(nota), total: num(nota.total_nf), emissao: texto(nota.emissao),
		eletronico: doc && doc.tipo ? { tipo: doc.tipo, nome: doc.nome, situacao: texto(doc.situacao), sysnf: !!doc.usa_sysnf } : null,
	};
	if (texto(nota.cancelada).toUpperCase() === 'S') return { nota, resumo, documento: doc, orgao: { acao: 'nenhuma' }, ignorada: true, motivos: [], pode: false };
	const motivos = await motivosDaNota(nota, doc);
	return { nota, resumo, documento: doc, orgao: caminhoNoOrgao(doc), ignorada: false, motivos, pode: !motivos.length };
}

/** Cancela no órgão pelo SysNF (com o cliente HTTP/ambiente dos testes, se vierem). */
async function cancelarNoOrgao(nota, orgao, justificativa, { http, env } = {}) {
	if (orgao.acao !== 'sysnf') return null;
	const sysnf = require('../fiscal/sysnf');
	const servico = orgao.tipo === 'nfse' ? sysnf.nfse : sysnf[orgao.tipo];
	try {
		return await servico.cancelar(nota.codigo, orgao.tipo === 'nfse' ? { motivo: 1, justificativa } : { justificativa }, { http, env });
	} catch (e) {
		const msg = texto(e && e.message).replace(/<[^>]+>/g, ' ');
		throw new ErroCancelamento(e && e.status && e.status < 500 ? e.status : 502, `O órgão não cancelou a ${orgao.nome}: ${msg || 'erro desconhecido'}.`);
	}
}

/** Colunas do cad_nf (nem todo banco tem as do cancelamento). */
const colunasCadNf = bancoEmpresa.porEmpresa(() => ({ lista: null }));
async function colunasDaNota() {
	const cache = colunasCadNf();
	if (!cache.lista) {
		const l = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_nf'`, { banco: `${P()}_principal` }).catch(() => []);
		cache.lista = new Set(l.map((x) => String(x.c).toUpperCase()));
	}
	return cache.lista;
}

/** Passo 2: desfaz no SAX o que a nota fez, numa transação (FuncoesVendas.pas l. 11380-12450). */
async function desfazer(nota, { justificativa, req, noOrgao }) {
	const codigo = num(nota.codigo);
	const colunas = await colunasDaNota();
	return db_principal.transaction(async (transaction) => {
		// Sem passar pelo órgão, o mês fiscal é conferido de novo (pode ter sido fechado depois da análise)
		if (!noOrgao) await travaFiscal.exigirNotas(codigo, 'cancelar a nota', (m) => new ErroCancelamento(409, m), transaction);
		// Estoque de volta pela rotina única; o item fica na nota, cancelado
		const itens = await consultar(`SELECT CODIGO FROM ${P()}_principal.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = 'F' AND IFNULL(CANCELADA, 'N') <> 'S'`, { codigo }, transaction);
		await estoque.estornarVarios(itens.map((i) => i.CODIGO), {
			transaction, req, documento: { tipo: 'NOTA', chave: codigo }, observacao: 'cancelamento do faturamento', manterCancelado: true,
		});
		for (const [banco, tabela, coluna] of [['principal', 'mvto_saldos', 'CHAVE_MVTO'], ['principal', 'ref_mvto', 'MOVIMENTACAO']]) {
			if (await existe(banco, tabela)) await executar(`DELETE FROM ${tab(banco, tabela)} WHERE ${coluna} = :codigo`, { codigo }, transaction);
		}
		if (await existe('principal', 'produtos_locados')) await locacaoSerie.desfazerNota(codigo, { transaction });
		// Pedido: volta o que a nota levou (antes de apagar títulos e vínculos)
		await estornoPedido.devolverPedidos(codigo, transaction);
		if (await existe('principal', 'fatur_ordem')) await exclusao.desligarDaOrdem(codigo, transaction);
		if (await existe('financeiro', 'cred_clie')) {
			await credito.excluirDaNota(transaction, { nota: codigo, codigos: await exclusao.creditosDaNota(codigo, transaction) });
		}
		if (await existe('financeiro', 'cred_forn')) await exclusao.estornarCreditoFornecedor(nota, transaction);
		if (await existe('principal', 'gnre')) await executar(`DELETE FROM ${P()}_principal.gnre WHERE NOTA_FISCAL_ID = :codigo`, { codigo }, transaction);
		nota.contaCorrente = await contaCorrenteVendedor.estornar(transaction, { nota: codigo, usuario: num(req && req.userId) });
		// Títulos: os que existiam antes da nota só perdem a ligação; os gerados por ela (em aberto) saem
		await executar(`UPDATE ${P()}_financeiro.ct_receb SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :codigo AND ${await exclusao.condicaoTituloPreservado()}`, { codigo }, transaction);
		if (await existe('financeiro', 'ct_rateio')) {
			await executar(`DELETE FROM ${P()}_financeiro.ct_rateio WHERE PAGAR_ID IN (SELECT CODIGO FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo)
				OR RECEBER_ID IN (SELECT CODIGO FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo)`, { codigo }, transaction);
		}
		await executar(`DELETE FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo`, { codigo }, transaction);
		await executar(`DELETE FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo`, { codigo }, transaction);
		// Serviços ficam na nota, cancelados; vínculos que o desktop apaga no cancelamento
		await executar(`UPDATE ${P()}_principal.mvto_servicos SET CANCELADA = 'S' WHERE CHAVE_MVTO = :codigo`, { codigo }, transaction).catch(() => null);
		const apagar = [
			['principal', 'fatur_refer', 'REFERENCIADOR'], ['principal', 'adic_fatur', 'FATUR'], ['principal', 'di_fatur', 'FATUR'],
			['principal', 'comis_ger', 'COD_NF'], ['principal', 'comis_pgto', 'COD_NF', "IFNULL(comis_paga, 0) = 0 AND (DATA_PGTO IS NULL OR DATA_PGTO < '1900-01-01')"],
			['principal', 'shp_fatur_ordem', 'ID_FATUR'],
		];
		for (const [banco, tabela, coluna, extra] of apagar) {
			if (await existe(banco, tabela)) await executar(`DELETE FROM ${tab(banco, tabela)} WHERE ${coluna} = :codigo ${extra ? `AND ${extra}` : ''}`, { codigo }, transaction);
		}
		if (await existe('principal', 'shp_extras')) await executar(`UPDATE ${P()}_principal.shp_extras SET ID_FATUR = 0 WHERE ID_FATUR = :codigo`, { codigo }, transaction);
		// Cabeçalho: cancelada, com a data, a justificativa e quem cancelou (quando o banco tem as colunas)
		const sets = ["CANCELADA = 'S'", 'DATA_CANCELAMENTO = CURDATE()'];
		const valores = { codigo };
		if (colunas.has('JUSTIFICATIVA_CANCELAMENTO')) { sets.push('JUSTIFICATIVA_CANCELAMENTO = :justificativa'); valores.justificativa = justificativa; }
		if (colunas.has('VENDEDOR_ID_CANCELAMENTO')) { sets.push('VENDEDOR_ID_CANCELAMENTO = :usuario'); valores.usuario = num(req && req.userId); }
		await executar(`UPDATE ${P()}_principal.cad_nf SET ${sets.join(', ')} WHERE CODIGO = :codigo`, valores, transaction);
		await exclusao.desmarcarDevolvida(nota, transaction);
		// WMS: o que a nota tirou dos endereços do armazém volta (só com o recurso ligado e histórico da nota)
		return wms.desfazerDaNota(codigo, { transaction, entSaiNota: texto(nota.ent_sai) || 'S' });
	});
}

/** Auditoria do cancelamento: a nota (situação e justificativa), os títulos e o log do desktop. */
async function auditar(req, nota, { justificativa, orgao }) {
	const auditoria = require('../../utils/auditoria');
	const descricao = `nº ${num(nota.numero_nf)} (empresa ${num(nota.filial)}, série ${texto(nota.serie_nome) || num(nota.serie)})`;
	await auditoria.registrar(req, {
		tabela: 'cad_nf', entidade: 'Faturamento', registroId: num(nota.codigo), acao: 'A',
		rotulos: { situacao: 'Situação', justificativa: 'Justificativa do cancelamento', orgao: 'Cancelamento no órgão' },
		antes: { situacao: 'Ativa', justificativa: '', orgao: '' },
		depois: {
			situacao: 'Cancelada', justificativa,
			orgao: orgao.acao === 'sysnf' ? `${orgao.nome} cancelada pelo SysNF` : (orgao.acao === 'ja_cancelada' ? `${orgao.nome} já estava cancelada no órgão` : 'sem documento eletrônico'),
		},
		descricao: `Faturamento ${descricao} cancelado`,
	});
	for (const g of nota.guiasGnre || []) {
		await auditoria.registrar(req, {
			tabela: 'gnre', entidade: 'Guia GNRE', registroId: g.id, acao: 'E', rotulos: { imposto: 'Imposto', conta: 'Conta a pagar' },
			antes: { imposto: g.imposto, conta: g.conta }, descricao: `excluída com o cancelamento do faturamento ${descricao}`,
		});
	}
	for (const t of nota.titulos) {
		const preservado = num(t.preservar);
		await auditoria.registrar(req, {
			tabela: t.tipo === 'P' ? 'ct_pagar' : 'ct_receb', entidade: t.tipo === 'P' ? 'Conta a pagar' : 'Conta a receber',
			registroId: t.codigo, acao: preservado ? 'A' : 'E',
			rotulos: { documento: 'Documento', valor: 'Valor', nota: 'Faturamento' },
			antes: preservado ? { nota: descricao } : { documento: t.documento, valor: t.valor },
			depois: preservado ? { nota: '' } : undefined,
			descricao: preservado ? `doc. ${t.documento} - desligado do faturamento ${descricao} cancelado` : `doc. ${t.documento} - excluído com o cancelamento do faturamento ${descricao}`,
		});
	}
	const valor = num(nota.total_nf).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	await auditoria.logDesktop(req, '5', `CANCELAMENTO DO FATURAMENTO - Número: ${exclusao.documentoNota(nota)}; Empresa: ${num(nota.filial)}; Tipo: ${texto(nota.ent_sai) || 'S'}; Transação: ${num(nota.transacao)}; Cliente/Fornec.: ${num(nota.codigo_cli_for)}; Valor: ${valor} (MaestriaTech)`);
}

/**
 * Cancela uma nota: confere (409 com os motivos), cancela no órgão (SysNF) e desfaz no SAX. Devolve
 * { codigo, documento, situacao: 'cancelada' | 'ja_cancelada', orgao, avisos }.
 * opcoes: { justificativa, req, http, env, roteador } (http/env/roteador só nos testes).
 */
async function cancelar(codigo, opcoes = {}) {
	const justificativa = justificativaValida(opcoes.justificativa);
	const a = await analisar(codigo, opcoes);
	if (a.ignorada) return { codigo: a.resumo.codigo, documento: a.resumo.documento, situacao: 'ja_cancelada', orgao: null, avisos: ['A nota já estava cancelada.'] };
	if (!a.pode) throw new ErroCancelamento(409, `O faturamento ${a.resumo.documento} não pode ser cancelado pelo MaestriaTech: ${a.motivos.join('; ')}.`, { motivos: a.motivos });
	const noOrgao = await cancelarNoOrgao(a.nota, a.orgao, justificativa, opcoes);
	let armazem;
	try {
		armazem = await desfazer(a.nota, { justificativa, req: opcoes.req, noOrgao: noOrgao || a.orgao.acao === 'ja_cancelada' });
	} catch (e) {
		if (noOrgao || a.orgao.acao === 'ja_cancelada') {
			const msg = texto(e && e.message);
			throw new ErroCancelamento(e && e.status && e.status < 500 ? e.status : 500,
				`A ${a.orgao.nome} ${a.resumo.documento} está cancelada no órgão, mas o MaestriaTech não conseguiu desfazer o faturamento (${msg || 'erro desconhecido'}). Corrija e cancele de novo: o órgão não é chamado outra vez.`,
				{ cancelada_no_orgao: true });
		}
		throw e;
	}
	await auditar(opcoes.req, a.nota, { justificativa, orgao: a.orgao });
	await contaCorrenteVendedor.registrarLogs(opcoes.req, a.nota.contaCorrente, 'cancelamento do faturamento');
	await wms.registrarLogs(opcoes.req, (armazem && armazem.logs) || []);
	return {
		codigo: a.resumo.codigo, documento: a.resumo.documento, situacao: 'cancelada',
		orgao: a.orgao.acao === 'sysnf' ? { documento: a.orgao.nome, ...noOrgao } : null,
		avisos: [
			...(armazem && armazem.linhas ? [`Armazém (WMS): o endereçamento de ${armazem.linhas} item(ns) da nota foi desfeito.`] : []),
			...((armazem && armazem.avisos) || []),
		],
	};
}

module.exports = { analisar, cancelar, caminhoNoOrgao, motivosDaNota, justificativaValida, ErroCancelamento, JUSTIFICATIVA_MIN, JUSTIFICATIVA_MAX };
