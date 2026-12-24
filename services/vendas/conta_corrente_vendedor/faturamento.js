const b = require('../../financeiro/baixa/banco');
const calculo = require('./faturamento_calculo');
const { efeito } = require('./regras');

/*
 * Conta corrente do vendedor ao faturar, cancelar e excluir a nota (SAX desktop: TContaCorrenteVendedorUtils,
 * LancarFaturamento e estornarFaturamento), sempre na transação da nota:
 *
 *   lancar(t, { nota })     venda ou brinde, crédito aprovado no pedido, frete, desconto da forma de pagamento, devolução
 *                           e frete do conhecimento; soma no saldo do vendedor. Devolve { lancamentos, avisos }.
 *   estornar(t, { nota })   um lançamento contrário para cada um da nota (o crédito ainda sem aceite só sai).
 *
 * Só com "Valores superiores" ou "Valores inferiores à tabela" ligado na empresa DA NOTA (o desktop lia os parâmetros da
 * empresa do login), com o cálculo ativo no cadastro do vendedor e, se a empresa não usa todas as transações, com a
 * transação e a série na lista dela. Base sem as colunas CCV_* (desktop antigo): não faz nada.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const sim = (v) => texto(v).toUpperCase() === 'S';
const { r2 } = calculo;
const moeda = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const OBS_ESTORNO = 'ESTORNO/CANCELAMENTO DE FATURAMENTO';

/** Consulta de tabela que pode não existir na base (recurso novo do desktop): lista vazia. */
async function opcional(sql, p, t) {
	try {
		return await b.consultar(sql, p, t);
	} catch (e) {
		if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(((e && (e.original || e.parent)) || e || {}).code)) return [];
		throw e;
	}
}

