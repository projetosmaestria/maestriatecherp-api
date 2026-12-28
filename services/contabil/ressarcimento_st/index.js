const b = require('../../fiscal/dfe/banco');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const leitura = require('./leitura');
const regras = require('./regras');
const regrasPr = require('./regras_pr');
const trava = require('../fechamento_fiscal/trava');

/*
 * Ressarcimento de ICMS ST: apuração do mês por empresa, sem HTTP (docs/sped_fiscal/ressarcimento_st.md).
 *   apurar    lê as saídas do espelho com direito, atualiza as compras com ST dos produtos e grava o cálculo;
 *   informar  base e alíquota do ST de uma compra sem valor (sem XML);
 *   guia      dados da guia de recolhimento do ST pago pela própria empresa (PR, registro 1115 do ADRC-ST);
 *   fechar    trava o mês (sem pendência e atualizado; no PR, com o protocolo do ADRC-ST); reabrir desfaz, se o SPED não foi transmitido.
 * O mês é refeito por inteiro numa transação só. Mudar um mês marca os seguintes ainda abertos como desatualizados, e
 * mês seguinte fechado impede a mudança: o saldo dele já foi declarado.
 */

const { PRI, lotes } = leitura;
const { n, r2 } = regras;
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';

/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'em_uso' (409). */
class ErroRessarcimento extends Error {
	constructor(tipo, mensagem) {
		super(mensagem);
		this.tipo = tipo;
	}
}
const doAdrc = (uf) => !!(regras.UFS[uf] && regras.UFS[uf].adrc); // PR: contas e datas do ADRC-ST
const p2 = (v) => String(v).padStart(2, '0');
const mesAno = (a) => `${p2(a.MES)}/${a.ANO}`;
const usuario = (req) => Number(req.userId) || null;

