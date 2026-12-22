const b = require('../baixa/banco');
const contasAcesso = require('../contas_acesso');
const filiais = require('../../../utils/filiais_usuario');
const tetoGastos = require('../teto_gastos');
const regras = require('./regras');

/*
 * Transferir plano financeiro (TFRM_TransfereMovimentoContas do desktop, FINANCEIRO/forms_cadastro/
 * u_transferemovimentocontas.pas): leitura dos registros do plano de origem, análise e gravação.
 *
 * O plano financeiro fica na coluna CENTRO_CUSTO de ct_receb, ct_pagar e mv_conta (DEPART é o centro de custo).
 * contas_mvtos liga o título ao lançamento da baixa. Quem chama informa o que o usuário vê (`acesso`), montado no
 * controller com as mesmas regras das listagens de Recebimentos e de Pagamentos.
 */

const { LIMITE, TIPOS, n, milhar } = regras;
const LOTE = 1000;
const TABELA = { R: 'ct_receb', P: 'ct_pagar', L: 'mv_conta' };
const NOME = { R: 'recebimento', P: 'pagamento', L: 'lançamento de conta' };
const ALCADA_ABERTA = ['A', 'P', 'R', 'AP'];

class ErroTransferirPlano extends Error {
	constructor(status, mensagem, detalhes = {}) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));