async function empresaDaNota(filial, t) {
	const [e] = await b.consultar(`SELECT * FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t);
	return e || {};
}
const usaContaCorrente = (e) => sim(e.CCV_VALOR_SUPERIOR_TABELA) || sim(e.CCV_VALOR_INFERIOR_TABELA);

async function lerNota(nota, t) {
	const [n] = await b.consultar(`SELECT n.CODIGO codigo, n.FILIAL filial, n.TRANSACAO transacao, n.SERIE serie, n.NUMERO_NF numero, n.VEND1 vendedor,
			DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') emissao, DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d') entrada, DATE_FORMAT(n.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') cadastro,
			n.TOTAL_NF total, n.TOTAL_PRODUTOS produtos, n.VALOR_FRETE frete, n.FORMA_PAGAMENTO forma, n.NF_DEVOLVIDA devolvida, n.USUARIO_FATURAMENTO_ID usuario,
			(SELECT TRIM(s.NOME) FROM ${b.PRI()}.series s WHERE s.CODIGO = n.SERIE) serie_nome
		FROM ${b.PRI()}.cad_nf n WHERE n.CODIGO = :nota`, { nota }, t);
	return n || null;
}

/** Tabelas de preço que entram no cálculo (null = todas). */
async function tabelasDaEmpresa(e, filial, t) {
	if (!sim(e.CCV_UTILIZAR_TABELAS_PRECO)) return null;
	const l = await opcional(`SELECT TABELA_PRECO_ID id FROM ${b.PRI()}.tabela_conta_corrente_vendedor WHERE EMPRESA_ID = :filial`, { filial }, t);
	return l.length ? new Set(l.map((x) => num(x.id))) : null; // lista vazia = todas, como o desktop
}

/** Grava o lançamento e os itens e, com aceite, soma no saldo do vendedor. */
async function gravar(t, l) {
	const id = num(await b.inserir(`INSERT INTO ${b.PRI()}.lancamento_conta_corrente (EMPRESA_ID, FATURAMENTO_ID, TIPO_DOCUMENTO, CLIENTE_ID,
			FORNECEDOR_TRANSPORTADOR_ID, USUARIO_VENDEDOR_ID, TIPO_MOVIMENTO, DATA_LANCAMENTO, DATA_FATURAMENTO, VALOR, DESCRICAO, OBSERVACAO,
			ACEITE, VERIFICACAO_FINANCEIRA, USUARIO_ID, DATA_HORA_LANCAMENTO)
		VALUES (:empresa, :nota, :tipo, NULL, NULL, :vendedor, :movimento, :data, :data_faturamento, :valor, :descricao, :observacao, :aceite, 'N', :usuario, :data_hora)`, {
		empresa: l.empresa, nota: l.nota, tipo: l.tipo, vendedor: l.vendedor, movimento: l.movimento, data: l.data, data_faturamento: l.data_faturamento || l.data,
		valor: l.valor, descricao: l.descricao, observacao: l.observacao || '', aceite: l.aceite || 'S', usuario: num(l.usuario), data_hora: l.data_hora,
	}, t));
	for (const i of l.itens || []) {
		await b.inserir(`INSERT INTO ${b.PRI()}.item_lancamento_conta_corrente (LANCAMENTO_CONTA_CORRENTE_ID, PRODUTO_ID, QUANTIDADE, VALOR_TABELA,
				VALOR_FATURAMENTO, VALOR_DESCONTO, TABELA_PRECO_ID) VALUES (:id, :produto, :quantidade, :tabela, :vendido, :desconto, :tabela_preco)`,
		{ id, produto: i.produto, quantidade: r2(i.quantidade), tabela: r2(i.tabela), vendido: r2(i.vendido), desconto: r2(i.desconto), tabela_preco: num(i.tabela_preco) }, t);
	}
	if ((l.aceite || 'S') === 'S') {
		await b.executar(`UPDATE ${b.PUB()}.cad_vend SET SALDO_CONTA_CORRENTE = COALESCE(SALDO_CONTA_CORRENTE, 0) + :delta WHERE CODIGO = :vendedor`,
			{ delta: r2(efeito(l.movimento, l.valor)), vendedor: l.vendedor }, t);
	}
	return { id, tipo: l.tipo, movimento: l.movimento, valor: l.valor, vendedor: l.vendedor, aceite: l.aceite || 'S', descricao: l.descricao };
}

/** Crédito aprovado nos pedidos da nota (464.11), por item, com o que esta nota faturou de cada um. */
async function creditosDosPedidos(nota, t) {
	const linhas = await opcional(`SELECT c.ORCAMENTO_ID pedido, c.USUARIO_ID usuario, c.OBSERVACAO_LANCAMENTO observacao, i.VALOR valor, po.PRODUTO produto,
			po.TABELA tabela_preco, po.QUANTIDADE quantidade, po.QTDE_FATURADA faturada_total,
			(SELECT SUM(f.QTDE_FATURADA) FROM ${b.PRI()}.itens_ped_fatur f WHERE f.PEDIDO = po.ORCAMENTO AND f.COMP_VEND = 'V' AND f.FATUR = :nota
				AND f.SEQUENCIA = po.SEQUENCIA AND f.PROD_SERV = 'P') faturada_nota
		FROM ${b.PRI()}.pedidos_nf p
		JOIN ${b.PRI()}.cad_orca_credito_conta_corrente c ON c.ORCAMENTO_ID = p.PEDIDO
		JOIN ${b.PRI()}.pro_orca_credito_conta_corrente i ON i.ORCAMENTO_CREDITO_CONTA_CORR_ID = c.ID
		JOIN ${b.PRI()}.pro_orca po ON po.CODIGO = i.PRO_ORCA_ID AND po.ORCAMENTO = p.PEDIDO
		WHERE p.NF = :nota AND p.COMP_VEND = 'V' ORDER BY c.ORCAMENTO_ID, po.SEQUENCIA`, { nota }, t);
	const pedidos = new Map();
	for (const l of linhas) {
		if (!pedidos.has(num(l.pedido))) pedidos.set(num(l.pedido), { usuario: num(l.usuario), observacao: texto(l.observacao), linhas: [] });
		pedidos.get(num(l.pedido)).linhas.push(l);
	}
	return [...pedidos.values()].map((p) => ({ ...p, ...calculo.creditoDoPedido(p.linhas) })).filter((p) => p.valor > 0);
}

async function lancarSaida(t, { n, e, tr, itens, base }) {
	const feitos = [];
	const avisos = [];
	const brinde = sim(tr.brinde);
	if (brinde && !sim(e.CCV_BRINDES)) return { lancamentos: [], avisos };
	const v = calculo.venda({
		itens, brinde, percentualDesconto: e.CCV_PERCENTUAL_DESCONTO, brutoVenda: sim(e.CCV_CALCULAR_VALOR_BRUTO_VENDA), brutoItem: sim(e.CCV_CALCULAR_VALOR_BRUTO_ITEM),
	});
	if (v.semTabela.length) avisos.push(`Conta corrente do vendedor: ${v.semTabela.length} item(ns) sem preço de tabela ficaram de fora do cálculo.`);
	if (v.valor > 0) {
		feitos.push(await gravar(t, { ...base, tipo: brinde ? 'BRINDE' : 'FATURAMENTO', movimento: v.movimento, valor: v.valor, itens: v.itens }));
		for (const c of await creditosDosPedidos(n.codigo, t)) {
			feitos.push(await gravar(t, { ...base, tipo: 'LANCAMENTO_DIRETO', movimento: 'CREDITO', valor: c.valor, itens: c.itens, aceite: 'N', usuario: c.usuario, observacao: c.observacao }));
		}
	}
	if (num(n.frete) > 0 && sim(e.CCV_FRETE)) feitos.push(await gravar(t, { ...base, tipo: 'FRETE', movimento: 'CREDITO', valor: r2(n.frete) }));
	if (sim(tr.gera_financeiro)) {
		const [d] = await opcional(`SELECT PERCENTUAL_DESCONTO p FROM ${b.PRI()}.descont_conta_corrente_vendedor WHERE EMPRESA_ID = :filial AND FORMA_PAGAMENTO_ID = :forma ORDER BY ID LIMIT 1`,
			{ filial: num(n.filial), forma: num(n.forma) }, t);
		const valor = r2(num(n.produtos) * (num(d && d.p) / 100));
		if (valor > 0) feitos.push(await gravar(t, { ...base, tipo: 'DESCONTO', movimento: 'CREDITO', valor }));
	}
	return { lancamentos: feitos, avisos };
}

async function lancarDevolucao(t, { n, e, tr, itens, base }) {
	if (!sim(e.CCV_DEVOLUCAO_MERCADORIA)) return [];
	const origem = await b.consultar(`SELECT i.PRODUTO_ID produto, i.TABELA_PRECO_ID tabela_preco, i.QUANTIDADE quantidade, i.VALOR_TABELA tabela,
			i.VALOR_FATURAMENTO vendido, i.VALOR_DESCONTO desconto
		FROM ${b.PRI()}.item_lancamento_conta_corrente i JOIN ${b.PRI()}.lancamento_conta_corrente l ON l.ID = i.LANCAMENTO_CONTA_CORRENTE_ID
		WHERE l.FATURAMENTO_ID = :origem AND l.TIPO_DOCUMENTO = 'FATURAMENTO' AND COALESCE(l.OBSERVACAO, '') NOT LIKE '${OBS_ESTORNO}%' ORDER BY i.ID`, { origem: num(n.devolvida) }, t);
	const entrada = texto(tr.ent_sai).toUpperCase() === 'E';
	const d = calculo.devolucao({ itens, origem, entrada, transacaoDevolucao: texto(tr.tipo).toUpperCase() === 'D' });
	const feitos = [];
	if (d.valor > 0) feitos.push(await gravar(t, { ...base, tipo: 'FATURAMENTO', movimento: d.movimento, valor: d.valor, itens: d.itens }));
	if (num(n.frete) > 0 && entrada && sim(e.CCV_FRETE)) feitos.push(await gravar(t, { ...base, tipo: 'FRETE', movimento: 'DEBITO', valor: r2(n.frete) }));
	return feitos;
}

/** Conhecimento de transporte: débito para o vendedor das notas transportadas (o primeiro, como o desktop). */
async function lancarConhecimento(t, { n, e, base }) {
	if (!sim(e.CCV_FRETE)) return [];
	const [v] = await b.consultar(`SELECT nf.VEND1 vendedor, SUM(nf.TOTAL_NF - nf.VALOR_FRETE) valor, SUM(nf.VALOR_FRETE) frete FROM ${b.PRI()}.cad_nf nf
		JOIN ${b.PRI()}.fatur_refer fr ON fr.REFERENCIADO = nf.CODIGO WHERE fr.REFERENCIADOR = :nota GROUP BY nf.VEND1 ORDER BY nf.VEND1 LIMIT 1`, { nota: num(n.codigo) }, t);
	const produtos = num(v && v.valor);
	if (!produtos || !num(v.vendedor)) return [];
	const limite = num(e.CCV_PERCENTUAL_LIMITE_FRETE);
	const valor = r2(calculo.freteConhecimento({ produtos, frete: n.total, minimoIsencao: e.CCV_VALOR_MINIMO_ISENCAO_FRETE, percentualLimite: limite }));
	if (!(valor > 0)) return [];
	const observacao = [`Valor do Faturamento(CTE): R$${moeda(n.total)}`, `Valor do Frete nos Faturamentos: R$${moeda(v.frete)}`, `Valor dos Produtos: R$${moeda(produtos)}`,
		`Percentual Frete/Produtos: ${moeda((num(n.total) / produtos) * 100)}`, `Percentual Limite Frete: ${moeda(limite)}`, `Valor Limite do Frete: R$${moeda((produtos * limite) / 100)}`,
		`Resultado: R$${moeda(valor)}`].join('\r\n');
	return [await gravar(t, { ...base, vendedor: num(v.vendedor), tipo: 'FRETE', movimento: 'DEBITO', valor, data: n.entrada || n.emissao, observacao })];
}

/** Lança a nota na conta corrente do vendedor. Chame depois dos itens, dos tributos e dos vínculos com o pedido. */
async function lancar(t, { nota }) {
	const vazio = { lancamentos: [], avisos: [] };
	const n = await lerNota(num(nota), t);
	if (!n) return vazio;
	const e = await empresaDaNota(num(n.filial), t);
	if (!usaContaCorrente(e)) return vazio;
	const [vend] = await b.consultar(`SELECT CALCULO_CONTA_CORRENTE_ATIVA ativa FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: num(n.vendedor) }, t);
	if (!vend || !sim(vend.ativa)) return vazio;
	if ('UTILIZAR_TODAS_TRANSACOES_CCV' in e && !sim(e.UTILIZAR_TODAS_TRANSACOES_CCV)) {
		const [x] = await opcional(`SELECT ID FROM ${b.PRI()}.transacao_ccv WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :transacao AND SERIE_ID = :serie LIMIT 1`,
			{ filial: num(n.filial), transacao: num(n.transacao), serie: num(n.serie) }, t);
		if (!x) return vazio;
	}
	const [tr] = await b.consultar(`SELECT ENT_SAI ent_sai, TIPO tipo, GERA_FINANCEIRO gera_financeiro, BRINDE_CONTA_CORRENTE_VENDEDOR brinde FROM ${b.PRI()}.transacoes
		WHERE CODIGO = :transacao ORDER BY (FILIAL = :filial) DESC LIMIT 1`, { transacao: num(n.transacao), filial: num(n.filial) }, t);
	if (!tr) return vazio;

	const base = {
		empresa: num(n.filial), nota: num(n.codigo), vendedor: num(n.vendedor), data: n.emissao, usuario: num(n.usuario),
		data_hora: n.cadastro && n.cadastro > '1900' ? n.cadastro : Object.values(b.agora()).join(' '),
		descricao: `${n.serie_nome ? `${n.serie_nome} - ` : ''}${String(num(n.numero)).padStart(9, '0')}`,
	};
	const saida = texto(tr.ent_sai).toUpperCase() === 'S';
	if (!saida && !num(n.devolvida)) {
		return { lancamentos: texto(tr.tipo).toUpperCase() === 'H' ? await lancarConhecimento(t, { n, e, base }) : [], avisos: [] };
	}
	const tabelas = await tabelasDaEmpresa(e, num(n.filial), t);
	const itens = (await b.consultar(`SELECT PRODUTO produto, PRECO_TABELA preco_tabela, VALOR_UNITARIO unitario, QUANTIDADE quantidade, COD_TABELA tabela_preco,
			VALOR_DESCONTO desconto, FATOR_VAL fator_val, FATOR_QTDE fator_qtde FROM ${b.PRI()}.mvto_produtos WHERE CHAVE_MVTO = :nota AND TIPO = 'F' ORDER BY ITEM, CODIGO`,
	{ nota: num(n.codigo) }, t)).filter((i) => !tabelas || !saida || tabelas.has(num(i.tabela_preco)));
	if (saida) return lancarSaida(t, { n, e, tr, itens, base });
	return { lancamentos: await lancarDevolucao(t, { n, e, tr, itens, base }), avisos: [] };
}