function lerMes(q) {
	const ano = Number(q.ano);
	const mes = Number(q.mes);
	if (!Number.isInteger(ano) || ano < 2000 || ano > 2100 || !Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErroRessarcimento('invalido', 'Informe o mês e o ano da apuração.');
	const chave = `${ano}-${p2(mes)}`;
	return { ano, mes, chave, inicio: `${chave}-01`, fim: `${chave}-${p2(new Date(Date.UTC(ano, mes, 0)).getUTCDate())}` };
}

async function inserirVarios(tabela, linhas, transaction) {
	if (!linhas.length) return;
	const colunas = Object.keys(linhas[0]);
	for (const lote of lotes(linhas)) {
		const valores = {};
		const sql = lote.map((l, i) => `(${colunas.map((c) => { valores[`${c}_${i}`] = l[c]; return `:${c}_${i}`; }).join(', ')})`).join(', ');
		await b.executar(`INSERT INTO ${PRI}.${tabela} (${colunas.join(', ')}) VALUES ${sql}`, valores, transaction);
	}
}

/* ------------------------------------------------------------------ compras com ST */

const COLUNAS_VALORES = ['ORIGEM', 'RESPONSAVEL', 'BASE_ICMS', 'BASE_ST', 'ALIQUOTA_ST', 'VALOR_ICMS', 'VALOR_ST', 'VALOR_FCP_ST'];
const colunasDe = (v) => ({ ORIGEM: v.origem, RESPONSAVEL: v.responsavel, BASE_ICMS: v.base_icms, BASE_ST: v.base_st, ALIQUOTA_ST: v.aliquota_st, VALOR_ICMS: v.valor_icms, VALOR_ST: v.valor_st, VALOR_FCP_ST: v.valor_fcp_st });
const mudou = (atual, novo) => Object.entries(novo).some(([c, v]) => (typeof v === 'number' ? Math.abs(n(atual[c]) - v) > 0.004 : atual[c] !== v));

async function lerEntradas(idsMvto, transaction, travar = false) {
	const lista = [];
	for (const lote of lotes(idsMvto)) lista.push(...await b.consultar(`SELECT * FROM ${PRI}.ressarcimento_st_entrada WHERE ID_MVTO IN (:lote)${travar ? ' FOR UPDATE' : ''}`, { lote }, transaction));
	return lista;
}

/** Marca para refazer os meses abertos ligados às compras. */
const exigirAberto = (periodos, acao, transaction) => trava.exigirAberto(periodos, acao, (m) => new ErroRessarcimento('em_uso', m), transaction);

/** A compra não muda se algum mês que a usa estiver com o fiscal fechado. */
async function exigirCompraLivre(compra, acao, transaction) {
	const meses = await b.consultar(`SELECT DISTINCT A.FILIAL filial, A.ANO, A.MES FROM ${PRI}.ressarcimento_st_consumo C JOIN ${PRI}.ressarcimento_st_item I ON I.ID = C.ID_ITEM
		JOIN ${PRI}.ressarcimento_st_apuracao A ON A.ID = I.ID_APURACAO WHERE C.ID_ENTRADA = :id`, { id: compra.ID }, transaction);
	await exigirAberto(meses.map((a) => ({ filial: a.filial, mes: `${a.ANO}-${p2(a.MES)}` })), acao, transaction);
}

async function desatualizarPorCompra(ids, transaction) {
	for (const lote of lotes(ids)) {
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_apuracao A JOIN ${PRI}.ressarcimento_st_item I ON I.ID_APURACAO = A.ID JOIN ${PRI}.ressarcimento_st_consumo C ON C.ID_ITEM = I.ID
			SET A.DESATUALIZADA = 'S' WHERE A.SITUACAO = 'ABERTA' AND C.ID_ENTRADA IN (:lote)`, { lote }, transaction);
	}
}

/** Entradas que um mês fechado usou: os valores delas não mudam mais. */
async function usadasEmFechada(ids, transaction) {
	const usadas = new Set();
	for (const lote of lotes(ids)) {
		const linhas = await b.consultar(`SELECT DISTINCT C.ID_ENTRADA id FROM ${PRI}.ressarcimento_st_consumo C JOIN ${PRI}.ressarcimento_st_item I ON I.ID = C.ID_ITEM
			JOIN ${PRI}.ressarcimento_st_apuracao A ON A.ID = I.ID_APURACAO WHERE A.SITUACAO = 'FECHADA' AND C.ID_ENTRADA IN (:lote)`, { lote }, transaction);
		linhas.forEach((l) => usadas.add(Number(l.id)));
	}
	return usadas;
}

/**
 * Leva as compras com ST para ressarcimento_st_entrada. Compra nova importa a quantidade já usada no desktop; a que já
 * existe só atualiza os valores lidos da nota (o informado pelo usuário e o de mês fechado ficam). No PR (devolvidas = Map
 * id_mvto → quantidade), guarda também a devolução ao fornecedor e o item e o CST do XML, que vão no ADRC-ST.
 */
async function sincronizarEntradas(filial, compras, transaction, devolvidas = null) {
	const precisaXml = compras.filter((c) => devolvidas || regras.stRetidoAntes(c.cst) || (n(c.valor_subst) > 0 && !(n(c.valor_icms) > 0)));
	const xml = await leitura.lerXml(precisaXml, transaction);
	const desktop = await leitura.lerDesktop([...new Set(compras.map((c) => c.id_nota))], transaction);
	const comSt = [];
	for (const c of compras) {
		const doDesktop = desktop.get(`${c.id_nota}|${c.item}|${c.produto}`) || { usada: 0, guia: null };
		const valores = regras.valoresDaEntrada(c, { xml: xml.get(c.id_mvto), guia: doDesktop.guia });
		if (valores) comSt.push({ ...c, usada: Math.min(doDesktop.usada, c.quantidade), valores });
	}
	const extras = (c) => {
		if (!devolvidas) return {};
		const g = xml.get(c.id_mvto);
		return { QUANTIDADE_DEVOLVIDA: n(devolvidas.get(c.id_mvto)), ...(g ? { NUMERO_ITEM_XML: g.item, CST_NOTA: g.cst || null } : {}) };
	};
	const ids = comSt.map((c) => c.id_mvto);
	const atuais = new Map((await lerEntradas(ids, transaction, true)).map((e) => [Number(e.ID_MVTO), e]));
	const travadas = await usadasEmFechada([...atuais.values()].map((e) => Number(e.ID)), transaction);
	const agora = new Date();
	await inserirVarios('ressarcimento_st_entrada', comSt.filter((c) => !atuais.has(c.id_mvto)).map((c) => ({
		FILIAL: filial, ID_NOTA: c.id_nota, ID_MVTO: c.id_mvto, ITEM: c.item, PRODUTO: c.produto, DATA_ENTRADA: c.data, QUANTIDADE: c.quantidade, ...colunasDe(c.valores), USADA_DESKTOP: c.usada, DATA_ALTERACAO: agora,
		...(devolvidas ? { NUMERO_ITEM_XML: null, CST_NOTA: null, ...extras(c) } : {}),
	})), transaction);
	const alteradas = [];
	for (const c of comSt) {
		const atual = atuais.get(c.id_mvto);
		if (!atual) continue;
		const { QUANTIDADE_DEVOLVIDA, ...doXml } = extras(c);
		if (travadas.has(Number(atual.ID))) {
			// Usada em mês fechado: só o item e o CST do XML, que vão no arquivo e não mudam o cálculo
			if (Object.keys(doXml).length && mudou(atual, doXml)) await b.executar(`UPDATE ${PRI}.ressarcimento_st_entrada SET NUMERO_ITEM_XML = :NUMERO_ITEM_XML, CST_NOTA = :CST_NOTA WHERE ID = :id`, { ...doXml, id: atual.ID }, transaction);
			continue;
		}
		const informada = ['INFORMADA', 'VALOR_COMPRA'].includes(atual.ORIGEM);
		const novo = { ...(informada ? {} : { ...colunasDe(c.valores), QUANTIDADE: c.quantidade }), ...doXml, ...(devolvidas ? { QUANTIDADE_DEVOLVIDA } : {}) };
		if (!mudou(atual, novo)) continue;
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_entrada SET ${Object.keys(novo).map((k) => `${k} = :${k}`).join(', ')}, DATA_ENTRADA = :data, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...novo, data: c.data, agora, id: atual.ID }, transaction);
		alteradas.push(Number(atual.ID));
	}
	// Outros meses abertos que usaram uma compra corrigida precisam ser refeitos
	await desatualizarPorCompra(alteradas, transaction);
	const datas = new Map(comSt.map((c) => [c.id_mvto, c.data]));
	return (await lerEntradas(ids, transaction)).map((e) => ({
		id: Number(e.ID), produto: Number(e.PRODUTO), data: datas.get(Number(e.ID_MVTO)), quantidade: n(e.QUANTIDADE), quantidade_devolvida: n(e.QUANTIDADE_DEVOLVIDA), base_st: n(e.BASE_ST), usada_desktop: n(e.USADA_DESKTOP), origem: e.ORIGEM,
		valor_icms: n(e.VALOR_ICMS), valor_st: n(e.VALOR_ST), valor_fcp_st: n(e.VALOR_FCP_ST),
	}));
}

/** Saldo de cada entrada: quantidade menos o que o desktop e os meses anteriores já usaram. */
async function comSaldo(entradas, m, transaction) {
	const usado = new Map();
	for (const lote of lotes(entradas.map((e) => e.id))) {
		const linhas = await b.consultar(`SELECT C.ID_ENTRADA id, SUM(C.QUANTIDADE) quantidade FROM ${PRI}.ressarcimento_st_consumo C JOIN ${PRI}.ressarcimento_st_item I ON I.ID = C.ID_ITEM
			JOIN ${PRI}.ressarcimento_st_apuracao A ON A.ID = I.ID_APURACAO
			WHERE C.ID_ENTRADA IN (:lote) AND A.METODO = 'ULTIMAS_ENTRADAS' AND A.ANO * 100 + A.MES < :mes GROUP BY C.ID_ENTRADA`, { lote, mes: m.ano * 100 + m.mes }, transaction);
		linhas.forEach((l) => usado.set(Number(l.id), n(l.quantidade)));
	}
	return entradas.map((e) => ({ ...e, saldo: Math.max(0, regras.r7(e.quantidade - e.usada_desktop - (usado.get(e.id) || 0))) }));
}

/* ------------------------------------------------------------------ apuração */

async function apuracoesDaEmpresa(filial, transaction) {
	return b.consultar(`SELECT * FROM ${PRI}.ressarcimento_st_apuracao WHERE FILIAL = :filial ORDER BY ANO, MES FOR UPDATE`, { filial }, transaction);
}
const depoisDe = (lista, ano, mes) => lista.filter((a) => a.ANO * 100 + a.MES > ano * 100 + mes);

function impedirComFechadaDepois(lista, ano, mes) {
	const fechada = depoisDe(lista, ano, mes).find((a) => a.SITUACAO === 'FECHADA');
	if (fechada) throw new ErroRessarcimento('em_uso', `O mês ${mesAno(fechada)} já está fechado e usa o saldo deste. Reabra-o antes.`);
}

const desatualizar = (filial, ano, mes, transaction) => b.executar(`UPDATE ${PRI}.ressarcimento_st_apuracao SET DESATUALIZADA = 'S'
	WHERE FILIAL = :filial AND SITUACAO = 'ABERTA' AND ANO * 100 + MES > :mes`, { filial, mes: ano * 100 + mes }, transaction);

const ROTULOS = { SITUACAO: 'Situação', VALOR_ICMS: 'ICMS próprio', VALOR_ST: 'ICMS ST', VALOR_TOTAL: 'Total a recuperar', ITENS: 'Itens', PENDENTES: 'Itens com pendência', PROTOCOLO: 'Protocolo' };
const resumo = (a) => (a ? Object.fromEntries(Object.keys(ROTULOS).map((c) => [c, ['VALOR_ICMS', 'VALOR_ST', 'VALOR_TOTAL'].includes(c) ? r2(a[c]) : a[c] ?? null])) : null);
const registrar = (req, id, antes, depois) => auditoria.registrar(req, { tabela: 'ressarcimento_st_apuracao', entidade: 'Ressarcimento de ST', registroId: id, acao: antes ? 'A' : 'I', antes, depois, rotulos: ROTULOS });

/** PR: devoluções do mês da venda e da compra, ligadas aos itens de origem. */
async function lerDevolucoesPr(filial, m, saidas, compras, transaction) {
	const produtos = [...new Set(saidas.map((s) => s.produto))];
	if (!produtos.length) return { saidas: regrasPr.casarDevolucoes([], []), compras: regrasPr.casarDevolucoes([], []) };
	const primeira = compras.reduce((d, c) => (c.data < d ? c.data : d), m.inicio);
	const vendas = regrasPr.casarDevolucoes(await leitura.lerDevolucoes(filial, 'E', produtos, m.inicio, m.fim, transaction), saidas);
	// Devolução, neste mês, de venda recuperada em mês anterior
	const recuperadas = new Set();
	for (const lote of lotes([...new Set(vendas.outraNota.flatMap((d) => d.origens))])) {
		const linhas = await b.consultar(`SELECT ID_NOTA nota, PRODUTO produto FROM ${PRI}.ressarcimento_st_item WHERE SITUACAO = 'CALCULADO' AND ID_NOTA IN (:lote)`, { lote }, transaction);
		linhas.forEach((l) => recuperadas.add(`${l.nota}|${l.produto}`));
	}
	vendas.jaRecuperadas = [...new Set(vendas.outraNota.filter((d) => d.origens.some((o) => recuperadas.has(`${o}|${d.produto}`))).map((d) => d.numero))];
	return {
		saidas: vendas,
		compras: regrasPr.casarDevolucoes(await leitura.lerDevolucoes(filial, 'S', produtos, `${primeira.slice(0, 7)}-01`, m.fim, transaction), compras),
	};
}

/** PR: devolução sem nota de origem, venda sem ICMS destacado e empresa do Simples. */
function avisosPr({ regime, saidas, produtos, devolucoes }) {
	const avisos = [];
	if (regime === 'S') avisos.push('A empresa é do Simples Nacional: a recuperação em conta gráfica depende do SPED Fiscal e do débito do ICMS, e o ressarcimento pelo fornecedor ainda não é atendido.');
	const semDebito = [...new Set(saidas.filter((s) => produtos.includes(s.produto) && regras.motivoDaSaida(s.cfop, s.valor_subst, 'PR') && regrasPr.semDebito(s)).map((s) => s.numero))];
	if (semDebito.length) avisos.push(`Vendas para outros estados sem ICMS destacado ficaram sem recuperação (notas ${semDebito.slice(0, 20).join(', ')}${semDebito.length > 20 ? ' e outras' : ''}): no Paraná ela depende do débito na venda.`);
	const notas = (lista) => lista.slice(0, 20).join(', ');
	const semOrigem = [...new Set([...devolucoes.saidas.semOrigem, ...devolucoes.compras.semOrigem])];
	if (semOrigem.length) avisos.push(`Devoluções sem a nota de origem não foram abatidas (notas ${notas(semOrigem)}). Informe a nota devolvida e apure de novo.`);
	const recuperadas = devolucoes.saidas.jaRecuperadas || [];
	if (recuperadas.length) avisos.push(`Há devolução de vendas já recuperadas em mês anterior (notas ${notas(recuperadas)}). Ela não muda este mês: confira com o contador o estorno do crédito.`);
	const outroMes = devolucoes.compras.outroMes;
	if (outroMes.length) avisos.push(`Devoluções ao fornecedor feitas em mês diferente do da compra não foram abatidas (notas ${notas(outroMes)}): o ADRC-ST só aceita as do mesmo mês.`);
	return avisos;
}

/**
 * Avisos que não impedem a apuração, mas pedem conferência. produtos = os do regime com saída no mês; saidas = as do
 * espelho; compras = as deles, com com_st; no PR, devolucoes e regime.
 */
async function montarAvisos({ filial, m, uf, saidas, produtos, compras, devolucoes, regime }, transaction) {
	const avisos = doAdrc(uf) ? avisosPr({ regime, saidas, produtos, devolucoes }) : [];
	const conferencias = await leitura.lerConferencias(filial, m.inicio, m.fim, produtos, transaction, doAdrc(uf));
	if (conferencias.foraDoEspelho) avisos.push(`${conferencias.foraDoEspelho} nota(s) do mês ainda não estão no espelho fiscal e ficaram fora da apuração. Sincronize o espelho e apure de novo.`);
	if (conferencias.devolucoes.length) avisos.push(`Há devolução de cliente com produtos desta apuração (notas ${conferencias.devolucoes.join(', ')}). Ela não reduz o valor calculado: confira se é de uma venda ressarcida.`);
	const foraDaRegra = saidas.filter((s) => !regras.motivoDaSaida(s.cfop, s.valor_subst, uf) && regras.motivoDaSaida(s.cfop, s.valor_subst, 'RS')).length;
	if (foraDaRegra) avisos.push(`${foraDaRegra} item(ns) de exportação ou de saída interna com nova ST não foram calculados: a regra de ${uf} para eles precisa ser confirmada.`);
	const ultima = new Map();
	for (const c of compras) if (!ultima.has(c.produto) || c.data > ultima.get(c.produto).data) ultima.set(c.produto, c);
	const semSt = produtos.filter((p) => ultima.has(p) && !ultima.get(p).com_st);
	if (semSt.length) avisos.push(`A última compra destes produtos veio sem ST: ${semSt.slice(0, 20).join(', ')}. Confira se eles ainda estão no regime.`);
	return avisos;
}

const daNota = (s) => ['01', '1', '1A', '55'].includes(String(s.modelo || '').trim()); // NF-e e modelo 1
const comDireitoDe = (saidas, uf) => saidas.filter(daNota).map((s) => ({ ...s, motivo: regras.motivoDaSaida(s.cfop, s.valor_subst, uf) })).filter((s) => s.motivo);
async function marcarComSt(compras, transaction) {
	const comSt = new Set((await lerEntradas(compras.map((c) => c.id_mvto), transaction)).map((e) => Number(e.ID_MVTO)));
	return compras.map((c) => ({ ...c, com_st: comSt.has(c.id_mvto) }));
}

/** As notas de uma apuração gravada, como estão agora. a = { filial, ano, mes, uf }; produtos = os vendidos que têm ST. */
async function relerMes(a, transaction) {
	const m = lerMes({ ano: a.ano, mes: a.mes });
	const pr = doAdrc(a.uf);
	const saidas = await leitura.lerSaidas(a.filial, m.inicio, m.fim, transaction, pr);
	const comDireito = comDireitoDe(saidas, a.uf);
	const vendidos = [...new Set(comDireito.map((s) => s.produto))];
	const compras = vendidos.length ? await marcarComSt(await leitura.lerCompras(a.filial, vendidos, m.fim, transaction), transaction) : [];
	const produtos = [...new Set(compras.filter((c) => c.com_st).map((c) => c.produto))];
	return { m, saidas, comDireito, compras, produtos, devolucoes: pr ? await lerDevolucoesPr(a.filial, m, comDireito, compras, transaction) : null };
}

/** Avisos de uma apuração gravada, com a situação atual das notas. */
async function avisosDaApuracao(a) {
	const { m, saidas, compras, produtos, devolucoes } = await relerMes(a);
	const doPr = devolucoes ? { devolucoes, regime: (await leitura.lerEmpresa(a.filial)).regime } : {};
	return montarAvisos({ filial: a.filial, m, uf: a.uf, saidas: saidas.filter(daNota), produtos, compras, ...doPr });
}

async function apurar(req, corpo = {}) {
	const m = lerMes(corpo);
	const filial = Number(corpo.filial);
	if (!(filial > 0) || !(await filiais.liberada(req, filial))) throw new ErroRessarcimento('nao_encontrado', NAO_LIBERADA);
	const saida = await b.emTransacao(null, async (transaction) => {
		const empresa = await leitura.lerEmpresa(filial, transaction);
		if (!empresa) throw new ErroRessarcimento('nao_encontrado', NAO_LIBERADA);
		await exigirAberto([{ filial, mes: m.chave }], 'apurar o ressarcimento de ST', transaction);
		const regra = regras.UFS[empresa.uf];
		if (!regra) throw new ErroRessarcimento('invalido', `O ressarcimento de ST ainda não atende empresas de ${empresa.uf || 'UF não informada'}.`);
		if (empresa.uf === 'RS' && empresa.ajuste_rs === 'S') throw new ErroRessarcimento('invalido', 'A empresa é optante do ajuste do ICMS ST (art. 25-B do RICMS/RS), que não usa o registro C176.');
		const lista = await apuracoesDaEmpresa(filial, transaction);
		const atual = lista.find((a) => a.ANO === m.ano && a.MES === m.mes);
		if (atual && atual.SITUACAO === 'FECHADA') throw new ErroRessarcimento('em_uso', `O mês ${mesAno(atual)} está fechado. Reabra para apurar de novo.`);
		impedirComFechadaDepois(lista, m.ano, m.mes);

		const pr = doAdrc(empresa.uf);
		const todas = await leitura.lerSaidas(filial, m.inicio, m.fim, transaction, pr);
		const comDireito = comDireitoDe(todas, empresa.uf);
		const compras = comDireito.length ? await leitura.lerCompras(filial, [...new Set(comDireito.map((s) => s.produto))], m.fim, transaction) : [];
		const devolucoes = pr ? await lerDevolucoesPr(filial, m, comDireito, compras, transaction) : null;
		const entradas = await comSaldo(await sincronizarEntradas(filial, compras, transaction, devolucoes && devolucoes.compras.porItem), m, transaction);
		// Produto sem nenhuma compra com ST não está no regime: a saída dele não gera ressarcimento nem pendência
		const produtosSt = new Set(entradas.map((e) => e.produto));
		const saidas = comDireito.filter((s) => produtosSt.has(s.produto)).map((s) => ({ ...s, quantidade_devolvida: devolucoes ? n(devolucoes.saidas.porItem.get(s.id_mvto)) : 0 }));
		const totalSaidas = new Map();
		for (const s of todas) totalSaidas.set(s.produto, n(totalSaidas.get(s.produto)) + s.quantidade);
		const itens = (pr ? regrasPr : regras).calcular(empresa.uf, saidas, entradas, { mes: m.chave, totalSaidas });

		const soma = (campo) => r2(itens.reduce((t, i) => t + i[campo], 0));
		const valores = {
			UF: empresa.uf, METODO: regra.metodo, SITUACAO: 'ABERTA', DESATUALIZADA: 'N', VALOR_ICMS: soma('valor_icms'), VALOR_ST: soma('valor_st'), VALOR_FCP_ST: soma('valor_fcp_st'),
			VALOR_TOTAL: r2(soma('valor_icms') + soma('valor_st')), ITENS: itens.filter((i) => i.situacao === 'CALCULADO').length, PENDENTES: itens.filter((i) => !['CALCULADO', 'SEM_ICMS_DESTACADO'].includes(i.situacao)).length,
			ID_USUARIO: usuario(req), DATA_APURACAO: new Date(),
		};
		let id = atual ? Number(atual.ID) : 0;
		if (id) {
			await b.executar(`DELETE FROM ${PRI}.ressarcimento_st_item WHERE ID_APURACAO = :id`, { id }, transaction);
			await b.executar(`UPDATE ${PRI}.ressarcimento_st_apuracao SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...valores, id }, transaction);
		} else {
			const linha = { FILIAL: filial, ANO: m.ano, MES: m.mes, ...valores };
			id = await b.inserir(`INSERT INTO ${PRI}.ressarcimento_st_apuracao (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map((c) => `:${c}`).join(', ')})`, linha, transaction);
		}
		await inserirVarios('ressarcimento_st_item', itens.map((i) => ({
			ID_APURACAO: id, ID_NOTA: i.id_nota, ID_MVTO: i.id_mvto, ITEM: i.item, PRODUTO: i.produto, CFOP: i.cfop, DATA_SAIDA: i.data, MOTIVO: i.motivo, QUANTIDADE: i.quantidade,
			QUANTIDADE_DEVOLVIDA: i.quantidade_devolvida, ICMS_DESTACADO: i.icms_destacado,
			SITUACAO: i.situacao, VALOR_ICMS: i.valor_icms, VALOR_ST: i.valor_st, VALOR_FCP_ST: i.valor_fcp_st,
		})), transaction);
		const ids = new Map((await b.consultar(`SELECT ID, ID_MVTO FROM ${PRI}.ressarcimento_st_item WHERE ID_APURACAO = :id`, { id }, transaction)).map((l) => [Number(l.ID_MVTO), Number(l.ID)]));
		// Compra sem valor que segura o item: fica ligada a ele com quantidade 0, para a tela pedir só as que faltam
		await inserirVarios('ressarcimento_st_consumo', itens.flatMap((i) => [...i.consumo, ...(i.entradas_pendentes || []).map((e) => ({ id_entrada: e, quantidade: 0, valor_icms: 0, valor_st: 0, valor_fcp_st: 0 }))].map((c) => ({
			ID_ITEM: ids.get(i.id_mvto), ID_ENTRADA: c.id_entrada, QUANTIDADE: c.quantidade, VALOR_ICMS: c.valor_icms, VALOR_ST: c.valor_st, VALOR_FCP_ST: c.valor_fcp_st,
		}))), transaction);
		await desatualizar(filial, m.ano, m.mes, transaction);

		const avisos = await montarAvisos({ filial, m, uf: empresa.uf, saidas: todas.filter(daNota), produtos: [...produtosSt], compras: await marcarComSt(compras, transaction), devolucoes, regime: empresa.regime }, transaction);
		return { id, antes: resumo(atual), depois: resumo({ ...atual, ...valores }), resultado: { id, filial, ano: m.ano, mes: m.mes, ...valores, itens, avisos } };
	});
	await registrar(req, saida.id, saida.antes, saida.depois);
	return saida.resultado;
}

