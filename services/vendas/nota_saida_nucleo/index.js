const b = require('../../financeiro/baixa/banco');
const VendNf = require('../../../models/financeiro/vend_nf');
const agrupamento = require('../../financeiro/agrupamento');
const helper = require('../../../utils/helper.util');
const { paraLatin1 } = require('../../../utils/latin1');
const regras = require('./regras');
const colunas = require('./colunas');

/*
 * Núcleo comum das notas de saída (etapa 2 do faturamento de saída, decisão 2 aprovada em 05/12/2026,
 * docs/faturamento_saida/02_nota_saida_manual.md): o que o faturar pedido (services/vendas/faturar_pedido, etapa 1) e a
 * nota de saída manual (services/vendas/nota_saida) gravam do mesmo jeito.
 *
 *   gravarTitulosReceber(t, ...)   títulos a receber das parcelas, com o responsável financeiro pelo agrupamento
 *   gravarVendedores(t, nota, [...])  vend_nf na ordem
 *   conferirCredito({ ... })       bloqueio de venda do cliente (services/vendas/bloqueio_venda) e a liberação
 *   datasDeCompra(t, { ... })      primeira e última compra do cliente (e da rede/grupo)
 *   gerarComissoes({ ... })        comissões pelo motor do Gerador de comissões (na transação de quem chama, ou depois)
 *   regras, colunas                funções puras e INSERT/UPDATE só nas colunas existentes
 *
 * A nota em si (cad_nf, itens pela rotina única de estoque, tributos) usa services/financeiro/nota_nucleo.js.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const { arred } = regras;

/**
 * Títulos a receber da nota (ct_receb), um por parcela. Com responsável financeiro, para cada parcela o título do
 * cliente fica ligado à nota como origem do agrupamento (AGRUP_DESTINO = grupo) e o do responsável é o cobrado
 * (CHAVE_MVTO = 0, AGRUP_ORIGEM = grupo), como o agrupamento e o desktop (FuncoesVendas.pas l. 8452-8560). O número do
 * grupo é reservado por quem chama (agrupamento.comTrava('R', ...)).
 * @param {object} t transação
 * @param {object} p { filial, cliente, responsavel, nota, numero, serie: { CODIGO, NOME }, plano, depart, vendedor,
 *   historico, projeto, atividade, moeda, indiceMoeda (cotação: grava o índice e o valor convertido, como o desktop em
 *   FuncoesVendas.pas l. 8345-8359), empresa (linha de empresas), hoje, parcelas: [{ parcela, valor, vencimento,
 *   tipo_recebimento, origem?, acrescimo?, historico? (senão o da nota) }] }
 * @returns {Promise<Array<{ codigo, cliente, responsavel?, parcela, valor, vencimento, documento }>>}
 */
