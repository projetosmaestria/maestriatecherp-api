const b = require('../../financeiro/baixa/banco');
const credito = require('../../financeiro/baixa/credito');
const auditoria = require('../../../utils/auditoria');
const dados = require('./dados');
const calculo = require('./calculo');

/*
 * Motor de comissões sobre o faturamento (SAX desktop: Gerador de comissões, VENDAS/GeradorComissao.pas, e
 * TComissaoUtils.gerarComissao). Levantamento e decisões: docs/comissoes/levantamento_motor.md.
 *
 *   gerar({ notas, vendedor, simular, req, aoProgresso }) → { notas: [...resultado por nota], resumo }
 *
 * Cada nota é recalculada numa transação própria, com a nota travada (SELECT ... FOR UPDATE), e o cálculo é feito em
 * memória (sem a tabela temporária comis_nf — D15). Com `simular`, nada é gravado: o resultado traz o atual × o novo.
 * Com `vendedor`, só as comissões desse vendedor são recalculadas (decisão 6); a divisão da venda compartilhada continua
 * contando todos os comissionados da nota.
 * Situações por nota: gerada | simulada | paga (comissão já paga: nada muda — D1/D17) | cancelada (N8: comissões não
 * pagas removidas) | sem_comissao (transação não comissiona: comissões não pagas removidas) | data_invalida (N9) |
 * nao_encontrada | bloqueada (crédito da regra de comissão já usado numa baixa: nada muda na nota e o lote continua).
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const r2 = (v) => Math.round(n(v) * 100) / 100;
const ANO = new Date().getFullYear();
const MOTIVOS = {
	paga: 'Comissão já paga: não é recalculada.',
	cancelada: 'Faturamento cancelado ou denegado: as comissões não pagas foram removidas.',
	sem_comissao: 'A transação do faturamento não gera comissão: as comissões não pagas foram removidas.',
	data_invalida: 'Data de emissão ou de saída inválida no faturamento.',
	nao_encontrada: 'Faturamento não encontrado.',
	bloqueada: 'O crédito ao cliente gerado pela regra de comissão já foi usado numa baixa: estorne a baixa e gere de novo.',
};

const dataOk = (d) => !!d && n(String(d).slice(0, 4)) >= 1990 && n(String(d).slice(0, 4)) <= ANO + 1;
const cancelada = (cab) => t(cab.cancelada) === 'S' || ['C', 'D'].includes(t(cab.situacao_nfe));
const numeroNota = (cab) => `${String(cab.serie_nome ?? '').trim()}-${String(n(cab.numero)).padStart(9, '0')}`;

/** Situação da nota antes do cálculo (null = calcular). */
function situacao(nota, vendedor) {
	if (!nota) return 'nao_encontrada';
	const cab = nota.cabecalho;
	const alvo = (p) => !vendedor || n(p.vendedor) === n(vendedor);
	if (nota.gravadas.pagamentos.some((p) => p.paga && alvo(p))) return 'paga';
	if (cancelada(cab)) return 'cancelada';
	if (!dataOk(cab.data_emissao) || !dataOk(cab.data_saida)) return 'data_invalida';
	if (!calculo.transacaoComissiona(nota)) return 'sem_comissao';
	return null;
}

/** Totais por vendedor (base e comissão) de uma lista de comissões para pagamento. */
function porVendedor(linhas) {
	const m = new Map();
	for (const l of linhas) {
		const v = n(l.vendedor);
		const a = m.get(v) || { vendedor: v, linhas: 0, base: 0, comissao: 0 };
		m.set(v, { vendedor: v, linhas: a.linhas + 1, base: r2(a.base + n(l.base)), comissao: r2(a.comissao + n(l.comissao)) });
	}
	return [...m.values()].sort((a, b2) => a.vendedor - b2.vendedor);
}

/** Atual × novo por vendedor (os vendedores não recalculados ficam de fora). */
function comparar(gravadas, novas, vendedor) {
	const atual = porVendedor(gravadas.filter((p) => !vendedor || n(p.vendedor) === n(vendedor)));
	const novo = porVendedor(novas);
	const vendedores = [...new Set([...atual, ...novo].map((x) => x.vendedor))].sort((a, b2) => a - b2);
	return vendedores.map((v) => {
		const a = atual.find((x) => x.vendedor === v) || { linhas: 0, base: 0, comissao: 0 };
		const o = novo.find((x) => x.vendedor === v) || { linhas: 0, base: 0, comissao: 0 };
		return { vendedor: v, atual: { linhas: a.linhas, base: a.base, comissao: a.comissao }, novo: { linhas: o.linhas, base: o.base, comissao: o.comissao },
			diferenca: r2(o.comissao - a.comissao) };
	});
}

