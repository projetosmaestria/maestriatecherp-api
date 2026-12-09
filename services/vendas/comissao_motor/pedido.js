const b = require('../../financeiro/baixa/banco');
const auditoria = require('../../../utils/auditoria');
const { calcularPedido } = require('../comissao_calculo/pedido');
const dados = require('./dados');
const motor = require('./index');
const pd = require('./pedido_dados');
const pc = require('./pedido_calculo');

/*
 * Motor de comissões sobre o pedido (SAX desktop: Gerador de comissões s/Pedido, VENDAS/GeradorComisOrca.pas).
 * Levantamento e decisões aprovadas em 02/12/2026: docs/comissoes/levantamento_pedido.md.
 *
 *   gerarPedidos({ pedidos, devolucoes, vendedor, simular, req, aoProgresso }) → { pedidos: [...], devolucoes, resumo }
 *
 * Cada pedido numa transação própria (P8), com o pedido e as notas dele travados (SELECT ... FOR UPDATE):
 *   1. vendedor 0 no pedido trocado pelo do cabeçalho quando há um só vendedor (decisão 9a);
 *   2. comissão de cada item pelo cálculo do desktop (comissao_calculo/pedido.js, transação e série zeradas — 3a) e
 *      gravação em comis_gerorca (uma linha por parcela, com o número dela — P4) e nos totais de vend_orca;
 *   3. passagem para as notas de venda do pedido: cada nota recebe a parte faturada nela de cada item (P2/P3) e as
 *      comissões não pagas só dessas notas são refeitas (P1), por faturamento ou por parcela, com a liberação do motor.
 * Pedido sem os vendedores gravados (vend_orca) e sem código de integração ganha a lista com o vendedor do cabeçalho (decisão 12,
 * item 9 — gravado pela web/aplicativo antes de a gravação criar a lista); o de integração continua "Sem vendedor", como no desktop.
 * Pedido com comissão já paga ao vendedor numa das notas não muda (decisão 6). Com `vendedor`, só as comissões dele.
 * As devoluções do período (COMISSAO_PEDIDO_FATURAMENTO = S) vão pelo motor do faturamento (decisão 8).
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const r2 = (v) => Math.round(n(v) * 100) / 100;

const MOTIVOS = {
	paga: 'Comissão já paga num faturamento do pedido: o pedido e os faturamentos dele não são recalculados.',
	nao_encontrada: 'Pedido não encontrado.',
	sem_vendedor: 'O pedido não tem vendedores gravados (pedido de integração ou sem vendedor): nada muda no pedido nem nos faturamentos dele.',
	bloqueada: motor.MOTIVOS.bloqueada,
};
const AVISOS = {
	sem_vendedor_comissionado: 'O pedido não tem vendedor comissionado.',
	pedido_sem_parcelas: 'Comissão por parcela e o pedido não tem parcelas: os itens ficam sem comissão.',
	empate_de_regras: 'Duas ou mais regras de comissão empataram em algum item: valeu a primeira.',
	vendedor_zero: 'O vendedor do pedido estava gravado como 0 e passou a ser o vendedor do cabeçalho.',
	lista_criada: 'O pedido não tinha os vendedores gravados: a lista é criada com o vendedor do pedido.',
	vendedor_fora_da_nota: 'Um vendedor do pedido não está no faturamento: a comissão dele não passa para essa nota.',
};

/** Totais por vendedor das linhas de comis_gerorca (o atual × novo do pedido). */
function compararPedido(gravadas, novas, vendedor) {
	return motor.comparar(gravadas.map((l) => ({ vendedor: l.vendedor, base: l.base, comissao: l.comissao })),
		novas.map((l) => ({ vendedor: l.vendedor, base: l.base, comissao: l.comissao })), vendedor);
}