const lista = (codigos) => (codigos.length ? codigos.map(Number).join(',') : '-1');
const data = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), '')`;
const nomePessoa = (a, b2) => `COALESCE(NULLIF(TRIM(${a}), ''), TRIM(${b2}))`;

async function lerPlano(codigo, t) {
	if (!codigo) return null;
	const [p] = await b.consultar(`SELECT CODIGO codigo, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome, COD_CONTABIL cod_contabil, TIPO tipo, ATIVO ativo, RECEITA_DESPESA receita_despesa
		FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :codigo`, { codigo }, t);
	return p || null;
}

const temRateioCache = new Map(); // mv_conta_rateio não existe em todas as bases
async function temRateioDeLancamento() {
	const banco = String(b.FIN());
	if (!temRateioCache.has(banco)) {
		const [l] = await b.consultar(`SELECT COUNT(*) q FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'mv_conta_rateio'`, { banco });
		temRateioCache.set(banco, n(l && l.q) > 0);
	}
	return temRateioCache.get(banco);
}

// Pago ou recebido: com valor pago ou com data de baixa (quitado só com desconto)
const condicaoSituacao = (situacao, t) => {
	const pago = `(IFNULL(${t}.VALOR_PAGO, 0) <> 0 OR ${t}.DATA_PGTO > '1900-01-01')`;
	return situacao === 'pagos' ? ` AND ${pago}` : situacao === 'abertos' ? ` AND NOT IFNULL(${pago}, 0)` : '';
};

/** Condições dos títulos de um tipo (null = o tipo não entra neste pedido). */
function condicaoTitulos(tipo, pedido, acesso) {
	const t = TABELA[tipo];
	if (!pedido.tipos.includes(tipo) || !acesso[tipo]) return null;
	// Só o cliente (ou só o fornecedor) escolhido deixa apenas o lado dele, como no relatório de rateios
	const pessoa = tipo === 'R' ? pedido.cliente : pedido.fornecedor;
	if (!pessoa && (pedido.cliente || pedido.fornecedor)) return null;
	const partes = [`${t}.CENTRO_CUSTO = :origem`, `${t}.DATA_LANCAMENTO BETWEEN :ini AND :fim`, ...acesso[tipo]];
	if (pedido.filial) partes.push(`${t}.FILIAL = :filial`);
	if (pessoa) partes.push(`${t}.${tipo === 'R' ? 'CLIENTE' : 'FORNECEDOR'} = ${pessoa}`);
	return partes.join(' AND ') + acesso.filiais(`${t}.FILIAL`) + condicaoSituacao(tipo === 'R' ? pedido.receber : pedido.pagar, t);
}

/** Condições dos lançamentos escolhidos pelos filtros (null = não entram). */
function condicaoLancamentos(pedido, acesso) {
	if (!pedido.tipos.includes('L')) return null;
	const partes = ['mv_conta.CENTRO_CUSTO = :origem', 'mv_conta.DATA_MVTO BETWEEN :ini AND :fim'];
	if (pedido.filial) partes.push('c.FILIAL = :filial');
	if (pedido.conciliacao !== 'todos') partes.push(`mv_conta.CONCILIADO ${pedido.conciliacao === 'conciliados' ? '=' : '<>'} 'S'`);
	if (pedido.natureza !== 'todos') partes.push(`mv_conta.CREDITO_DEBITO = '${pedido.natureza}'`);
	// Com cliente ou fornecedor, só os lançamentos das baixas dos títulos deles
	const pessoas = [];
	if (pedido.cliente) pessoas.push(`EXISTS (SELECT 1 FROM ${b.FIN()}.contas_mvtos m JOIN ${b.FIN()}.ct_receb x ON x.CODIGO = m.CT_PAGAR_RECEB WHERE m.MVTO_CONTA = mv_conta.CODIGO AND m.PAGAR_RECEB = 'R' AND x.CLIENTE = ${pedido.cliente})`);
	if (pedido.fornecedor) pessoas.push(`EXISTS (SELECT 1 FROM ${b.FIN()}.contas_mvtos m JOIN ${b.FIN()}.ct_pagar x ON x.CODIGO = m.CT_PAGAR_RECEB WHERE m.MVTO_CONTA = mv_conta.CODIGO AND m.PAGAR_RECEB = 'P' AND x.FORNECEDOR = ${pedido.fornecedor})`);
	if (pessoas.length) partes.push(`(${pessoas.join(' OR ')})`);
	return partes.join(' AND ') + acesso.contas;
}

const valores = (p) => ({ origem: p.origem, ini: p.ini, fim: p.fim, filial: p.filial });

/** Recusa antes de ler tudo quando os filtros passam do limite. */
async function conferirLimite(pedido, condicoes, t) {
	const contagens = await Promise.all(Object.entries(condicoes).map(async ([tipo, where]) => {
		if (!where) return 0;
		const junta = tipo === 'L' ? ` JOIN ${b.FIN()}.ct_mvto c ON c.CODIGO = mv_conta.CONTA` : '';
		const [l] = await b.consultar(`SELECT COUNT(*) q FROM ${b.FIN()}.${TABELA[tipo]}${junta} WHERE ${where}`, valores(pedido), t);
		return n(l && l.q);
	}));
	excedeu(contagens.reduce((s, q) => s + q, 0));
}

function excedeu(total) {
	if (total <= LIMITE) return;
	throw new ErroTransferirPlano(422, `São ${milhar(total)} registros e a transferência atende até ${milhar(LIMITE)} por vez. Diminua o período ou use mais filtros e faça em mais de uma etapa.`, { limite: LIMITE, total });
}

async function lerTitulos(tipo, where, pedido, t) {
	if (!where) return [];
	const x = TABELA[tipo];
	const receber = tipo === 'R';
	const linhas = await b.consultar(`
		SELECT ${x}.CODIGO codigo, TRIM(${x}.DOCUMENTO) documento, ${x}.PARCELA parcela, ${x}.VALOR valor, ${x}.VALOR_PAGO valor_pago, ${x}.FILIAL filial,
		       ${data(`${x}.DATA_LANCAMENTO`)} data, ${data(`${x}.VENCIMENTO`)} vencimento, ${data(`${x}.DATA_PGTO`)} data_pagamento,
		       ${x}.CHAVE_MVTO chave_mvto, ${x}.AGRUP_DESTINO agrup_destino, ${x}.CENTRO_CUSTO plano, ${x}.DEPART depart, ${x}.ID_PROJETO id_projeto,
		       ${x}.ID_ATIVIDADE id_atividade, ${x}.COMPETENCIA competencia,
		       ${receber ? data(`${x}.DATA_DESCONTO`) : "''"} data_desconto,
		       ${receber ? nomePessoa('pe.NOME', 'pe.APELIDO') : nomePessoa('pe.RAZAO_SOCIAL', 'pe.NOME_FANTASIA')} pessoa,
		       CONCAT(${x}.FILIAL, ' - ', ${nomePessoa('e.NOME_FANTASIA', 'e.NOME_REDUZ')}) empresa,
		       (SELECT COUNT(*) FROM ${b.FIN()}.ct_rateio ra WHERE ${receber
		? `ra.RECEBER_ID = ${x}.CODIGO AND ra.PAGAR_ID = 0 AND IFNULL(ra.ORDEM_COMPRA_ID, 0) = 0`
		: `ra.PAGAR_ID = ${x}.CODIGO AND ra.RECEBER_ID = 0`}) rateios
		  FROM ${b.FIN()}.${x}
		  LEFT JOIN ${b.PUB()}.${receber ? 'cad_clie' : 'cad_forn'} pe ON pe.CODIGO = ${x}.${receber ? 'CLIENTE' : 'FORNECEDOR'}
		  LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = ${x}.FILIAL
		 WHERE ${where}
		 ORDER BY ${x}.DATA_LANCAMENTO, ${x}.CODIGO`, valores(pedido), t);
	return linhas.map((l) => ({
		...l, tipo, codigo: Number(l.codigo), valor: regras.r2(l.valor), pago: n(l.valor_pago) !== 0 || !!l.data_pagamento,
		nota: n(l.chave_mvto) > 0, agrupado: n(l.agrup_destino) > 0, descontado: !!l.data_desconto,
	}));
}

/** Lançamentos de títulos: [{ lancamento, tipo, titulo, plano }], pelo título ou pelo lançamento. */
async function lerLigacoes(filtro, t) {
	const partes = await Promise.all(['R', 'P'].map((tipo) => {
		const codigos = filtro.lancamentos || filtro.titulos[tipo];
		if (!codigos.length) return [];
		return b.consultar(`SELECT DISTINCT m.MVTO_CONTA lancamento, m.CT_PAGAR_RECEB titulo, x.CENTRO_CUSTO plano
			FROM ${b.FIN()}.contas_mvtos m JOIN ${b.FIN()}.${TABELA[tipo]} x ON x.CODIGO = m.CT_PAGAR_RECEB
			WHERE m.PAGAR_RECEB = '${tipo}' AND m.${filtro.lancamentos ? 'MVTO_CONTA' : 'CT_PAGAR_RECEB'} IN (${lista(codigos)})`, {}, t)
			.then((l) => l.map((x) => ({ lancamento: Number(x.lancamento), titulo: Number(x.titulo), plano: Number(x.plano), tipo })));
	}));
	return partes.flat();
}

async function lerLancamentos(where, pedido, acesso, direto, t) {
	const rateio = await temRateioDeLancamento();
	const linhas = await b.consultar(`
		SELECT mv_conta.CODIGO codigo, mv_conta.CONTA conta, TRIM(c.NOME) conta_nome, c.FILIAL filial, ${data('mv_conta.DATA_MVTO')} data,
		       mv_conta.CREDITO_DEBITO natureza, mv_conta.VALOR valor, LEFT(TRIM(mv_conta.HISTORICO), 250) historico, mv_conta.CENTRO_CUSTO plano,
		       mv_conta.CONCILIADO conciliado, ${data('mv_conta.DATA_CONCILIACAO')} data_conciliacao,
		       CONCAT(c.FILIAL, ' - ', ${nomePessoa('e.NOME_FANTASIA', 'e.NOME_REDUZ')}) empresa,
		       ${rateio ? `(SELECT COUNT(*) FROM ${b.FIN()}.mv_conta_rateio mr WHERE mr.MV_CONTA_ID = mv_conta.CODIGO)` : '0'} rateios
		  FROM ${b.FIN()}.mv_conta
		  LEFT JOIN ${b.FIN()}.ct_mvto c ON c.CODIGO = mv_conta.CONTA
		  LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = c.FILIAL
		 WHERE ${where}
		 ORDER BY mv_conta.DATA_MVTO, mv_conta.CODIGO`, valores(pedido), t);
	return linhas.map((l) => {
		const codigo = Number(l.codigo);
		const liberado = direto || acesso.contaLiberada({ codigo: n(l.conta), filial: n(l.filial) });
		// Conta não liberada: só o código aparece, sem valor, conta nem histórico
		if (!liberado) return { tipo: 'L', codigo, liberado, direto, valor: 0, rateios: 0 };
		return { ...l, tipo: 'L', codigo, liberado, direto, valor: regras.r2(l.valor), rateios: n(l.rateios), conciliado: l.conciliado === 'S' };
	});
}

/** Títulos a pagar em aberto na aprovação por alçada: a troca do plano reabre a aprovação (gatilho alcada_ct_pagar_bu). */
async function naAlcada(codigos, t) {
	if (!codigos.length) return new Set();
	const l = await b.consultar(`SELECT PAGAR_ID c FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID IN (${lista(codigos)}) AND SITUACAO IN (:s)`, { s: ALCADA_ABERTA }, t).catch(() => []);
	return new Set(l.map((x) => Number(x.c)));
}

/** Leitura e análise completas (prévia; e de novo dentro da transação da gravação). */
async function analisar(req, pedido, acesso, t = null) {
	const [origem, destino] = await Promise.all([lerPlano(pedido.origem, t), lerPlano(pedido.destino, t)]);
	const { problemas, avisos } = regras.conferirPlanos(pedido, origem, destino);
	if (problemas.length) throw new ErroTransferirPlano(422, problemas.join('<br>'), { erros: problemas });

	const condicoes = { R: condicaoTitulos('R', pedido, acesso), P: condicaoTitulos('P', pedido, acesso), L: condicaoLancamentos(pedido, acesso) };
	await conferirLimite(pedido, condicoes, t);
	const [receber, pagar] = await Promise.all([lerTitulos('R', condicoes.R, pedido, t), lerTitulos('P', condicoes.P, pedido, t)]);
	const titulos = [...receber, ...pagar];

	const lancamentos = condicoes.L ? await lerLancamentos(condicoes.L, pedido, acesso, true, t) : [];
	let ligacoes = [];
	if (pedido.junto) {
		const dosTitulos = await lerLigacoes({ titulos: { R: receber.map((x) => x.codigo), P: pagar.map((x) => x.codigo) } }, t);
		const lidos = new Set(lancamentos.map((l) => l.codigo));
		const faltam = [...new Set(dosTitulos.map((l) => l.lancamento))].filter((c) => !lidos.has(c));
		if (faltam.length) lancamentos.push(...await lerLancamentos(`mv_conta.CENTRO_CUSTO = :origem AND mv_conta.CODIGO IN (${lista(faltam)})`, pedido, acesso, false, t));
		if (lancamentos.length) ligacoes = await lerLigacoes({ lancamentos: lancamentos.map((l) => l.codigo) }, t);
	}

	const { itens, separados, presos } = regras.decidir({ titulos, lancamentos, ligacoes, pedido, semNota: acesso.semNota });
	excedeu(itens.length);

	const pagarAbertos = itens.filter((i) => i.tipo === 'P' && i.estado === 'muda' && !i.pago);
	const alcada = await naAlcada(pagarAbertos.map((i) => i.codigo), t);
	for (const i of pagarAbertos) i.alcada = alcada.has(i.codigo);
	if (alcada.size) {
		avisos.push(`${alcada.size === 1 ? '1 pagamento está' : `${milhar(alcada.size)} pagamentos estão`} na aprovação por alçada: a troca do plano reabre a aprovação.`);
	}
	if (separados) {
		avisos.push(`${separados === 1 ? '1 lançamento de conta fica' : `${milhar(separados)} lançamentos de conta ficam`} no plano de origem enquanto o título muda: os relatórios de caixa e os de competência vão mostrar planos diferentes.`);
	}

	if (presos) {
		avisos.push(`${presos === 1 ? '1 lançamento de conta fica' : `${milhar(presos)} lançamentos de conta ficam`} de fora porque o título continua no plano de origem (lançado fora do período, por exemplo). Para levar os dois, aumente o período; para levar só o lançamento, desligue "Manter o título e o lançamento da baixa no mesmo plano".`);
	}

	// Teto de gastos: os pagamentos em aberto entram no plano de destino (eles mesmos saem do já lançado)
	const bloqueios = pagarAbertos.length ? await tetoGastos.conferir(req, pagarAbertos.map((i) => tetoGastos.doTitulo({
		centro_custo: pedido.destino, depart: i.depart, id_projeto: i.id_projeto, id_atividade: i.id_atividade, competencia: i.competencia, valor: i.valor,
	})), { ignorar: pagarAbertos.map((i) => i.codigo), transaction: t || undefined }) : [];

	return { pedido, origem, destino, itens, avisos, bloqueios, resumo: regras.resumir(itens), esperado: regras.esperadoDe(itens) };
}

/** Texto de cada registro que mudou desde a prévia. */
function motivoDaDiferenca(d) {
	const nome = `${NOME[d.tipo]} ${d.codigo}${d.item && d.item.documento ? ` (doc. ${escapar(d.item.documento)})` : ''}`;
	if (!d.saiu) return `${nome}: entrou na seleção depois da prévia`;
	if (!d.item) return `${nome}: foi alterado ou excluído e não atende mais aos filtros`;
	return `${nome}: ${escapar(d.item.motivo || 'não muda mais')}`;
}

/** Grava numa transação só. Devolve a análise com os registros alterados. */
function efetivar(req, pedido, esperado, acesso) {
	const travar = regras.codigosPorTipo(esperado);
	return b.emTransacao(null, async (t) => {
		// Trava primeiro as linhas da prévia, sempre na mesma ordem: a leitura seguinte já vê a situação final delas
		for (const tipo of Object.keys(TIPOS)) {
			for (const parte of lotes(travar[tipo])) {
				await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.${TABELA[tipo]} WHERE CODIGO IN (${lista(parte)}) ORDER BY CODIGO FOR UPDATE`, {}, t);
			}
		}
		const r = await analisar(req, pedido, acesso, t);
		const { lista: mudaram, valorMudou } = regras.diferencas(esperado, r.itens);
		if (mudaram.length || valorMudou) {
			const linhas = mudaram.slice(0, 15).map(motivoDaDiferenca);
			throw new ErroTransferirPlano(409, `Nada foi alterado: ${mudaram.length ? `${milhar(mudaram.length)} registro(s) mudaram` : 'o valor dos registros mudou'} desde a prévia.`
				+ `${linhas.length ? `<br>${linhas.join('<br>')}` : ''}${mudaram.length > 15 ? '<br>…' : ''}<br><br>Refaça a prévia e confira antes de transferir.`, { refazer_previa: true });
		}
		if (r.bloqueios.length) throw new ErroTransferirPlano(403, new tetoGastos.ErroTetoGastos(r.bloqueios).mensagem, { erros: r.bloqueios, teto_gastos: true });
		const total = Object.keys(TIPOS).reduce((s, tipo) => s + r.esperado[tipo].length, 0);
		if (!total) throw new ErroTransferirPlano(422, 'Nenhum registro marcado para transferir.');

		for (const tipo of Object.keys(TIPOS)) {
			for (const parte of lotes(r.esperado[tipo])) {
				const afetadas = await b.executar(`UPDATE ${b.FIN()}.${TABELA[tipo]} SET CENTRO_CUSTO = :destino WHERE CODIGO IN (${lista(parte)}) AND CENTRO_CUSTO = :origem`,
					{ destino: pedido.destino, origem: pedido.origem }, t);
				if (afetadas !== parte.length) throw new ErroTransferirPlano(409, 'Nada foi alterado: os registros mudaram durante a gravação. Refaça a prévia e tente de novo.', { refazer_previa: true });
			}
		}
		return { ...r, total };
	});
}

/** Conta liberada ao usuário e de empresa liberada, sem consultar o banco a cada lançamento. */
async function acessoContas(req) {
	const [contas, empresas] = await Promise.all([contasAcesso.permitidas(req), filiais.permitidas(req)]);
	return {
		condicao: await contasAcesso.condicaoCompleta(req, 'c'),
		liberada: (c) => (contas === null || contas.includes(c.codigo)) && (empresas === null || empresas.includes(c.filial)),
	};
}

module.exports = { ErroTransferirPlano, analisar, efetivar, acessoContas, LIMITE, TABELA };