/** Insere várias linhas de uma vez. */
async function inserirVarias(tx, tabela, colunas, linhas) {
	if (!linhas.length) return;
	const repl = {};
	const valores = linhas.map((l, i) => `(${colunas.map((c, j) => { repl[`v${i}_${j}`] = l[j]; return `:v${i}_${j}`; }).join(', ')})`);
	await b.executar(`INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES ${valores.join(', ')}`, repl, tx);
}

/** Apaga as comissões não pagas dos vendedores recalculados e os créditos por regra de comissão da nota (revertendo o saldo). */
async function limpar(tx, nota, codigo, vendedor) {
	const filtro = vendedor ? 'AND VEND = :vendedor' : '';
	await b.executar(`DELETE FROM ${b.PRI()}.comis_ger WHERE COD_NF = :codigo ${filtro}`, { codigo, vendedor: n(vendedor) }, tx);
	await b.executar(`DELETE FROM ${b.PRI()}.comis_pgto WHERE COD_NF = :codigo ${filtro} AND IFNULL(comis_paga, 0) = 0
		AND (DATA_PGTO IS NULL OR DATA_PGTO < '1900-01-01')`, { codigo, vendedor: n(vendedor) }, tx);
	// D9/D20: o crédito anterior sai do saldo do cliente antes de qualquer lançamento novo
	const clientes = new Set((nota ? nota.vendedores : []).filter((v) => !vendedor || n(v.vendedor) === n(vendedor)).map((v) => n(v.cliente_id)).filter(Boolean));
	if (!clientes.size) return;
	const anteriores = (await dados.creditosDaNota(tx, codigo)).filter((c) => clientes.has(n(c.cliente)));
	// Exclusão e saldo pelo serviço de crédito da baixa (regra "Baixa de títulos" do CLAUDE.md): recusa (409) o crédito já usado numa baixa
	await credito.excluirDaNota(tx, { nota: codigo, codigos: anteriores.map((c) => n(c.codigo)) });
}

/** Grava o resultado do cálculo de uma nota (depois de limpar). */
async function gravar(tx, nota, resultado) {
	const cab = nota.cabecalho;
	const codigo = n(cab.codigo);
	await inserirVarias(tx, `${b.PRI()}.comis_ger`, ['COD_PED', 'COD_NF', 'VEND', 'ITEM', 'CHAVE', 'TIPO', 'BASE', 'COMISSAO', 'CONTA_RECEBER_ID'],
		resultado.itens.map((l) => [n(l.cod_ped), codigo, l.vendedor, l.item, l.chave, l.tipo, l.base, l.comissao, l.conta_receber]));
	await inserirVarias(tx, `${b.PRI()}.comis_pgto`,
		['COD_NF', 'VEND', 'COD_REC', 'DATA_CADASTRO', 'VENCIMENTO', 'BASE', 'COMISSAO', 'comis_paga', 'TIPO_LIB', 'DATA_LIB', 'LIBERADO'],
		resultado.pagamentos.map((p) => [codigo, p.vendedor, p.cod_rec, cab.data_saida, p.vencimento || cab.data_saida, p.base, p.comissao, 0, 'A',
			p.data_lib || '0000-00-00', p.liberado]));
	for (const v of resultado.vendNf) {
		await b.executar(`UPDATE ${b.PRI()}.vend_nf SET BASE_PROD = :base_prod, BASE_SERV = :base_serv, COMIS_PROD = :comis_prod, COMIS_SERV = :comis_serv,
			COMISSIONADO = :comissionado WHERE CODIGO = :codigo`, v, tx);
	}
	for (const c of resultado.creditos) {
		const cli = await credito.ler(tx, c.cliente);
		const nome = (cli && cli.nome) || '';
		const tipo = c.tipo === 'C' ? 'Crédito' : 'Débito';
		await credito.lancar(tx, {
			cliente: c.cliente, valor: c.valor, data: cab.data_saida, tipo: c.tipo, notaId: codigo,
			historico: `${tipo} referente ao Faturamento ${numeroNota(cab)}, Regra Comissão:  ${c.regra}, Cliente: ${c.cliente}/${nome}*recalculo`,
		});
	}
}