/**
 * Desfaz na conta corrente o que a nota lançou (cancelamento e exclusão): um lançamento contrário, com os itens, para cada
 * um da nota. O crédito do pedido ainda sem aceite nunca entrou no saldo: só é apagado (o desktop estornava mesmo assim).
 * Nota já estornada não estorna de novo. Quem exclui a nota chama antes de apagar cad_nf (o vínculo vira nulo e o par fica).
 */
async function estornar(t, { nota, usuario = 0 }) {
	const lista = await opcional(`SELECT ID id, EMPRESA_ID empresa, TIPO_DOCUMENTO tipo, USUARIO_VENDEDOR_ID vendedor, TIPO_MOVIMENTO movimento, VALOR valor,
			DESCRICAO descricao, OBSERVACAO observacao, ACEITE aceite, DATE_FORMAT(DATA_FATURAMENTO, '%Y-%m-%d') data_faturamento
		FROM ${b.PRI()}.lancamento_conta_corrente WHERE FATURAMENTO_ID = :nota AND TIPO_DOCUMENTO <> 'SALDO_ANTERIOR' ORDER BY ID FOR UPDATE`, { nota: num(nota) }, t);
	if (!lista.length || lista.some((l) => texto(l.observacao).startsWith(OBS_ESTORNO))) return { lancamentos: [], excluidos: [] };
	const hoje = b.agora();
	const lancamentos = [];
	const excluidos = [];
	for (const l of lista) {
		if (l.tipo === 'LANCAMENTO_DIRETO' && !sim(l.aceite)) {
			await b.executar(`DELETE FROM ${b.PRI()}.item_lancamento_conta_corrente WHERE LANCAMENTO_CONTA_CORRENTE_ID = :id`, { id: l.id }, t);
			await b.executar(`DELETE FROM ${b.PRI()}.lancamento_conta_corrente WHERE ID = :id`, { id: l.id }, t);
			excluidos.push({ id: num(l.id), tipo: l.tipo, movimento: l.movimento, valor: num(l.valor), vendedor: num(l.vendedor), descricao: texto(l.descricao) });
			continue;
		}
		const itens = await b.consultar(`SELECT PRODUTO_ID produto, TABELA_PRECO_ID tabela_preco, QUANTIDADE quantidade, VALOR_TABELA tabela, VALOR_FATURAMENTO vendido,
			VALOR_DESCONTO desconto FROM ${b.PRI()}.item_lancamento_conta_corrente WHERE LANCAMENTO_CONTA_CORRENTE_ID = :id ORDER BY ID`, { id: l.id }, t);
		lancamentos.push(await gravar(t, {
			empresa: num(l.empresa), nota: num(nota), tipo: l.tipo, vendedor: num(l.vendedor), movimento: l.movimento === 'CREDITO' ? 'DEBITO' : 'CREDITO', valor: num(l.valor),
			data: hoje.data, data_faturamento: l.data_faturamento, descricao: texto(l.descricao), observacao: OBS_ESTORNO, usuario, data_hora: `${hoje.data} ${hoje.hora}`, itens,
		}));
	}
	return { lancamentos, excluidos };
}