/* ------------------------------------------------------------------ valores informados, fechamento */

/**
 * corpo = { base_st, aliquota_st, valor_fcp_st } do item (total). Com o ST destacado na nota, só a alíquota interna. No PR,
 * usar_valor_compra = true aplica a alíquota sobre o valor da compra (ou sobre base_st, se a base for reduzida).
 */
async function informar(req, idEntrada, corpo = {}) {
	const saida = await b.emTransacao(null, async (transaction) => {
		const [e] = await b.consultar(`SELECT * FROM ${PRI}.ressarcimento_st_entrada WHERE ID = :id FOR UPDATE`, { id: Number(idEntrada) || 0 }, transaction);
		if (!e || !(await filiais.liberada(req, Number(e.FILIAL)))) throw new ErroRessarcimento('nao_encontrado', 'Compra não encontrada ou de empresa não liberada para você.');
		if (!regras.INFORMAVEIS.includes(e.ORIGEM)) throw new ErroRessarcimento('invalido', 'O ST desta compra foi lido da nota e não pode ser informado.');
		if ((await usadasEmFechada([Number(e.ID)], transaction)).size) throw new ErroRessarcimento('em_uso', 'Esta compra foi usada em um mês fechado. Reabra o mês antes.');
		const aliquota = n(corpo.aliquota_st);
		if (!(aliquota > 0) || aliquota >= 100) throw new ErroRessarcimento('invalido', 'Informe a alíquota interna do produto, entre 0 e 100%.');
		const data = e.DATA_ENTRADA instanceof Date ? e.DATA_ENTRADA.toISOString().slice(0, 10) : String(e.DATA_ENTRADA).slice(0, 10);
		const compra = (await leitura.lerCompras(Number(e.FILIAL), [Number(e.PRODUTO)], data, transaction)).find((c) => c.id_mvto === Number(e.ID_MVTO));
		if (!compra) throw new ErroRessarcimento('invalido', 'A nota desta compra não existe mais ou foi cancelada.');
		const pelaCompra = corpo.usar_valor_compra === true || corpo.usar_valor_compra === 'S';
		if (pelaCompra) {
			const empresa = await leitura.lerEmpresa(Number(e.FILIAL), transaction);
			if (!empresa || !doAdrc(empresa.uf)) throw new ErroRessarcimento('invalido', 'Usar o valor da compra como base só é aceito para empresas do Paraná.');
			if (n(compra.valor_subst) > 0 || e.RESPONSAVEL !== 'REMETENTE_INDIRETO') throw new ErroRessarcimento('invalido', 'O ST desta compra é conhecido: informe só a alíquota interna.');
		}
		let valores;
		if (pelaCompra) valores = regrasPr.valoresPelaCompra({ total: compra.total, base_reduzida: corpo.base_st, aliquota, valor_fcp_st: corpo.valor_fcp_st });
		else if (n(compra.valor_subst) > 0) valores = regras.valoresDaEntrada(compra, { xml: { aliquota_interna: aliquota } });
		else if (e.RESPONSAVEL === 'PROPRIO_DECLARANTE') {
			const doDesktop = (await leitura.lerDesktop([compra.id_nota], transaction)).get(`${compra.id_nota}|${compra.item}|${compra.produto}`);
			valores = regras.valoresDaEntrada(compra, { guia: { valor: doDesktop && doDesktop.guia.valor, aliquota } });
			if (!valores) throw new ErroRessarcimento('invalido', 'A guia de recolhimento desta compra não foi encontrada no MaestriaTech desktop.');
		} else {
			if (!(n(corpo.base_st) > 0)) throw new ErroRessarcimento('invalido', 'Informe a base de cálculo do ST retido.');
			valores = regras.valoresRetidos({ base_st: corpo.base_st, aliquota_st: aliquota, valor_fcp_st: corpo.valor_fcp_st }, compra.total, 'INFORMADA');
		}
		if (valores.origem === 'PENDENTE') throw new ErroRessarcimento('invalido', 'Com esta alíquota, o ICMS total fica menor que o ST destacado na nota. Confira a alíquota.');
		const novo = { ...colunasDe(valores), ORIGEM: pelaCompra ? 'VALOR_COMPRA' : 'INFORMADA' };
		await exigirCompraLivre(e, 'informar o ST da compra', transaction);
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_entrada SET ${COLUNAS_VALORES.map((c) => `${c} = :${c}`).join(', ')}, ID_USUARIO = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, { ...novo, usuario: usuario(req), id: e.ID }, transaction);
		await desatualizarPorCompra([Number(e.ID)], transaction);
		return { id: Number(e.ID), antes: Object.fromEntries(COLUNAS_VALORES.map((c) => [c, e[c]])), depois: novo };
	});
	await auditoria.registrar(req, {
		tabela: 'ressarcimento_st_entrada', entidade: 'Compra com ST', registroId: saida.id, acao: 'A', antes: saida.antes, depois: saida.depois,
		rotulos: { ORIGEM: 'Origem', RESPONSAVEL: 'Responsável pela retenção', BASE_ICMS: 'Base do ICMS próprio', BASE_ST: 'Base do ST', ALIQUOTA_ST: 'Alíquota', VALOR_ICMS: 'ICMS próprio', VALOR_ST: 'ICMS ST', VALOR_FCP_ST: 'FCP ST' },
	});
	return saida.depois;
}