/** Mês de cada comissão para a faixa de valores (campo de PERIODO_COMISSAO_FAIXA_VALORES). */
function mesDaLinha(ctx, cab, p) {
	const campo = dados.CAMPO_PERIODO[ctx.parametros.PERIODO_COMISSAO_FAIXA_VALORES] || 'DATA_CADASTRO';
	const d = { DATA_CADASTRO: cab.data_saida, DATA_LIB: p.data_lib, DATA_PGTO: null, VENCIMENTO: p.vencimento || cab.data_saida }[campo];
	return d ? String(d).slice(0, 7) : '';
}

/**
 * Primeira passada da faixa de valores (como o desktop, que roda o gerador duas vezes): calcula as notas sem gravar, soma
 * a base do mês de cada vendedor (banco, sem estas notas, + o que acabou de ser calculado) e devolve a função que dá o
 * total do período de cada comissão (vendedor + nota + parcela) para a segunda passada.
 */
async function prepararFaixa(ctx, codigos, vendedor, tx = null) {
	const linhas = [];
	const regeradas = [];
	for (const codigo of codigos) {
		const nota = await dados.carregarNota(tx, ctx, codigo);
		if (situacao(nota, vendedor)) continue;
		regeradas.push(n(codigo));
		const res = calculo.calcularNota(nota, { parametros: ctx.parametros, catalogo: ctx.catalogo, vendedor });
		for (const p of res.pagamentos) linhas.push({ nota: n(codigo), vendedor: p.vendedor, cod_rec: p.cod_rec, mes: mesDaLinha(ctx, nota.cabecalho, p), base: p.base });
	}
	const vendedores = [...new Set(linhas.map((l) => l.vendedor))];
	const meses = [...new Set(linhas.map((l) => l.mes).filter(Boolean))];
	const banco = await dados.basesDoPeriodo(tx, ctx, { vendedores, meses, excluirNotas: regeradas });
	const total = new Map(banco.map((x) => [`${n(x.vendedor)}|${x.mes}`, n(x.base)]));
	for (const l of linhas) if (l.mes) total.set(`${l.vendedor}|${l.mes}`, (total.get(`${l.vendedor}|${l.mes}`) || 0) + l.base);
	const mesPorLinha = new Map(linhas.map((l) => [`${l.nota}|${l.vendedor}|${l.cod_rec}`, l.mes]));
	return (nota) => (vend, codRec) => {
		const mes = mesPorLinha.get(`${nota}|${vend}|${n(codRec)}`) || mesPorLinha.get(`${nota}|${vend}|0`);
		return mes ? (total.get(`${vend}|${mes}`) || 0) : 0;
	};
}

const faixaEmUso = (ctx) => ctx.parametros.COMISSAO_POR_FAIXA_DE_VALOR === 'S'
	&& ctx.catalogo.regras.some((r) => t(r.COMISSAO_POR_FAIXA_DE_VALOR) === 'S' && (ctx.catalogo.faixas.get(r.CODIGO) || []).length);

/**
 * Gera (ou simula) as comissões das notas. Com `transaction` (nota de saída manual, gravada numa transação só), tudo roda
 * nela e qualquer erro desfaz a nota de quem chamou; com `registrar: false`, o log de usuário fica para quem chamou
 * gravar depois do commit (registrarLog).
 */