/** Auditoria dos lançamentos gravados (ou apagados) com a nota, depois do commit: falha só vai para o console. */
async function registrarLogs(req, { lancamentos = [], excluidos = [] } = {}, motivo = 'faturamento') {
	if (!req || !(lancamentos.length + excluidos.length)) return;
	const auditoria = require('../../../utils/auditoria');
	const { TIPOS_DOCUMENTO, MOVIMENTOS } = require('./tabelas');
	const rotulos = { tipo: 'Tipo', movimento: 'Movimento', valor: 'Valor', vendedor: 'Vendedor', aceite: 'Aceite' };
	const dados = (l) => ({ tipo: TIPOS_DOCUMENTO[l.tipo] || l.tipo, movimento: MOVIMENTOS[l.movimento] || l.movimento, valor: l.valor, vendedor: l.vendedor, ...(l.aceite ? { aceite: l.aceite } : {}) });
	const base = { tabela: 'lancamento_conta_corrente', entidade: 'Lançamento de conta corrente', rotulos };
	try {
		for (const l of lancamentos) await auditoria.registrar(req, { ...base, registroId: l.id, acao: 'I', antes: null, depois: dados(l), descricao: `${l.descricao} - ${motivo}` });
		for (const l of excluidos) await auditoria.registrar(req, { ...base, registroId: l.id, acao: 'E', antes: dados(l), descricao: `${l.descricao} - ${motivo}` });
	} catch (e) {
		console.error('Log da conta corrente do vendedor', e && e.message);
	}
}

module.exports = { lancar, estornar, registrarLogs, OBS_ESTORNO };