const TIPOS_GUIA = { GNRE: 'GNRE', GR_PR: 'GR-PR' };
const ROTULOS_GUIA = { TIPO_GUIA: 'Tipo da guia', NUMERO_GUIA: 'Número da guia', DATA_EMISSAO_GUIA: 'Emissão da guia', DATA_PAGAMENTO_GUIA: 'Pagamento da guia', CODIGO_ARRECADACAO: 'Código de arrecadação', VALOR_GUIA: 'Valor da guia' };
const iso = (v) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10);
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** corpo = { tipo, numero, emissao, pagamento, codigo, valor }: a guia vai no arquivo e não muda o cálculo. */
async function guia(req, idEntrada, corpo = {}) {
	const algarismos = (v) => String(v ?? '').replace(/[\s./-]/g, '');
	const novo = {
		TIPO_GUIA: String(corpo.tipo || '').trim().toUpperCase(), NUMERO_GUIA: algarismos(corpo.numero), DATA_EMISSAO_GUIA: String(corpo.emissao || ''), DATA_PAGAMENTO_GUIA: String(corpo.pagamento || ''),
		CODIGO_ARRECADACAO: algarismos(corpo.codigo), VALOR_GUIA: r2(corpo.valor),
	};
	const problemas = [
		!TIPOS_GUIA[novo.TIPO_GUIA] && 'escolha o tipo da guia', !/^\d{1,16}$/.test(novo.NUMERO_GUIA) && 'o número da guia tem até 16 algarismos', !dataValida(novo.DATA_EMISSAO_GUIA) && 'informe a data de emissão',
		!dataValida(novo.DATA_PAGAMENTO_GUIA) && 'informe a data de pagamento', dataValida(novo.DATA_EMISSAO_GUIA) && dataValida(novo.DATA_PAGAMENTO_GUIA) && novo.DATA_PAGAMENTO_GUIA < novo.DATA_EMISSAO_GUIA && 'o pagamento é anterior à emissão',
		!/^\d{1,6}$/.test(novo.CODIGO_ARRECADACAO) && 'o código de arrecadação tem até 6 algarismos', !(novo.VALOR_GUIA > 0) && 'informe o valor da guia',
	].filter(Boolean);
	if (problemas.length) throw new ErroRessarcimento('invalido', `Confira a guia: ${problemas.join('; ')}.`);
	const saida = await b.emTransacao(null, async (transaction) => {
		const [e] = await b.consultar(`SELECT * FROM ${PRI}.ressarcimento_st_entrada WHERE ID = :id FOR UPDATE`, { id: Number(idEntrada) || 0 }, transaction);
		if (!e || !(await filiais.liberada(req, Number(e.FILIAL)))) throw new ErroRessarcimento('nao_encontrado', 'Compra não encontrada ou de empresa não liberada para você.');
		const empresa = await leitura.lerEmpresa(Number(e.FILIAL), transaction);
		if (!empresa || !doAdrc(empresa.uf)) throw new ErroRessarcimento('invalido', 'A guia de recolhimento só é pedida para empresas do Paraná.');
		if (e.RESPONSAVEL !== 'PROPRIO_DECLARANTE') throw new ErroRessarcimento('invalido', 'O ST desta compra foi recolhido pelo fornecedor: não há guia a informar.');
		if ((await usadasEmFechada([Number(e.ID)], transaction)).size) throw new ErroRessarcimento('em_uso', 'Esta compra foi usada em um mês fechado. Reabra o mês antes.');
		await exigirCompraLivre(e, 'informar a guia', transaction);
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_entrada SET ${Object.keys(novo).map((c) => `${c} = :${c}`).join(', ')}, ID_USUARIO = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...novo, usuario: usuario(req), agora: new Date(), id: e.ID }, transaction);
		return { id: Number(e.ID), antes: Object.fromEntries(Object.keys(novo).map((c) => [c, c.startsWith('DATA_') ? (e[c] ? iso(e[c]) : null) : c === 'VALOR_GUIA' ? (e[c] === null ? null : r2(e[c])) : e[c]])) };
	});
	await auditoria.registrar(req, { tabela: 'ressarcimento_st_entrada', entidade: 'Compra com ST', registroId: saida.id, acao: 'A', antes: saida.antes, depois: novo, rotulos: ROTULOS_GUIA });
	return novo;
}