async function gerar({ notas = [], vendedor = 0, simular = false, req = null, aoProgresso = null, transaction = null, registrar = true } = {}) {
	const codigos = [...new Set((notas || []).map(Number).filter((x) => x > 0))];
	const vend = n(vendedor);
	const ctx = await dados.contexto(transaction);
	const totalPeriodoDa = faixaEmUso(ctx) ? await prepararFaixa(ctx, codigos, vend, transaction) : () => () => 0;
	const resultados = [];
	for (const [i, codigo] of codigos.entries()) {
		const um = await b.emTransacao(transaction, async (tx) => {
			if (!simular) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_nf WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, tx);
			const nota = await dados.carregarNota(tx, ctx, codigo);
			const sit = situacao(nota, vend);
			const cab = nota ? nota.cabecalho : { codigo };
			const base = { nota: codigo, filial: n(cab.filial), numero: nota ? numeroNota(cab) : '', cliente: n(cab.cliente) };
			const atuais = nota ? nota.gravadas.pagamentos : [];
			if (sit === 'paga' || sit === 'data_invalida' || sit === 'nao_encontrada') {
				return { ...base, situacao: sit, motivo: MOTIVOS[sit], vendedores: comparar(atuais, atuais.filter((p) => !vend || n(p.vendedor) === vend), vend) };
			}
			if (sit === 'cancelada' || sit === 'sem_comissao') {
				const mantidas = atuais.filter((p) => p.paga || (vend && n(p.vendedor) !== vend));
				if (!simular) await limpar(tx, nota, codigo, vend);
				return { ...base, situacao: sit, motivo: MOTIVOS[sit], vendedores: comparar(atuais, mantidas.filter((p) => !vend || n(p.vendedor) === vend), vend) };
			}
			const res = calculo.calcularNota(nota, { parametros: ctx.parametros, catalogo: ctx.catalogo, vendedor: vend, totalPeriodo: totalPeriodoDa(codigo) });
			if (!simular) {
				await limpar(tx, nota, codigo, vend);
				await gravar(tx, nota, res);
			}
			return {
				...base, situacao: simular ? 'simulada' : 'gerada', motivo: '', vendedores: comparar(atuais, res.pagamentos, vend),
				pagamentos: res.pagamentos, itens: res.itens.length, creditos: res.creditos,
			};
		}).catch((e) => {
			// Crédito da regra de comissão já usado numa baixa (credito.excluirDaNota): a transação da nota é desfeita e o lote segue
			// (na transação de quem chamou, o erro sobe e desfaz tudo)
			if (e.status !== 409 || transaction) throw e;
			return { nota: codigo, filial: 0, numero: '', cliente: 0, situacao: 'bloqueada', motivo: [MOTIVOS.bloqueada, ...(e.detalhes || [])].join(' '), vendedores: [] };
		});
		if (registrar && !simular && req && ['gerada', 'cancelada', 'sem_comissao'].includes(um.situacao)) await registrarLog(req, um);
		resultados.push(um);
		if (aoProgresso) await aoProgresso(i + 1, codigos.length);
	}
	return { notas: resultados, resumo: resumir(resultados) };
}

function resumir(resultados) {
	const conta = {};
	for (const r of resultados) conta[r.situacao] = (conta[r.situacao] || 0) + 1;
	const soma = (campo) => r2(resultados.reduce((s, r) => s + (r.vendedores || []).reduce((x, v) => x + n(v[campo].comissao), 0), 0));
	return { total: resultados.length, situacoes: conta, comissao_atual: soma('atual'), comissao_nova: soma('novo') };
}

/** Log de usuário (log_alteracao + log do desktop), depois da gravação. */
async function registrarLog(req, um) {
	const resumo = (lado) => Object.fromEntries(um.vendedores.map((v) => [`vendedor_${v.vendedor}`,
		`${v[lado].linhas} comissão(ões), base ${v[lado].base.toFixed(2)}, comissão ${v[lado].comissao.toFixed(2)}`]));
	const rotulos = Object.fromEntries(um.vendedores.map((v) => [`vendedor_${v.vendedor}`, `Vendedor ${v.vendedor}`]));
	await auditoria.registrar(req, {
		tabela: 'comis_pgto', entidade: 'Comissões do faturamento', registroId: um.nota, acao: 'A', antes: resumo('atual'), depois: resumo('novo'), rotulos,
		descricao: `faturamento ${um.numero}, recalculadas pelo gerador`,
	});
	await auditoria.logDesktop(req, '5', `(RE)GRAVAÇÃO DAS COMISSÕES DO FATURAMENTO - Faturamento: ${um.numero} (MaestriaTech)`);
}

module.exports = {
	gerar, situacao, comparar, resumir, MOTIVOS, listarNotas: (filtros) => dados.listarNotas(null, filtros),
	// Usados pelo motor do pedido (pedido.js)
	limpar, gravar, inserirVarias, registrarLog, numeroNota,
};