async function gravarTitulosReceber(t, p) {
	const emp = p.empresa || {};
	const serieNome = texto(p.serie && p.serie.NOME);
	const total = p.parcelas.length;
	const gravados = [];
	for (const parc of p.parcelas) {
		const grupo = p.responsavel ? await agrupamento.proximoGrupo(t, 'R') : 0;
		const base = {
			FILIAL: p.filial, DOCUMENTO: regras.documentoTitulo(serieNome, p.numero, parc.parcela, total), VALOR: arred(parc.valor),
			ACRESCIMO: arred(parc.acrescimo), VENCIMENTO: parc.vencimento,
			TIPO_EQUIFAX: ['0', '1', '2'].includes(texto(emp.TIPO_EQUIFAX)) ? texto(emp.TIPO_EQUIFAX) : '0',
			HISTORICO: Buffer.from(paraLatin1(parc.historico || p.historico || ''), 'latin1'), CENTRO_CUSTO: num(p.plano), SERIE: num(p.serie && p.serie.CODIGO),
			DEPART: num(p.depart), VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: num(parc.tipo_recebimento),
			IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N', VENDEDOR: num(p.vendedor) || null, DATA_LANCAMENTO: p.hoje.data, DESCONTO: 0, JUROS: 0,
			PARCELA: parc.parcela, NUM_BLOQUETO: '', DATA_DESCONTO: '0000-00-00', CONTA_DESCONTO: 0, INADIMPLENCIA: '0000-00-00',
			CARTORIO: '0000-00-00', CAUCAO: '0000-00-00', COD_CAIXA: 0, OBS_PERDIDO: '', COMPETENCIA: p.hoje.competencia,
			ID_PROJETO: num(p.projeto) || null, ID_ATIVIDADE: num(p.atividade) || null, PARCELA_ID: parc.origem || null,
			MOEDA_ID: num(p.moeda) || null,
			indice_moeda: num(p.moeda) && num(p.indiceMoeda) > 0 ? num(p.indiceMoeda) : null,
			VALOR_MOEDA_CONVERTIDO: num(p.moeda) && num(p.indiceMoeda) > 0 ? arred(num(parc.valor) / num(p.indiceMoeda)) : null,
		};
		const codigo = await colunas.inserir(t, b.FIN, 'ct_receb', { ...base, CLIENTE: num(p.cliente), CHAVE_MVTO: p.nota, AGRUP_ORIGEM: 0, AGRUP_DESTINO: grupo });
		gravados.push({ codigo, cliente: num(p.cliente), parcela: parc.parcela, valor: arred(parc.valor), vencimento: parc.vencimento, documento: base.DOCUMENTO });
		if (p.responsavel) {
			const codResp = await colunas.inserir(t, b.FIN, 'ct_receb', {
				...base, CLIENTE: num(p.responsavel), CHAVE_MVTO: 0, AGRUP_ORIGEM: grupo, AGRUP_DESTINO: 0, RESPONSAVEL_FINANCEIRO_ID: undefined,
			});
			gravados.push({ codigo: codResp, cliente: num(p.responsavel), responsavel: true, parcela: parc.parcela, valor: arred(parc.valor), vencimento: parc.vencimento, documento: base.DOCUMENTO });
		}
	}
	return gravados;
}

/** Vendedores da nota (vend_nf) na ordem; repetidos e zerados ficam de fora. */
async function gravarVendedores(t, nota, vendedores) {
	const lista = [...new Set((vendedores || []).map(num).filter(Boolean))];
	for (const [i, vend] of lista.entries()) await VendNf.create({ cod_nf: nota, vendedor: vend, seq: i + 1 }, { transaction: t });
	return lista;
}

/** Erro do bloqueio de venda (409) com os motivos e a permissão que libera. */
class ErroCredito extends Error {
	constructor(conferencia, podeLiberar, permissao) {
		super('Venda bloqueada para este cliente.');
		this.status = 409;
		this.erros = conferencia.motivos || [];
		this.extra = { codigo: 'credito', motivos: conferencia.motivos || [], pode_liberar: !!podeLiberar, permissao: podeLiberar ? null : permissao };
	}
}

/**
 * Bloqueio de venda do cliente (services/vendas/bloqueio_venda, conferência do desktop BloqueiaVenda/LiberaVenda).
 * Bloqueado: lança ErroCredito (409) com os motivos; quem tem a permissão (ou é supervisor) libera mandando `liberar`.
 * Item em permuta (recusado) não tem liberação. Sem a conferência disponível, devolve null.
 * @param {object} p { entrada (para conferirFaturamento), req, transaction, permissao: { codigo, nome }, liberar }
 * @returns {Promise<object|null>} a conferência (com `liberado: true` quando liberada)
 */
async function conferirCredito({ entrada, req, transaction, permissao, liberar = false, autorizado = false }) {
	const bloqueio = require('../bloqueio_venda');
	if (typeof bloqueio.conferirFaturamento !== 'function') return null;
	const conferencia = await bloqueio.conferirFaturamento(entrada, { transaction });
	if (!conferencia || !conferencia.bloqueado) return conferencia;
	// autorizado: liberação feita na hora por um supervisor (SAX PDV, senha na estação)
	const podeLiberar = !conferencia.recusado && (autorizado || await helper.verificarPermissao(permissao.codigo, req && req.userId));
	if (liberar && podeLiberar) return { ...conferencia, liberado: true };
	throw new ErroCredito(conferencia, podeLiberar, permissao);
}