async function mudarSituacao(req, id, preparar) {
	const saida = await b.emTransacao(null, async (transaction) => {
		const [ref] = await b.consultar(`SELECT FILIAL FROM ${PRI}.ressarcimento_st_apuracao WHERE ID = :id`, { id: Number(id) || 0 }, transaction);
		if (!ref || !(await filiais.liberada(req, Number(ref.FILIAL)))) throw new ErroRessarcimento('nao_encontrado', 'Apuração não encontrada ou de empresa não liberada para você.');
		const lista = await apuracoesDaEmpresa(Number(ref.FILIAL), transaction);
		const atual = lista.find((a) => Number(a.ID) === Number(id));
		await exigirAberto([{ filial: ref.FILIAL, mes: `${atual.ANO}-${p2(atual.MES)}` }], 'mudar o ressarcimento de ST', transaction);
		const novo = await preparar(atual, lista, transaction);
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_apuracao SET ${Object.keys(novo).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...novo, id: atual.ID }, transaction);
		return { antes: resumo(atual), depois: resumo({ ...atual, ...novo }) };
	});
	await registrar(req, Number(id), saida.antes, saida.depois);
	return saida.depois;
}

/**
 * PR: o protocolo vem do arquivo aceito pela Receita, com o mesmo valor da apuração. Sem ele, o mês só fecha com
 * sem_protocolo = true (a empresa não vai pedir a recuperação), e o SPED Fiscal não lança o crédito.
 */