/** Grava as comissões do pedido: comis_gerorca (só itens P/S; as de orçamento e parcela, tipos A/F, ficam) e vend_orca. */
async function gravarPedido(tx, codigo, linhas, vendedores, vendedor) {
	const filtro = vendedor ? 'AND VEND = :vendedor' : '';
	await b.executar(`DELETE FROM ${b.PRI()}.comis_gerorca WHERE COD_PED = :codigo AND TIPO IN ('P', 'S') ${filtro}`, { codigo, vendedor: n(vendedor) }, tx);
	await motor.inserirVarias(tx, `${b.PRI()}.comis_gerorca`, ['COD_PED', 'VEND', 'ITEM', 'CHAVE', 'TIPO', 'BASE', 'COMISSAO', 'SEQUENCIA_PARCELA', 'PARCELA_ID'],
		linhas.map((l) => [codigo, l.vendedor, l.item, l.chave, l.tipo, l.base, l.comissao, l.sequencia_parcela, l.parcela_id]));
	const totais = new Map(pc.totaisPorVendedor(linhas).map((x) => [x.vendedor, x]));
	for (const v of vendedores) {
		const cod = n(v.VENDEDOR);
		if (vendedor && cod !== n(vendedor)) continue;
		const x = totais.get(cod) || { base_prod: 0, base_serv: 0, comis_prod: 0, comis_serv: 0 };
		const comissionado = t(v.COMISSIONADO_ATUAL) || t(v.COMISSIONADO) || 'S';
		await b.executar(`UPDATE ${b.PRI()}.vend_orca SET BASE_PROD = :base_prod, BASE_SERV = :base_serv, COMIS_PROD = :comis_prod, COMIS_SERV = :comis_serv,
			COMISSIONADO = :comissionado WHERE ORCAMENTO = :codigo AND VENDEDOR = :vendedor`,
		{ base_prod: x.base_prod, base_serv: x.base_serv, comis_prod: x.comis_prod, comis_serv: x.comis_serv, comissionado, codigo, vendedor: cod }, tx);
	}
}

/** Vendedor 0 (decisão 9a): troca no que foi lido e, gravando, em vend_orca. */
async function corrigirVendedorZero(tx, ctx, dadosPedido, cab, simular) {
	const troca = pc.vendedorZero(dadosPedido.vendedores, cab.vendedor);
	if (!troca) return null;
	const cliente = ctx.clienteDoVendedor ? 'IFNULL(CLIENTE_ID, 0)' : '0';
	const [v] = await b.consultar(`SELECT COMISSIONADO AS comissionado, TIPO AS tipo, ${cliente} AS cliente_id FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`,
		{ codigo: troca.para }, tx);
	if (!v) return null;
	Object.assign(dadosPedido.vendedores[0], { VENDEDOR: troca.para, COMISSIONADO_ATUAL: v.comissionado, TIPO: v.tipo, CLIENTE_ID: v.cliente_id || 0 });
	if (!simular) {
		await b.executar(`UPDATE ${b.PRI()}.vend_orca SET VENDEDOR = :para, COMISSIONADO = :comissionado WHERE CODIGO = :codigo`,
			{ para: troca.para, comissionado: t(v.comissionado) || 'S', codigo: troca.codigo }, tx);
	}
	return troca;
}

/**
 * Pedido sem vend_orca e sem código de integração (decisão 12, item 9): a lista com o vendedor do cabeçalho, no que foi lido e,
 * gravando, em vend_orca. O pedido de integração fica sem a lista, como no desktop (as integrações não geram comissão).
 */
async function criarListaDoCabecalho(tx, ctx, dadosPedido, cab, simular) {
	if ((dadosPedido.vendedores || []).length || n(cab.externo) || n(cab.vendedor) <= 0) return false;
	const cliente = ctx.clienteDoVendedor ? 'IFNULL(CLIENTE_ID, 0)' : '0';
	const [v] = await b.consultar(`SELECT COMISSIONADO AS comissionado, TIPO AS tipo, ${cliente} AS cliente_id FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`,
		{ codigo: n(cab.vendedor) }, tx);
	if (!v) return false;
	const comissionado = t(v.comissionado) === 'N' ? 'N' : 'S';
	const id = simular ? 0 : await b.inserir(`INSERT INTO ${b.PRI()}.vend_orca (ORCAMENTO, VENDEDOR, SEQ, BASE_PROD, COMIS_PROD, BASE_SERV, COMIS_SERV, COMISSIONADO)
		VALUES (:codigo, :vendedor, 1, 0, 0, 0, 0, :comissionado)`, { codigo: n(cab.codigo), vendedor: n(cab.vendedor), comissionado }, tx);
	dadosPedido.vendedores = [{ CODIGO: id, VENDEDOR: n(cab.vendedor), SEQ: 1, COMISSIONADO: comissionado, COMISSIONADO_ATUAL: v.comissionado, TIPO: v.tipo, CLIENTE_ID: v.cliente_id || 0 }];
	return true;
}