/** Avisos do crédito que não impedem gravar (aviso do bloqueio e a liberação manual). */
function avisosCredito(credito) {
	const avisos = [];
	if (credito && credito.aviso && !credito.bloqueado) avisos.push(`Atenção ao crédito do cliente: ${(credito.motivos || []).join(' ')}`.trim());
	if (credito && credito.liberado) avisos.push('Venda liberada manualmente apesar do bloqueio do cliente.');
	return avisos;
}

/**
 * Primeira e última compra do cliente e, com ATUALIZA_DATA_COMPRA_REDE_GRUPO, a última compra da rede/grupo — com a
 * data da nota nos dois (o desktop gravava a da rede com a data de hoje, defeito não copiado).
 */
async function datasDeCompra(t, { cliente, total, hoje, atualizaRede = false }) {
	const c = num(cliente);
	if (!c) return;
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET PRIMEIRA_COMPRA = :data, VALOR_PRIM_COMPRA = :valor
		WHERE CODIGO = :cliente AND (PRIMEIRA_COMPRA IS NULL OR PRIMEIRA_COMPRA <= '1899-12-30')`, { data: hoje.data, valor: arred(total), cliente: c }, t);
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET ULTIMA_COMPRA = :data, VALOR_ULT_COMPRA = :valor WHERE CODIGO = :cliente`, { data: hoje.data, valor: arred(total), cliente: c }, t);
	if (atualizaRede) {
		const [cli] = await b.consultar(`SELECT REDE_GRUPO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: c }, t);
		if (cli && num(cli.REDE_GRUPO) > 0) {
			await b.executar(`UPDATE ${b.PUB()}.cad_clie SET ULTIMA_COMPRA = :data WHERE REDE_GRUPO = :rede`, { data: hoje.data, rede: num(cli.REDE_GRUPO) }, t);
		}
	}
}

/**
 * Comissões das notas pelo motor do Gerador de comissões (services/vendas/comissao_motor).
 *  - com `transaction`: na transação de quem chama (nota manual, decisão 3 da etapa 2: tudo ou nada) — falha desfaz a
 *    nota; o log de usuário das comissões é gravado por `registrarLogs` depois do commit;
 *  - sem: depois da nota gravada (faturar pedido, etapa 1) — falha vira aviso, como antes.
 * `pedidos` (com COMIS_ORC): as comissões do pedido, sempre depois (motor do pedido).
 * @returns {Promise<{ avisos: string[], resultado: object|null }>}
 */
async function gerarComissoes({ notas, req = null, transaction = null, pedidos = [] }) {
	const motor = require('../comissao_motor');
	if (transaction) {
		const resultado = await motor.gerar({ notas, req, transaction, registrar: false });
		return { avisos: [], resultado };
	}
	try {
		const resultado = await motor.gerar({ notas, req });
		if (pedidos.length) await require('../comissao_motor/pedido').gerarPedidos({ pedidos, req });
		return { avisos: [], resultado };
	} catch (e) {
		console.error('Nota de saída: comissões não geradas', e && e.message);
		return { avisos: ['A nota foi gravada, mas as comissões não foram geradas agora: gere pelo Gerador de comissões.'], resultado: null };
	}
}

/** Log de usuário das comissões geradas na transação da nota (depois do commit; falha só vai para o console). */
async function registrarLogsComissoes(req, resultado) {
	if (!req || !resultado) return;
	const motor = require('../comissao_motor');
	for (const um of resultado.notas || []) {
		if (['gerada', 'cancelada', 'sem_comissao'].includes(um.situacao)) await motor.registrarLog(req, um).catch((e) => console.error('Log das comissões', e && e.message));
	}
}

module.exports = {
	regras, colunas, gravarTitulosReceber, gravarVendedores, conferirCredito, avisosCredito, ErroCredito, datasDeCompra, gerarComissoes,
	registrarLogsComissoes,
};