async function protocoloDoArquivo(a, corpo, transaction) {
	if (!(n(a.VALOR_TOTAL) > 0)) return null;
	const [arquivo] = await b.consultar(`SELECT PROTOCOLO, VALOR_OUTRA_UF valor, VALOR_FECOP fecop FROM ${PRI}.ressarcimento_st_arquivo WHERE ID_APURACAO = :id AND SITUACAO = 'VALIDADO' ORDER BY ID DESC LIMIT 1`, { id: a.ID }, transaction);
	if (!arquivo) {
		if (corpo.sem_protocolo === true) return null;
		throw new ErroRessarcimento('em_uso', 'Falta o protocolo do ADRC-ST. Gere o arquivo, envie no portal da Receita e informe o protocolo antes de fechar.');
	}
	if (Math.abs(n(arquivo.valor) - n(a.VALOR_TOTAL)) > 0.004 || Math.abs(n(arquivo.fecop) - n(a.VALOR_FCP_ST)) > 0.004) throw new ErroRessarcimento('em_uso', `O valor apurado mudou depois do arquivo com o protocolo ${arquivo.PROTOCOLO}. Gere e envie um arquivo substituto antes de fechar.`);
	return arquivo.PROTOCOLO;
}

const fechar = (req, id, corpo = {}) => mudarSituacao(req, id, async (atual, lista, transaction) => {
	if (atual.SITUACAO === 'FECHADA') throw new ErroRessarcimento('em_uso', `O mês ${mesAno(atual)} já está fechado.`);
	if (atual.DESATUALIZADA === 'S') throw new ErroRessarcimento('em_uso', 'Um mês anterior ou uma compra mudou depois desta apuração. Apure de novo antes de fechar.');
	if (n(atual.PENDENTES) > 0) throw new ErroRessarcimento('em_uso', `Há ${atual.PENDENTES} item(ns) com pendência. Resolva e apure de novo antes de fechar.`);
	const aberta = lista.find((a) => a.SITUACAO === 'ABERTA' && a.ANO * 100 + a.MES < atual.ANO * 100 + atual.MES);
	if (aberta) throw new ErroRessarcimento('em_uso', `Feche antes o mês ${mesAno(aberta)}.`);
	const protocolo = doAdrc(atual.UF) ? await protocoloDoArquivo(atual, corpo, transaction) : String(corpo.protocolo || '').trim().slice(0, 60) || null;
	return { SITUACAO: 'FECHADA', PROTOCOLO: protocolo, ID_USUARIO_FECHAMENTO: usuario(req), DATA_FECHAMENTO: new Date() };
});

const reabrir = (req, id) => mudarSituacao(req, id, async (atual, lista, transaction) => {
	if (atual.SITUACAO !== 'FECHADA') throw new ErroRessarcimento('em_uso', `O mês ${mesAno(atual)} não está fechado.`);
	impedirComFechadaDepois(lista, atual.ANO, atual.MES);
	const [t] = await b.consultar(`SELECT ID FROM ${PRI}.sped_geracao WHERE FILIAL = :filial AND ANO = :ano AND MES = :mes AND SITUACAO = 'T' LIMIT 1`, { filial: atual.FILIAL, ano: atual.ANO, mes: atual.MES }, transaction);
	if (t) throw new ErroRessarcimento('em_uso', `O SPED Fiscal de ${mesAno(atual)} já foi transmitido: a apuração não pode ser reaberta.`);
	return { SITUACAO: 'ABERTA', ID_USUARIO_FECHAMENTO: null, DATA_FECHAMENTO: null };
});

module.exports = { ErroRessarcimento, avisosDaApuracao, relerMes, doAdrc, apurar, informar, guia, fechar, reabrir, lerMes };