/** Um pedido (dentro da transação). */
async function processarPedido(tx, ctx, codigo, vend, simular) {
	if (!simular) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_orca WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, tx);
	const cab = await pd.cabecalho(tx, codigo);
	const base = { pedido: codigo, filial: n(cab && cab.filial), cliente: n(cab && cab.cliente), cliente_nome: (cab && cab.cliente_nome) || '',
		data_baixa: (cab && cab.data_baixa) || null, situacao_pedido: (cab && cab.situacao) || '' };
	if (!cab) return { ...base, situacao: 'nao_encontrada', motivo: MOTIVOS.nao_encontrada, vendedores: [], notas: [], avisos: [] };

	const ler = pd.leitor(tx);
	const dadosPedido = await ler.pedido(codigo, { regrasCarregadas: ctx.regras, parametrosCarregados: ctx.parametrosPedido });
	const troca = await corrigirVendedorZero(tx, ctx, dadosPedido, cab, simular);
	const listaCriada = await criarListaDoCabecalho(tx, ctx, dadosPedido, cab, simular);
	// Sem vend_orca o desktop não gera comissão do pedido; aqui o pedido é pulado para não apagar a comissão das notas dele
	if (!(dadosPedido.vendedores || []).length) return { ...base, situacao: 'sem_vendedor', motivo: MOTIVOS.sem_vendedor, vendedores: [], notas: [], avisos: [] };

	const ligacoes = await pd.notasDoPedido(tx, codigo);
	const codigosNotas = ligacoes.map((x) => x.nota);
	if (!simular && codigosNotas.length) {
		await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_nf WHERE CODIGO IN (:codigos) FOR UPDATE`, { codigos: codigosNotas }, tx);
	}
	const notas = [];
	for (const l of ligacoes) notas.push({ ...l, carregada: await dados.carregarNota(tx, ctx, l.nota) });

	const gravadasPedido = await pd.gerorcaGravada(tx, [codigo]);
	const paga = notas.find((x) => motor.situacao(x.carregada, vend) === 'paga');
	if (paga) {
		const atuais = gravadasPedido.filter((l) => !vend || n(l.vendedor) === vend);
		return {
			...base, situacao: 'paga', motivo: MOTIVOS.paga, vendedores: compararPedido(gravadasPedido, atuais, vend), avisos: [],
			notas: notas.map((x) => {
				const pg = x.carregada ? x.carregada.gravadas.pagamentos : [];
				return { nota: x.nota, numero: x.carregada ? motor.numeroNota(x.carregada.cabecalho) : '', situacao: motor.situacao(x.carregada, vend) === 'paga' ? 'paga' : 'mantida',
					vendedores: motor.comparar(pg, pg.filter((p) => !vend || n(p.vendedor) === vend), vend) };
			}),
		};
	}

	const res = calcularPedido(dadosPedido, { vendedor: vend });
	const novas = pc.linhasGerorca(res, dadosPedido.parcelas).map((l) => ({ ...l, pedido: codigo }));
	const avisos = [...(res.motivo ? [res.motivo] : []), ...(res.avisos || []), ...(troca ? ['vendedor_zero'] : []), ...(listaCriada ? ['lista_criada'] : [])];

	// Comissões dos itens de todos os pedidos de cada nota: as deste pedido acabam de ser calculadas; as dos outros, gravadas
	const outros = [...new Set(notas.flatMap((x) => x.pedidos).filter((p) => p !== codigo))];
	const gravadasOutros = await pd.gerorcaGravada(tx, outros);
	const desteMantidas = vend ? gravadasPedido.filter((l) => n(l.vendedor) !== vend) : [];
	const gerorca = [...gravadasOutros, ...desteMantidas, ...novas];
	const itensPedidos = await pd.itensDosPedidos(tx, [codigo, ...outros]);

	const resultadosNotas = [];
	for (const x of notas) {
		const nota = x.carregada;
		if (!nota) { resultadosNotas.push({ nota: x.nota, numero: '', situacao: 'nao_encontrada', motivo: motor.MOTIVOS.nao_encontrada, vendedores: [] }); continue; }
		const numero = motor.numeroNota(nota.cabecalho);
		const atuais = nota.gravadas.pagamentos;
		const sit = motor.situacao(nota, vend);
		if (sit === 'data_invalida' || sit === 'nao_encontrada') {
			resultadosNotas.push({ nota: x.nota, numero, situacao: sit, motivo: motor.MOTIVOS[sit], vendedores: motor.comparar(atuais, atuais.filter((p) => !vend || n(p.vendedor) === vend), vend) });
			continue;
		}
		if (sit === 'cancelada' || sit === 'sem_comissao') {
			if (!simular) await motor.limpar(tx, nota, x.nota, vend);
			const mantidas = atuais.filter((p) => p.paga || (vend && n(p.vendedor) !== vend));
			resultadosNotas.push({ nota: x.nota, numero, situacao: sit, motivo: motor.MOTIVOS[sit], vendedores: motor.comparar(atuais, mantidas.filter((p) => !vend || n(p.vendedor) === vend), vend) });
			continue;
		}
		const partes = pc.partesDaNota(itensPedidos.filter((p) => x.pedidos.includes(p.pedido)), await pd.itensDaNota(tx, x.nota));
		// Nota de vários pedidos: todos pelos valores arredondados (os dos outros pedidos vêm gravados assim), para o resultado não
		// depender de qual pedido foi processado por último
		const doPedido = gerorca.filter((l) => x.pedidos.includes(n(l.pedido)))
			.map((l) => (x.pedidos.length > 1 ? { ...l, base_exata: l.base, comissao_exata: l.comissao } : l));
		const resNota = pc.calcularNotaDoPedido(nota, doPedido, partes, { parametros: ctx.parametros, vendedor: vend });
		const naNota = new Set((nota.vendedores || []).map((v) => n(v.vendedor)));
		if (novas.some((l) => n(l.comissao) && !naNota.has(n(l.vendedor))) && !avisos.includes('vendedor_fora_da_nota')) avisos.push('vendedor_fora_da_nota');
		if (!simular) {
			await motor.limpar(tx, nota, x.nota, vend);
			await motor.gravar(tx, nota, resNota);
		}
		resultadosNotas.push({ nota: x.nota, numero, situacao: simular ? 'simulada' : 'gerada', motivo: '', vendedores: motor.comparar(atuais, resNota.pagamentos, vend),
			pagamentos: resNota.pagamentos, itens: resNota.itens.length });
	}

	if (!simular) await gravarPedido(tx, codigo, novas, dadosPedido.vendedores, vend);
	return {
		...base, situacao: simular ? 'simulada' : 'gerada', motivo: '', vendedores: compararPedido(gravadasPedido, novas, vend), notas: resultadosNotas,
		avisos: [...new Set(avisos)], troca_vendedor: troca, lista_criada: listaCriada, linhas: novas.length,
	};
}

/** Contexto da execução: o do motor do faturamento (liberação, colunas) + parâmetros e regras do cálculo do item. */
async function contexto() {
	const ctx = await dados.contexto(null);
	const ler = pd.leitor(null);
	const [parametrosPedido, regras] = await Promise.all([ler.parametros(), ler.regras()]);
	return { ...ctx, parametrosPedido, regras };
}

/** Gera (ou simula) as comissões dos pedidos e, se pedido, das devoluções do período. */
async function gerarPedidos({ pedidos = [], devolucoes = [], vendedor = 0, simular = false, req = null, aoProgresso = null } = {}) {
	const codigos = [...new Set((pedidos || []).map(Number).filter((x) => x > 0))];
	const vend = n(vendedor);
	const ctx = await contexto();
	const totalPassos = codigos.length + (devolucoes || []).length;
	const resultados = [];
	for (const [i, codigo] of codigos.entries()) {
		const um = await b.emTransacao(null, (tx) => processarPedido(tx, ctx, codigo, vend, simular)).catch((e) => {
			// Crédito de regra de comissão já usado numa baixa (motor.limpar): a transação do pedido é desfeita e o lote segue
			if (e.status !== 409) throw e;
			return { pedido: codigo, filial: 0, cliente: 0, situacao: 'bloqueada', motivo: [MOTIVOS.bloqueada, ...(e.detalhes || [])].join(' '), vendedores: [], notas: [], avisos: [] };
		});
		if (!simular && req && um.situacao === 'gerada') await registrarLog(req, um);
		resultados.push(um);
		if (aoProgresso) await aoProgresso(i + 1, totalPassos);
	}
	let resDevolucoes = null;
	if ((devolucoes || []).length) {
		resDevolucoes = await motor.gerar({
			notas: devolucoes, vendedor: vend, simular, req,
			aoProgresso: aoProgresso ? (feitos) => aoProgresso(codigos.length + feitos, totalPassos) : null,
		});
	}
	return { pedidos: resultados, devolucoes: resDevolucoes, resumo: resumir(resultados, resDevolucoes) };
}

/** Resumo: situações dos pedidos e a comissão a pagar (notas dos pedidos + devoluções) antes e depois. */
function resumir(resultados, resDevolucoes) {
	const situacoes = {};
	for (const r of resultados) situacoes[r.situacao] = (situacoes[r.situacao] || 0) + 1;
	const somaNotas = (lado) => r2(resultados.reduce((s, r) => s + (r.notas || []).reduce((a, x) => a + (x.vendedores || []).reduce((c, v) => c + n(v[lado].comissao), 0), 0), 0));
	const somaPedido = (lado) => r2(resultados.reduce((s, r) => s + (r.vendedores || []).reduce((a, v) => a + n(v[lado].comissao), 0), 0));
	const dev = resDevolucoes ? resDevolucoes.resumo : { total: 0, comissao_atual: 0, comissao_nova: 0 };
	const comissaoAtual = r2(somaNotas('atual') + n(dev.comissao_atual));
	const comissaoNova = r2(somaNotas('novo') + n(dev.comissao_nova));
	return {
		total: resultados.length, situacoes, notas: resultados.reduce((s, r) => s + (r.notas || []).length, 0), devolucoes: n(dev.total),
		pedido_atual: somaPedido('atual'), pedido_novo: somaPedido('novo'), comissao_atual: comissaoAtual, comissao_nova: comissaoNova, diferenca: r2(comissaoNova - comissaoAtual),
	};
}

/** Log de usuário do pedido e das notas dele (log_alteracao + log do desktop), depois da gravação. */
async function registrarLog(req, um) {
	const resumo = (lado) => Object.fromEntries(um.vendedores.map((v) => [`vendedor_${v.vendedor}`,
		`${v[lado].linhas} item(ns), base ${v[lado].base.toFixed(2)}, comissão ${v[lado].comissao.toFixed(2)}`]));
	const rotulos = Object.fromEntries(um.vendedores.map((v) => [`vendedor_${v.vendedor}`, `Vendedor ${v.vendedor}`]));
	if (um.troca_vendedor) {
		await auditoria.registrar(req, {
			tabela: 'vend_orca', entidade: 'Vendedores do pedido', registroId: um.pedido, acao: 'A', antes: { vendedor: um.troca_vendedor.de },
			depois: { vendedor: um.troca_vendedor.para }, rotulos: { vendedor: 'Vendedor' }, descricao: `pedido ${um.pedido}, vendedor 0 corrigido pelo gerador`,
		});
	}
	if (um.lista_criada) {
		const v = um.vendedores[0];
		await auditoria.registrar(req, {
			tabela: 'vend_orca', entidade: 'Vendedores do pedido', registroId: um.pedido, acao: 'I', depois: { vendedor: v ? v.vendedor : '' },
			rotulos: { vendedor: 'Vendedor' }, descricao: `pedido ${um.pedido}, lista de vendedores criada pelo gerador com o vendedor do pedido`,
		});
	}
	await auditoria.registrar(req, {
		tabela: 'comis_gerorca', entidade: 'Comissões do pedido', registroId: um.pedido, acao: 'A', antes: resumo('atual'), depois: resumo('novo'), rotulos,
		descricao: `pedido ${um.pedido}, recalculadas pelo gerador`,
	});
	await auditoria.logDesktop(req, '5', `(RE)GRAVAÇÃO DAS COMISSÕES DO ORÇAMENTO - Orçamento: ${um.pedido} (MaestriaTech)`);
	for (const x of um.notas || []) {
		if (['gerada', 'cancelada', 'sem_comissao'].includes(x.situacao)) await motor.registrarLog(req, x);
	}
}

module.exports = {
	gerarPedidos, gravarPedido, MOTIVOS, AVISOS, resumir,
	listarPedidos: (filtros) => pd.listarPedidos(null, filtros),
	listarDevolucoes: (filtros) => pd.listarDevolucoes(null, filtros),
};
