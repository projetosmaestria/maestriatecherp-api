const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const vencimentos = require('../../../utils/vencimento');
const Faturamento = require('../../../models/financeiro/faturamentos');
const Produto = require('../../../models/compra/produto');
const Transacoes = require('../../../models/geral/transacoes');
const nucleo = require('../../financeiro/nota_nucleo');
const rastreabilidade = require('../../financeiro/rastreabilidade_nfe');
const dadosVeiculo = require('../../financeiro/dados_veiculo_nfe');
const lotesEstoque = require('../../estoque/lotes');
const tributacaoNota = require('../../fiscal/tributacao/nota');
const { ErroCalculo } = require('../../fiscal/tributacao/contexto');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const agrupamento = require('../../financeiro/agrupamento');
const balanco = require('../../estoque/balanco');
const auditoria = require('../../../utils/auditoria');
const nucleoSaida = require('../nota_saida_nucleo');
const contaCorrenteVendedor = require('../conta_corrente_vendedor/faturamento');
const dados = require('./dados');
const regras = require('./regras');
const notaSaidaRegras = require('../nota_saida/regras');
const helper = require('../../../utils/helper.util');
const fretePagar = require('../previsao_viagem/frete_pagar');
const previsaoFaturamento = require('../previsao_viagem/faturamento');

/*
 * Faturar o pedido de venda (POST /pedidos_venda/:id/faturar), etapa 1 do faturamento de saída (decisões aprovadas em
 * 05/12/2026, docs/faturamento_saida/01_faturar_pedido.md). Como o `Faturar` do desktop (VENDAS/FuncoesVendas.pas),
 * mas numa transação única (o desktop grava sem transação): pedido travado, número pela série, cad_nf, vendedores,
 * produtos pela rotina única de estoque (nota_nucleo.gravarItem), serviços, tributos pelo serviço único
 * (tributacao/nota.gravarTributos; com a empresa sem recalcular, os do pedido como digitados), títulos a receber das
 * parcelas do pedido (com o responsável financeiro, como o agrupamento), vínculos com o pedido (pedidos_nf,
 * itens_ped_fatur, lotes_series_ped_fatur), quantidades e situação do pedido, datas de compra do cliente e auditoria.
 * Depois da transação (não desfazem a nota): comissões pelo motor e, com COMIS_ORC, as do pedido.
 * Desde a etapa 2 (05/12/2026), títulos, vendedores, crédito, datas de compra e comissões vêm do núcleo comum das notas
 * de saída (services/vendas/nota_saida_nucleo), o mesmo da nota manual, e o balanço/corretor de estoque é conferido.
 * Etapa 3 (06/12/2026, docs/faturamento_saida/03_varios_pedidos.md): vários pedidos do mesmo cliente, empresa, transação
 * e responsável numa nota só (até 50), na mesma transação: cad_nf.PEDIDO = 0, um vínculo por pedido, itens numerados na
 * ordem dos pedidos, vendedores de todos (limite da série), parcelas juntadas (forma igual) ou refeitas pela forma
 * escolhida (formas diferentes), crédito conferido uma vez para o total e a situação de cada pedido.
 * Ordem de faturamento (20/12/2026, docs/ordem_faturamento/02_faturar_estornar.md): `faturar` aceita `ganchos` do modo
 * ordem (services/vendas/ordem_faturamento/faturar.js), chamados dentro da mesma transação da nota: `aoCarregar` (ajusta
 * os pedidos lidos: desconto e NBS da ordem, parcela do contrato), `titulos` (liga o título já existente da parcela do
 * contrato), `aposGravar` (vínculos com a ordem), `aceitaContrato` e `permissaoCredito`. Transação de outras saídas
 * (TIPO 'O') aceita também no faturar pedido comum (decisão 5). Contrato (TIPO 4), como o desktop: serviços somam só
 * QTDE_FATURADA, a situação do contrato não muda e as parcelas não são marcadas em bloco.
 * Ordem de recebimentos (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md): com `ganchos.recebimento` a nota
 * é de um título já recebido — pedido faturado (FI) também entra, os itens e a situação do pedido não mudam (a nota não
 * consome a quantidade do pedido; itens_ped_fatur fica com quantidade zero, só como vínculo) e as parcelas não são
 * marcadas em bloco (o gancho marca a do título). Os produtos da parcela entram na nota sem movimentar o estoque (o
 * movimento fica com ENT_SAI 'X', sem setor, separação nem lotes): a nota de cada título leva a quantidade inteira do
 * item, e o desktop, que baixava o estoque dela a cada parcela, tirava do estoque várias vezes o mesmo produto.
 * Contrato da Editora (22/12/2026, services/editora/contratos/faturamento.js): o gancho `aoCarregar` marca o pedido lido
 * com `comoPedido` (o contrato consome quantidade, muda de situação e marca as parcelas, como um pedido).
 */

class ErroFaturar extends Error {
	constructor(status, mensagem, erros = [], extra = {}) {
		super(mensagem);
		this.status = status;
		this.erros = erros;
		this.extra = extra;
	}
}

const PERMISSAO_LIBERAR_CREDITO = { codigo: '017.21', nome: 'Liberar venda' };
const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').trim().toUpperCase() === 'S';
const texto = (v) => String(v ?? '').trim();
const { arred } = regras;

// Colunas do pedido copiadas para a nota quando as duas tabelas têm (transporte, volumes, entrega, projeto...)
const COPIAR_DO_PEDIDO = [
	'VEICULO', 'QUILOMETRAGEM_ATUAL', 'FORMA_PAGAMENTO', 'TABELA', 'FRETE', 'TRANSPORTADORA', 'PLACA_VEICULO', 'ESTADO_VEICULO',
	'RNTC_VEICULO', 'PLACA_REBOQUE_1', 'ESTADO_REBOQUE_1', 'RNTC_REBOQUE_1', 'PLACA_REBOQUE_2', 'ESTADO_REBOQUE_2', 'RNTC_REBOQUE_2',
	'QUANTIDADE', 'ESPECIE', 'MARCA', 'NUMERO', 'PESO_BRUTO', 'PESO_LIQUIDO', 'PREVISAO_ENTREGA', 'NOME_CLIENTE_ENTREGA', 'ID_INTERNA',
	// Cotação Datafrete do pedido: a nota herda e a envia à Datafrete depois de autorizada (services/logistica/datafrete/fila.js)
	'COTACAO_DATAFRETE_ID',
	'ID_MOEDA', 'indice_moeda', 'INDICADOR_PRESENCA', 'PARA_CONSUMO', 'DATA_REFER', 'PEDIDO_OS', 'ID_PROJETO', 'ID_ATIVIDADE',
	'MARKETPLACE_INTERMEDIADOR_ID', 'INTERMEDIADOR_PAGAMENTO_ID', 'SUBTR_ISSQN', 'SUBTR_INSS', 'SUBTR_IRRF', 'SUBTR_CSLL',
	'ITEM_SERVICO', 'ITEM_SERVICO_NBS', 'TRIBUTACAO_MUNICIPIO_ID', 'CODIGO_SERVICO_MUNICIPIO', 'COD_EXTERNO', 'COD_SITE',
	'TIPO_EMBALAGEM_CORREIOS', 'ALTURA_EMBALAGEM_CORREIOS', 'LARGURA_EMBALAGEM_CORREIOS', 'COMPRIMENTO_EMBALAGEM_CORREIOS',
	'DIAMETRO_EMBALAGEM_CORREIOS', 'MULTIPLAS_INSCRICOES_ID',
];

/** Impostos do item do pedido como digitados (empresa com RECALC_TRIBUTOS = 'N'); sem CST no pedido, null = pela regra. */
function digitadosDoPedido(l, rotulo) {
	if (texto(l.CST).length < 3) return null;
	const r = tributacaoNota.colunasDigitadas({
		cst: l.CST, aliquota_icms: l.ALIQ_ICMS, incidencia_icms: num(l.INCI_ICMS) || 100, aliquota_st: l.ALIQ_SUBST, margem_st: l.MARG_SUBST,
		incidencia_st: l.INCID_SUBST, cst_ipi: l.CST_IPI, aliquota_ipi: l.ALIQ_VAL_IPI, tipo_ipi: l.TIPO_TRIBUT_IPI,
		cst_pis: l.CST_PIS, aliquota_pis: l.ALIQ_PIS, cst_cofins: l.CST_COFINS, aliquota_cofins: l.ALIQ_COFINS, aliquota_fcp: l.ALIQ_FCP,
	}, rotulo);
	return r.colunas;
}

/**
 * Quantidades escolhidas na tela: [{ pedido?, tipo: 'P'|'S', sequencia, quantidade }] → Map 'P:3' → quantidade, só as do
 * pedido informado (com um pedido só, também as que vêm sem `pedido`, como na etapa 1).
 */
function escolhas(corpo, pedido = 0, unico = true) {
	const m = new Map();
	for (const i of Array.isArray(corpo.itens) ? corpo.itens : []) {
		const dele = num(i.pedido) ? num(i.pedido) === num(pedido) : unico;
		if (!dele) continue;
		m.set(`${String(i.tipo || 'P').toUpperCase() === 'S' ? 'S' : 'P'}:${num(i.sequencia)}`, i.quantidade);
	}
	return m;
}

/** Dado digitado nos produtos (`itens[].<campo>`), pela mesma chave de `escolhas`: Map 'P:3' → o que veio no campo. */
function digitadosNosProdutos(corpo, campo, pedido = 0, unico = true) {
	const com = (Array.isArray(corpo.itens) ? corpo.itens : []).filter((i) => i && i[campo] && String(i.tipo || 'P').toUpperCase() !== 'S');
	return escolhas({ itens: com.map((i) => ({ ...i, quantidade: i[campo] })) }, pedido, unico);
}
/** Rastreabilidade digitada nos produtos: { lote, quantidade?, fabricacao, validade }. */
const rastrosDigitados = (corpo, pedido, unico) => digitadosNosProdutos(corpo, 'rastreabilidade', pedido, unico);

// Contrato (cad_orca.TIPO 4): só pela ordem de faturamento, que fatura a parcela do mês (a situação do contrato não muda)
const ehContrato = (p) => String(p && p.TIPO) === '4';
// Contrato na ordem de faturamento: o aprovado continua "em aberto" (EA, como o desktop) ou aprovado (AI...); fora
// ficam o cancelado (CA), o reprovado (RE) e o baixado (BM) — o desktop faturava qualquer situação
const SITUACOES_CONTRATO = ['EA', 'AI', 'AP', 'FP', 'FI'];
// Contrato faturado por parcela do mês (o da Editora, marcado `comoPedido`, segue as regras do pedido)
const contratoMensal = (d) => ehContrato(d.pedido) && !d.comoPedido;

/**
 * Tipo, situação e fulfillment do pedido (o que impede faturar qualquer item dele). Com `integracao` (faturamento
 * automático do Xkey Marketplace, etapa 5), o pedido fulfillment é aceito: a nota é a que o marketplace emitiu.
 */
function conferirSituacao(p, prefixo, { integracao = false, aceitaContrato = false, recebimento = false, situacoes = SITUACOES_CONTRATO } = {}) {
	const erros = [];
	if (recebimento && !ehContrato(p)) {
		if (!['AI', 'AP', 'FP', 'FI'].includes(texto(p.SITUACAO).toUpperCase())) erros.push(`${prefixo}O pedido está na situação ${texto(p.SITUACAO) || 'em aberto'}: só pedidos aprovados ou faturados entram na ordem de recebimentos.`);
	} else if (aceitaContrato && ehContrato(p)) {
		if (!situacoes.includes(texto(p.SITUACAO).toUpperCase())) {
			erros.push(situacoes === SITUACOES_CONTRATO
				? `${prefixo}O contrato está na situação ${texto(p.SITUACAO) || 'em branco'} (cancelado, reprovado ou baixado): não é faturado.`
				: `${prefixo}O contrato está na situação ${texto(p.SITUACAO) || 'em branco'}: só entra o contrato na situação ${situacoes.join(', ')}.`);
		}
	} else if (!regras.TIPOS_FATURAVEIS.includes(String(p.TIPO))) erros.push(`${prefixo}Só pedidos de venda e ordens de serviço podem ser faturados aqui (contratos e devoluções têm rotina própria).`);
	else if (!regras.SITUACOES_FATURAVEIS.includes(texto(p.SITUACAO).toUpperCase())) {
		erros.push(`${prefixo}O pedido está na situação ${texto(p.SITUACAO) || 'em aberto'}: só pedidos aprovados (integral ou parcial) ou faturados em parte podem ser faturados.`);
	}
	if (!integracao && ['MERCADOLIVRE_FULFILLMENT', 'B2W_FULFILLMENT', 'MAGALU_FULFILLMENT'].some((col) => sn(p[col]))) {
		erros.push(`${prefixo}O pedido foi gerado como fulfillment (o marketplace emite a nota): não é faturado aqui.`);
	}
	return erros;
}

/** Itens de um pedido com a quantidade escolhida, conferidos (saldo, permuta, recálculo, valor zero). */
function conferirItens(d, tr, corpo, { varios, empresa, recebimento = false }) {
	const p = d.pedido;
	const erros = [];
	const aFaturar = dados.itensAFaturar(d, tr, { semEstoque: recebimento });
	const escolha = escolhas(corpo, num(p.CODIGO), !varios);
	const rastros = rastrosDigitados(corpo, num(p.CODIGO), !varios);
	const veiculos = digitadosNosProdutos(corpo, 'dados_veiculo', num(p.CODIGO), !varios);
	const avisos = [];
	const doPedido = varios ? `Pedido ${num(p.CODIGO)}, ` : '';
	const produtos = [];
	for (const i of aFaturar.produtos) {
		const rotulo = `${doPedido}${varios ? 'item' : 'Item'} ${i.sequencia} (produto ${i.produto}${i.descricao ? ` - ${i.descricao}` : ''})`;
		const q = regras.quantidadeInformada(escolha.get(`P:${i.sequencia}`), i.maximo, rotulo);
		if (q.erro) { erros.push(q.erro); continue; }
		if (!(q.quantidade > 0)) continue;
		if (sn(i.linha.PERMUTA)) erros.push(`${rotulo}: item em permuta não pode ser faturado pelo pedido.`);
		if (sn(i.linha.BLOQ_RECALC)) erros.push(`${rotulo}: o produto está bloqueado para recálculo de preço.`);
		const rastro = rastreabilidade.lerDigitado(rastros.get(`P:${i.sequencia}`), { quantidade: q.quantidade, rotulo, ligado: sn(d.parametros && d.parametros.INFORMAR_RASTREABILIDADE_VENDAS) });
		erros.push(...rastro.erros);
		avisos.push(...rastro.avisos);
		const veiculo = dadosVeiculo.lerDigitado(veiculos.get(`P:${i.sequencia}`), { quantidade: q.quantidade, rotulo });
		erros.push(...veiculo.erros);
		avisos.push(...veiculo.avisos);
		produtos.push({ ...i, quantidade: q.quantidade, rotulo, pedido: num(p.CODIGO), rastro: rastro.linha, veiculo: veiculo.linha });
	}
	const servicos = [];
	for (const i of aFaturar.servicos) {
		const rotulo = `${doPedido}${varios ? 'serviço' : 'Serviço'} ${i.sequencia} (${i.servico}${i.descricao ? ` - ${i.descricao}` : ''})`;
		const q = regras.quantidadeInformada(escolha.get(`S:${i.sequencia}`), i.maximo, rotulo);
		if (q.erro) { erros.push(q.erro); continue; }
		if (q.quantidade > 0) servicos.push({ ...i, quantidade: q.quantidade, rotulo, pedido: num(p.CODIGO) });
	}
	if (tr && !produtos.length && !servicos.length) {
		const separar = aFaturar.verificaSeparacao && aFaturar.produtos.some((i) => i.saldo > 0 && !(i.maximo > 0));
		const prefixo = varios ? `Pedido ${num(p.CODIGO)}: ` : '';
		erros.push(separar
			? `${prefixo}Nada a faturar: a transação fatura só o que foi separado e os produtos do pedido ainda não foram separados.`
			: `${prefixo}Nada a faturar: todos os itens do pedido já foram faturados com esta transação${varios ? ' (desmarque-o ou informe a quantidade de algum item)' : ''}.`);
	}
	// Valor zero (Empresas > Parâmetros da empresa: "Faturar itens com valor zero")
	if (empresa && texto(empresa.FATURAR_ITENS_VALOR_ZERO).toUpperCase() === 'N') {
		for (const i of produtos) {
			const liq = i.quantidade * num(i.linha.UNITARIO) - (num(i.linha.QUANTIDADE) ? (num(i.linha.DESCONTO) / num(i.linha.QUANTIDADE)) * i.quantidade : 0);
			if (liq <= 0) erros.push(`${i.rotulo}: a empresa não fatura itens com valor zero.`);
		}
	}
	return { produtos, servicos, erros, avisos };
}

/**
 * Confere tudo o que o faturamento precisa (lança ErroFaturar 422 com a lista dos problemas), para um pedido (etapa 1) ou
 * vários pedidos do mesmo cliente numa nota (etapa 3). Pura sobre o que foi lido, menos a transação liberada ao usuário,
 * o plano, a forma de pagamento e o balanço (consultas).
 * @returns {{ tr, serie, pedidos: Array<{ d, produtos, servicos }>, setor, plano, geraFinanceiro, filial, vendedores, forma, tipoRecebimento }}
 */
async function conferirVarios(ds, corpo, { req, transaction, integracao = false, ganchos = {} }) {
	const varios = ds.length > 1;
	const base = ds[0];
	const p = base.pedido;
	const filial = num(p.FILIAL);
	const erros = [];
	const prefixo = (d) => (varios ? `Pedido ${num(d.pedido.CODIGO)}: ` : '');

	if (varios) {
		const clientes = await dados.nomesClientes(ds.map((d) => d.pedido.CLIENTE), transaction);
		erros.push(...regras.conferirJuncao(ds.map((d) => d.pedido), { clientes }));
	}
	for (const d of ds) erros.push(...conferirSituacao(d.pedido, prefixo(d), { integracao, aceitaContrato: !!ganchos.aceitaContrato, recebimento: !!ganchos.recebimento, situacoes: ganchos.situacoes }));

	const codTransacao = num(corpo.transacao) || num(p.TRANSACAO);
	const tr = codTransacao ? await dados.transacao(filial, codTransacao, transaction) : null;
	if (!codTransacao) erros.push('Escolha a transação do faturamento.');
	else if (!tr) erros.push(`A transação ${codTransacao} não existe na empresa ${filial}.`);
	else {
		// Venda (V) ou outras saídas (O: remessa, bonificação...), como o desktop (decisão 5 de 20/12/2026)
		if (texto(tr.ENT_SAI).toUpperCase() !== 'S' || !['V', 'O'].includes(texto(tr.TIPO).toUpperCase())) erros.push(`A transação ${codTransacao} - ${texto(tr.NOME)} não é de venda nem de outras saídas.`);
		if (texto(tr.ATIVA).toUpperCase() === 'N') erros.push(`A transação ${codTransacao} - ${texto(tr.NOME)} está inativa.`);
		// Integração: quem fatura é o sistema (transação do "Faturamento por canal"), não um vendedor
		erros.push(...await transacaoVenda.validar({ codigo: codTransacao, filial, req, conferirVendedor: !integracao, transaction }));
		// Tipo de pessoa aceito pela transação (transacoes.TIPO_PESSOA × cad_clie.FIS_JUR)
		const tipoPessoa = texto(tr.TIPO_PESSOA).toUpperCase();
		if (tipoPessoa === 'FISICA' || tipoPessoa === 'JURIDICA') {
			const cli = await dados.cliente(num(p.CLIENTE), transaction);
			const fisJur = texto(cli && cli.FIS_JUR).toUpperCase();
			if (fisJur && fisJur !== tipoPessoa[0]) {
				erros.push(`A transação ${codTransacao} - ${texto(tr.NOME)} é só para pessoa ${tipoPessoa === 'FISICA' ? 'física' : 'jurídica'} e o cliente é pessoa ${fisJur === 'F' ? 'física' : 'jurídica'}.`);
			}
		}
	}

	const s = num(corpo.serie) ? await dados.serie(num(corpo.serie), transaction) : null;
	if (!num(corpo.serie)) erros.push('Escolha a série da nota.');
	else if (!s) erros.push(`Série ${corpo.serie} não encontrada.`);
	else if (num(s.FILIAL) && num(s.FILIAL) !== filial) erros.push(`A série ${texto(s.NOME)} é de outra empresa.`);

	// Itens de cada pedido com o que falta faturar e a quantidade escolhida
	const pedidos = [];
	for (const d of ds) {
		const r = conferirItens(d, tr, corpo, { varios, empresa: base.empresa, recebimento: !!ganchos.recebimento });
		erros.push(...r.erros);
		pedidos.push({ d, produtos: r.produtos, servicos: r.servicos, avisos: r.avisos });
	}
	const todosProdutos = pedidos.flatMap((x) => x.produtos);
	erros.push(...dadosVeiculo.chassisRepetidos(todosProdutos));

	const setor = num(corpo.setor) || num(p.SETOR) || num(tr && tr.SETOR);
	if (todosProdutos.some((i) => i.movimenta) && !setor) erros.push('Informe o setor de estoque: a transação movimenta o estoque dos produtos.');
	// Balanço de inventário e corretor de estoque abertos (ou balanço encerrado depois de agora) no setor dos produtos
	// que movimentam estoque (decisão 7 da etapa 2: o faturar pedido passa a conferir, como a nota do desktop)
	if (setor) erros.push(...await balanco.conferirItens(todosProdutos.filter((i) => i.movimenta).map((i) => ({ produto: i.produto, setor, rotulo: i.rotulo })), { transaction }));

	const geraFinanceiro = sn(tr && tr.GERA_FINANCEIRO);
	const plano = num(corpo.plano) || num(tr && tr.CENTRO_CUSTO);
	if (geraFinanceiro && !plano) erros.push('Informe o plano financeiro dos títulos (a transação não tem um padrão).');
	if (geraFinanceiro && plano) {
		const [pl] = await b.consultar(`SELECT NOME, ATIVO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano }, transaction).catch(() => [null]);
		if (pl === undefined) erros.push(`O plano financeiro ${plano} não existe.`);
		else if (pl && texto(pl.ATIVO).toUpperCase() === 'N') erros.push(`O plano financeiro ${plano} - ${texto(pl.NOME)} está inativo.`);
	}

	// Parcelas: com um pedido, as dele (etapa 1); com vários, as dos pedidos juntadas quando a forma de pagamento é a
	// mesma, ou as da forma escolhida para a nota (obrigatória quando as formas são diferentes — decisão 4)
	let forma = null;
	let tipoRecebimento = 0;
	if (!varios) {
		if (geraFinanceiro && !base.parcelas.length) erros.push('O pedido não tem parcelas a faturar: inclua as parcelas no pedido antes de faturar.');
	} else if (geraFinanceiro) {
		const formas = [...new Set(ds.map((d) => num(d.pedido.FORMA_PAGAMENTO)))];
		const escolhida = num(corpo.forma_pagamento);
		if (formas.length > 1 && !escolhida) erros.push('Os pedidos têm formas de pagamento diferentes: escolha a forma de pagamento da nota (as parcelas são refeitas por ela).');
		if (escolhida) {
			forma = await dados.forma(escolhida, transaction);
			if (!forma) erros.push(`A forma de pagamento ${escolhida} não existe.`);
			else if (texto(forma.ATIVO).toUpperCase() === 'N') erros.push(`A forma de pagamento ${escolhida} - ${texto(forma.DESCRICAO)} está inativa.`);
			tipoRecebimento = num(corpo.tipo_recebimento) || regras.tipoRecebimentoComum(ds.map((d) => d.parcelas)) || await dados.tipoRecebimentoCliente(num(p.CLIENTE), transaction);
			if (forma && !tipoRecebimento) erros.push('Escolha o tipo de recebimento das parcelas da nota (os pedidos têm tipos diferentes e o cliente não tem um padrão).');
		} else {
			for (const d of ds) {
				if (!d.parcelas.length) erros.push(`Pedido ${num(d.pedido.CODIGO)}: não tem parcelas a faturar. Inclua as parcelas no pedido ou escolha uma forma de pagamento para a nota.`);
			}
		}
	}
	// Parcelas de produtos e serviços separadas no pedido × transação que fatura os dois juntos (decisão 11)
	if (geraFinanceiro && tr && texto(tr.TOTAL_NF).toUpperCase() === 'A') {
		for (const d of ds) {
			if (await dados.parcelasSeparadas(d.pedido, transaction)) {
				erros.push(`${prefixo(d) || 'O pedido: '}as parcelas de produtos e de serviços foram separadas no pedido e a transação ${num(tr.CODIGO)} - ${texto(tr.NOME)} fatura os dois juntos. Use uma transação só de produtos ou só de serviços.`);
			}
		}
	}

	// Vendedores: os de todos os pedidos; como o desktop, barra só quando passam o máximo da série (decisão 5;
	// PedidosCliFor.pas l. 745-757). Série sem máximo (0) não limita.
	const vendedores = varios ? regras.vendedoresDaNota(ds.map((d) => d.vendedores)) : base.vendedores;
	const maxVend = num(s && s.MAX_VEND);
	if (varios && maxVend > 0 && vendedores.length > maxVend) {
		erros.push(`Os pedidos têm ${vendedores.length} vendedores diferentes e a série ${texto(s.NOME)} aceita no máximo ${maxVend} por nota. Fature em notas separadas ou use outra série.`);
	}

	if (erros.length) throw new ErroFaturar(422, erros.join(' '), erros);
	return { tr, serie: s, pedidos, setor, plano, geraFinanceiro, filial, vendedores, forma, tipoRecebimento };
}

/** Conferência de um pedido só (etapa 1): a mesma de vários, com os itens do pedido no resultado. */
async function conferir(d, corpo, opcoes) {
	const c = await conferirVarios([d], corpo, opcoes);
	return { ...c, produtos: c.pedidos[0].produtos, servicos: c.pedidos[0].servicos };
}

/**
 * Bloqueio de venda do cliente (decisão 7 da etapa 1): 409 com os motivos; quem tem 017.21 (ou supervisor) pode liberar.
 * Com vários pedidos, conferido uma vez para o total da nota (decisão 7 da etapa 3), com os itens e os vendedores de todos.
 */
async function conferirCredito(ds, c, corpo, { req, transaction, permissao = PERMISSAO_LIBERAR_CREDITO }) {
	const p = ds[0].pedido;
	const todos = (campo) => ds.flatMap((d) => d[campo]);
	const prodCalc = c.pedidos.flatMap((x) => x.produtos);
	const servCalc = c.pedidos.flatMap((x) => x.servicos);
	const totalProd = prodCalc.reduce((s, i) => s + num(i.linha.UNITARIO) * num(i.linha.QUANTIDADE), 0);
	const descProd = prodCalc.reduce((s, i) => s + num(i.linha.DESCONTO), 0);
	const totalServ = servCalc.reduce((s, i) => s + num(i.linha.UNITARIO) * num(i.linha.QUANTIDADE), 0);
	const descServ = servCalc.reduce((s, i) => s + num(i.linha.DESCONTO), 0);
	const cli = await dados.cliente(num(p.CLIENTE), transaction);
	const entrada = {
		pedido: num(p.CODIGO), pedidos: ds.map((d) => num(d.pedido.CODIGO)), cliente: num(p.CLIENTE), redeGrupo: num(cli && cli.REDE_GRUPO), centroCusto: num(p.DEPART),
		empresa: c.filial, formaPagamento: num(c.forma && c.forma.CODIGO) || num(p.FORMA_PAGAMENTO), vendedores: c.vendedores,
		itens: todos('produtos').map((l) => ({ produto: num(l.PRODUTO), tabela: num(l.TABELA), permuta: texto(l.PERMUTA) })),
		total: arred(ds.reduce((s, d) => s + num(d.pedido.TOTAL_GERAL), 0)), descontoProdutosPct: totalProd ? arred((descProd * 100) / totalProd) : 0,
		descontoServicosPct: totalServ ? arred((descServ * 100) / totalServ) : 0,
		servicos: todos('servicos').filter((l) => regras.APROVADOS_SERVICO.includes(texto(l.APROVADO).toUpperCase())).map((l) => num(l.SERVICO)),
	};
	// Item em permuta (recusado) não tem liberação, nem pela 017.21 nem pelo supervisor (núcleo comum)
	try {
		return await nucleoSaida.conferirCredito({ entrada, req, transaction, permissao, liberar: !!corpo.liberar_credito });
	} catch (e) {
		if (e instanceof nucleoSaida.ErroCredito) throw new ErroFaturar(409, e.message, e.erros, e.extra);
		throw e;
	}
}

/**
 * Previsão de viagem dos pedidos (chamado 51693, etapa 2): viagens acima do previsto para o tipo do veículo da placa
 * (031.11 + confirmação; sem a permissão, 409), FOB com o frete zerado (confirmação) e o aviso do tipo Outro (CT-e).
 * As confirmações voltam no corpo em `confirmacoes` ('previsao_acima', 'fob_sem_frete').
 * @returns {{ historico: Map<number, string>, avisos: string[] }}
 */
async function conferirPrevisao(ds, corpo, { req, transaction }) {
	const confirmados = new Set((Array.isArray(corpo.confirmacoes) ? corpo.confirmacoes : []).map(String));
	const placa = texto(ds[0].pedido.PLACA_VEICULO);
	const perguntas = [];
	const bloqueios = [];
	const historico = new Map();
	const avisos = [];
	const situacoes = [];
	let podeAcima = null;
	for (const d of ds) {
		const pedido = num(d.pedido.CODIGO);
		const s = await previsaoFaturamento.situacao(pedido, placa, transaction);
		if (!s) continue;
		situacoes.push(s);
		if (s.acima) {
			const m = previsaoFaturamento.mensagens(s);
			if (podeAcima === null) podeAcima = await helper.verificarPermissao(previsaoFaturamento.PERMISSAO_ACIMA.codigo, req && req.userId);
			if (!podeAcima) bloqueios.push(m.bloqueio);
			else if (!confirmados.has('previsao_acima')) perguntas.push({ chave: 'previsao_acima', titulo: 'Acima das viagens previstas', mensagem: m.pergunta });
			else historico.set(pedido, m.historico);
		}
		if (s.modalidade === 'FOB' && !(num(d.pedido.VALOR_FRETE) > 0) && !confirmados.has('fob_sem_frete')) {
			perguntas.push({ chave: 'fob_sem_frete', titulo: 'Frete FOB sem valor', mensagem: previsaoFaturamento.PERGUNTA_FOB(pedido) });
		}
		if (s.modalidade === 'OUTRO') avisos.push(previsaoFaturamento.AVISO_OUTRO(pedido));
	}
	if (bloqueios.length) {
		throw new ErroFaturar(409, bloqueios.join(' '), bloqueios, { codigo: 'previsao_viagem', permissao: previsaoFaturamento.PERMISSAO_ACIMA });
	}
	if (perguntas.length) {
		throw new ErroFaturar(409, perguntas.map((x) => x.mensagem).join(' '), perguntas.map((x) => x.mensagem), { codigo: 'confirmar', confirmacoes: perguntas });
	}
	return { historico, avisos, situacoes };
}

/**
 * Conta a pagar do frete (chamado 51693, etapa 3): proposta pela previsão e o que o usuário mudou na janela
 * (corpo.frete_pagar, só com a 1054.01). Devolve { proposta, titulo, aviso, alterado }; 403/422 viram ErroFaturar.
 */
async function conferirFretePagar(ds, c, previsao, corpo, { req, transaction, hoje }) {
	const p = ds[0].pedido;
	const proposta = await fretePagar.proposta({
		situacoes: previsao.situacoes, filial: c.filial, centro: num(p.DEPART) || num(c.tr.DEPART),
		transportadoraPedido: num(p.TRANSPORTADORA), emissao: hoje.data, transaction,
	});
	if (!proposta) return { proposta: null, titulo: null, aviso: '', alterado: false };
	const podeAlterar = corpo.frete_pagar ? await helper.verificarPermissao(fretePagar.PERMISSAO_ALTERAR.codigo, req && req.userId) : false;
	try {
		const r = await fretePagar.decidir(proposta, corpo.frete_pagar, { podeAlterar, filial: c.filial, req, transaction });
		return { proposta, ...r };
	} catch (e) {
		if (e instanceof fretePagar.ErroFretePagar) throw new ErroFaturar(e.status, e.message, e.erros, e.extra);
		throw e;
	}
}

const inserir = nucleoSaida.colunas.inserir;

/** Dias que os vencimentos do pedido são empurrados (RECALC_VENCTO da empresa + ATUALIZAR_VENCIMENTO_PARCELAS da transação). */
function deslocamento(p, c, emp, hoje) {
	// Contrato: o vencimento vem do mês da ordem (o desktop empurrava pelos dias desde o cadastro do contrato)
	if (ehContrato(p)) return 0;
	return sn(emp.RECALC_VENCTO) && sn(c.tr.ATUALIZAR_VENCIMENTO_PARCELAS)
		? Math.max(0, regras.diasEntre(String(p.DATA_CADASTRO instanceof Date ? p.DATA_CADASTRO.toISOString() : p.DATA_CADASTRO).slice(0, 10), hoje.data)) : 0;
}

async function gravarTitulos(t, { ds, c, nf, numero, total, extras, hoje }) {
	const p = ds[0].pedido;
	const emp = ds[0].empresa || {};
	let r;
	if (c.forma) {
		// Formas diferentes (ou escolhida na janela): parcelas refeitas pela forma da nota a partir de hoje (decisão 4)
		r = {
			regerada: true,
			parcelas: notaSaidaRegras.parcelasDaForma({ total, forma: c.forma, base: hoje.data, cobrancaFrete: emp.COBRANCA_FRETE, extras, tipo: c.tipoRecebimento })
				.map((x) => ({ origem: 0, parcela: x.parcela, valor: x.valor, vencimento: x.vencimento, tipo_recebimento: x.tipo, acrescimo: 0, desconto: 0 })),
		};
	} else if (ds.length > 1) {
		const juntas = regras.juntarParcelas(ds.map((d) => ({ parcelas: d.parcelas, deslocarDias: deslocamento(d.pedido, c, emp, hoje) })));
		r = regras.parcelasDaNota(juntas, { totalNota: total, cobrancaFrete: emp.COBRANCA_FRETE, extras });
		r.parcelas = r.parcelas.map((x) => ({ ...x, origem: 0 }));
	} else {
		r = regras.parcelasDaNota(ds[0].parcelas, { totalNota: total, cobrancaFrete: emp.COBRANCA_FRETE, extras, deslocarDias: deslocamento(p, c, emp, hoje) });
	}
	// O vencimento vem do pedido, que pode ter sido gravado no desktop: título novo só com o ano certo (chamado 52527)
	const invalidos = r.parcelas.map((x) => [x.parcela, vencimentos.erro(x.vencimento)]).filter(([, e]) => e).map(([n, e]) => `Parcela ${n}: ${e}`);
	if (invalidos.length) throw new ErroFaturar(422, `${invalidos.join(' ')} Corrija o vencimento no pedido para faturar.`, invalidos);
	const gravados = await nucleoSaida.gravarTitulosReceber(t, {
		filial: c.filial, cliente: num(p.CLIENTE), responsavel: num(p.CLIENTE_FINANC), nota: nf, numero, serie: c.serie, plano: c.plano,
		depart: num(p.DEPART) || num(c.tr.DEPART), vendedor: num(p.VENDEDOR), historico: `(Contr./Ped.: ${ds.map((d) => num(d.pedido.CODIGO)).join(', ')})`,
		projeto: num(p.ID_PROJETO), atividade: num(p.ID_ATIVIDADE), moeda: num(p.ID_MOEDA), indiceMoeda: num(p.indice_moeda ?? p.INDICE_MOEDA), empresa: emp, hoje, parcelas: r.parcelas,
	});
	return { titulos: gravados, regerada: r.regerada, refeitaPelaForma: !!c.forma };
}

/** Atualiza os itens do pedido e grava os vínculos dele com a nota (um registro de pedidos_nf por pedido — decisão 6). */
async function vincularPedido(t, { d, x, nf, lotesUsados, recebimento = false }) {
	const pedido = num(d.pedido.CODIGO);
	if (recebimento) {
		// Ordem de recebimentos: só o vínculo (a nota é do título recebido e não consome a quantidade do pedido)
		await b.executar(`INSERT IGNORE INTO ${b.PRI()}.pedidos_nf (NF, PEDIDO, COMP_VEND) VALUES (:nf, :pedido, 'V')`, { nf, pedido }, t);
		for (const [tipo, lista] of [['P', x.produtos], ['S', x.servicos]]) {
			for (const i of lista) {
				await b.executar(`INSERT INTO ${b.PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
					VALUES (:pedido, 'V', :nf, :seq, :tipo, 0, 0)`, { pedido, nf, seq: i.sequencia, tipo }, t);
			}
		}
		return;
	}
	// Contrato: os serviços somam só o faturado; QTDE_MOV fica, para a parcela do mês seguinte (FuncoesVendas.pas l. 9307-9310)
	const contrato = contratoMensal(d);
	await b.executar(`INSERT IGNORE INTO ${b.PRI()}.pedidos_nf (NF, PEDIDO, COMP_VEND) VALUES (:nf, :pedido, 'V')`, { nf, pedido }, t);
	for (const i of x.produtos) {
		await b.executar(`INSERT INTO ${b.PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
			VALUES (:pedido, 'V', :nf, :seq, 'P', :q, :q)`, { pedido, nf, seq: i.sequencia, q: i.quantidade }, t);
		await b.executar(`UPDATE ${b.PRI()}.pro_orca SET QTDE_MOV = QTDE_MOV + :q, QTDE_FATURADA = QTDE_FATURADA + :q,
			QTDE_SEPARADA = GREATEST(0, QTDE_SEPARADA - :q) WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq`, { pedido, seq: i.sequencia, q: i.quantidade }, t);
		await lotesEstoque.faturarLotesPedido({ pedido, nota: nf, sequencia: i.sequencia, lotes: lotesUsados.get(`${pedido}:${i.sequencia}`) || [], transaction: t });
	}
	for (const i of x.servicos) {
		await b.executar(`INSERT INTO ${b.PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
			VALUES (:pedido, 'V', :nf, :seq, 'S', :mov, :q)`, { pedido, nf, seq: i.sequencia, q: i.quantidade, mov: contrato ? 0 : i.quantidade }, t);
		await b.executar(`UPDATE ${b.PRI()}.ser_orca SET ${contrato ? '' : 'QTDE_MOV = QTDE_MOV + :q, '}QTDE_FATURADA = QTDE_FATURADA + :q
			WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq`, { pedido, seq: i.sequencia, q: i.quantidade }, t);
	}
}

async function atualizarSituacao(t, { d, c, corpo, hoje, recebimento = false }) {
	const pedido = num(d.pedido.CODIGO);
	if (recebimento) return { pedido, situacao: texto(d.pedido.SITUACAO), sitSepar: texto(d.pedido.SIT_SEPAR), atualizada: false };
	const prods = await b.consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, QTDE_SEPARADA FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :pedido`, { pedido }, t);
	const servs = await b.consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA FROM ${b.PRI()}.ser_orca WHERE ORCAMENTO = :pedido`, { pedido }, t);
	const situacao = regras.situacaoDepois(prods, servs);
	const sitSepar = regras.situacaoSeparacao(prods);
	const atualizar = regras.atualizarSituacao(c.tr, corpo.atualizar_situacao);
	const status = num(d.empresa && d.empresa.STATUS_PEDIDO_SEPAR_FINALIZADA);
	const tudoFaturado = prods.every((l) => num(l.QTDE_FATURADA) >= num(l.QUANTIDADE) - 1e-7);
	// Contrato: a situação não muda e só a parcela do mês é marcada (pelo gancho da ordem), como o desktop (l. 9487-9497)
	const contrato = contratoMensal(d);
	await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ${atualizar && !contrato ? 'SITUACAO = :situacao, ' : ''}SIT_SEPAR = :sitSepar, DATA_BAIXA = :data, HORA_BAIXA = :hora
		${status && tudoFaturado ? ', STATUS = :status' : ''} WHERE CODIGO = :pedido`, { situacao, sitSepar, data: hoje.data, hora: hoje.hora, status, pedido }, t);
	// Parcelas do pedido: faturadas quando o pedido termina; faturado em parte, continuam para o próximo faturamento (que
	// reparte o total dele nelas), como o desktop (FuncoesVendas.pas l. 9580-9610)
	if (situacao === 'FI' && c.geraFinanceiro && !contrato) {
		await b.executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'S' WHERE ORCAMENTO = :pedido`, { pedido }, t);
	}
	return { pedido, situacao: atualizar && !contrato ? situacao : texto(d.pedido.SITUACAO), sitSepar, atualizada: atualizar && !contrato };
}

/** Lista de pedidos do corpo/da rota: inteiros positivos, sem repetir, até o limite (422 acima — decisão 9). */
function listaDePedidos(codigos) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map((v) => num(v)).filter((v) => v > 0))];
	if (!lista.length) throw new ErroFaturar(422, 'Escolha o pedido a faturar.', ['Escolha o pedido a faturar.']);
	if (lista.length > regras.LIMITE_PEDIDOS) {
		const msg = `Escolha até ${regras.LIMITE_PEDIDOS} pedidos por nota (foram ${lista.length}).`;
		throw new ErroFaturar(422, msg, [msg]);
	}
	return lista;
}

/**
 * Fatura um pedido (etapa 1) ou vários pedidos do mesmo cliente numa nota (etapa 3), numa transação só.
 * corpo: { transacao, serie, numero_nf?, plano?, setor?, itens?: [{ pedido?, tipo, sequencia, quantidade }],
 * atualizar_situacao?, liberar_credito?, observacoes?, forma_pagamento? e tipo_recebimento? (vários pedidos), confirmacoes? }.
 * opcoes.integracao (só pelo código, nunca pela rota): faturamento automático do Xkey Marketplace (etapa 5, 19/12/2026,
 * docs/xkey_marketplace/README.md) — aceita o pedido fulfillment, não confere o bloqueio de venda do cliente nem as
 * transações liberadas ao vendedor (quem fatura é o sistema, como o desktop) e, com corpo.numero_nf_externo (a nota que o
 * marketplace emitiu), a nota leva esse número em qualquer série, sem mexer no último número dela.
 * Devolve { nota, numero, serie, total, titulos, situacao, pedidos: [{ pedido, situacao, situacao_separacao }], avisos }.
 * `ganchos` (modo ordem e contrato da Editora): { aceitaContrato, situacoes, recebimento, permissaoCredito, aoCarregar(t, ds), titulos(t, contexto), aposGravar(t, contexto) }.
 */
async function faturar(codigos, corpo = {}, { req, integracao = false, ganchos = {} } = {}) {
	const usuarioId = num(req && req.userId);
	const lista = listaDePedidos(codigos);
	const varios = lista.length > 1;
	const previos = [];
	for (const codigo of lista) {
		const p = await dados.pedido(codigo);
		if (!p) throw new ErroFaturar(404, varios ? `Pedido ${codigo} não encontrado.` : 'Pedido não encontrado.');
		previos.push(p);
	}
	const executar = () => db_principal.transaction(async (t) => {
		// Pedidos travados sempre na mesma ordem (do menor código), para dois faturamentos não se travarem um ao outro
		const ds = [];
		for (const codigo of [...lista].sort((a, z) => a - z)) ds.push(await dados.carregar(codigo, { transaction: t, travar: true }));
		if (ganchos.aoCarregar) await ganchos.aoCarregar(t, ds);
		const c = await conferirVarios(ds, corpo, { req, transaction: t, integracao, ganchos });
		const credito = integracao ? null : await conferirCredito(ds, c, corpo, { req, transaction: t, permissao: ganchos.permissaoCredito || PERMISSAO_LIBERAR_CREDITO });
		const hoje = nucleo.hojeLocal();
		const p = ds[0].pedido;
		const emp = ds[0].empresa || {};

		let numeracao;
		try {
			// Número igual ao do pedido (NUM_AUTO = 1) só com um pedido; com vários, o próximo da série (FuncoesVendas.pas l. 6335)
			// Integração com a nota já emitida pelo marketplace (numero_nf_externo): o número dela, qualquer que seja a série
			const externo = integracao && num(corpo.numero_nf_externo) > 0;
			numeracao = await nucleo.numeroDaSerie({
				serie: num(c.serie.CODIGO), pedido: varios ? 0 : num(p.CODIGO), informado: externo ? corpo.numero_nf_externo : corpo.numero_nf, forcarInformado: externo,
			}, { transaction: t });
		} catch (e) {
			if (e instanceof nucleo.ErroNumeracao) throw new ErroFaturar(e.status, e.message, [e.message]);
			throw e;
		}

		// Frete e seguro de cada pedido proporcionais ao valor dos produtos faturados dele (o desktop levava o frete
		// inteiro a cada faturamento parcial — decisão 18 da etapa 1)
		let frete = 0;
		let seguro = 0;
		for (const x of c.pedidos) {
			const valorPedido = x.d.produtos.filter((l) => regras.APROVADOS_PRODUTO.includes(texto(l.APROVADO).toUpperCase()))
				.reduce((s, l) => s + num(l.QUANTIDADE) * num(l.UNITARIO), 0);
			const valorNota = x.produtos.reduce((s, i) => s + i.quantidade * num(i.linha.UNITARIO), 0);
			const fracao = valorPedido > 0 ? Math.min(1, valorNota / valorPedido) : 1;
			frete += arred(num(x.d.pedido.VALOR_FRETE) * fracao);
			seguro += arred(num(x.d.pedido.VALOR_SEGURO) * fracao);
		}

		const previsao = await conferirPrevisao(ds, corpo, { req, transaction: t });
		const fretePg = await conferirFretePagar(ds, c, previsao, corpo, { req, transaction: t, hoje });

		const observacoesPedidos = [...new Set(ds.map((d) => texto(d.pedido.OBSERVACOES)).filter(Boolean))].join(' | ');
		const cabecalho = {
			filial: c.filial, serie: num(c.serie.CODIGO), transacao: num(c.tr.CODIGO), cli_for: 'C', codigo_cli_for: num(p.CLIENTE),
			numero_nf: numeracao.numero, data_cadastro: hoje.data, data_emissao: hoje.data, dt_saida_entrada: hoje.data, hora_saida_entrada: hoje.hora,
			situacao_nfe: 'N', depart: num(p.DEPART) || num(c.tr.DEPART), centro_custo: c.plano, vendedor_id: num(p.VENDEDOR) || usuarioId,
			// Com mais de um pedido, cad_nf.PEDIDO = 0 e os pedidos ficam em pedidos_nf (NF.pas l. 29501-29507, decisão 6)
			usuario_faturamento_id: usuarioId || null, pedido: varios ? 0 : num(p.CODIGO), observacoes: texto(corpo.observacoes) || observacoesPedidos,
			endereco_cli_for: texto(p.ENDERECO_CLI), numero_cli_for: texto(p.NUMERO_CLI), complemento_cli_for: texto(p.COMPLEMENTO_CLI),
			bairro_cli_for: texto(p.BAIRRO_CLI), cidade_cli_for: texto(p.CIDADE_CLI), estado_cli_for: texto(p.ESTADO_CLI), cep_cli_for: texto(p.CEP_CLI) || '00000-000',
			base_icms: 0, valor_icms: 0, total_nf: 0, val_prod_manip: 0,
		};
		const nf = await Faturamento.create(cabecalho, { transaction: t });
		const chave = num(nf.codigo);

		// Demais colunas do (primeiro) pedido que a nota também tem, ERRO_GRAV 'N' (nota gravada inteira) e o frete proporcional
		const colNf = await dados.colunas(b.PRI, 'cad_nf', t);
		const extra = {};
		for (const col of COPIAR_DO_PEDIDO) if (colNf.has(col) && p[col] !== undefined && p[col] !== null) extra[col] = p[col];
		Object.assign(extra, { VALOR_FRETE: arred(frete), VALOR_SEGURO: arred(seguro), ERRO_GRAV: 'N', CODIGO_IBGE_CLI_FOR: p.CODIGO_IBGE_CLI });
		if (c.forma) extra.FORMA_PAGAMENTO = num(c.forma.CODIGO);
		const sets = Object.keys(extra).filter((k) => colNf.has(k) && extra[k] !== undefined);
		if (sets.length) {
			await b.executar(`UPDATE ${b.PRI()}.cad_nf SET ${sets.map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :chave`,
				{ ...Object.fromEntries(sets.map((k) => [k, extra[k]])), chave }, t);
		}

		await nucleoSaida.gravarVendedores(t, chave, c.vendedores);

		// Produtos pela rotina única de estoque, com os lotes separados em cada pedido; itens numerados na ordem dos pedidos
		let transacaoModel = await Transacoes.findOne({ where: { codigo: num(c.tr.CODIGO), filial: c.filial }, transaction: t });
		// Ordem de recebimentos: os produtos entram na nota sem movimentar o estoque nem o saldo do cliente
		if (ganchos.recebimento && transacaoModel) {
			const base = typeof transacaoModel.get === 'function' ? transacaoModel.get({ plain: true }) : { ...transacaoModel };
			transacaoModel = { ...base, mov_estoque: 'N'.repeat(Math.max(20, String(base.mov_estoque || '').length)), mov_saldo: 'N' };
		}
		const todosProdutos = c.pedidos.flatMap((x) => x.produtos.map((i) => ({ ...i, d: x.d })));
		const todosServicos = c.pedidos.flatMap((x) => x.servicos);
		const modelos = new Map((await Produto.findAll({ where: { codigo: [...new Set(todosProdutos.map((i) => i.produto))] } })).map((x) => [num(x.codigo), x]));
		const recalcula = texto(emp.RECALC_TRIBUTOS).toUpperCase() !== 'N';
		const lotesUsados = new Map();
		const avisos = [];
		avisos.push(...nucleoSaida.avisosCredito(credito));
		avisos.push(...c.pedidos.flatMap((x) => x.avisos || []));
		avisos.push(...previsao.avisos);
		if (fretePg.aviso) avisos.push(fretePg.aviso);
		if (ganchos.recebimento && todosProdutos.length) avisos.push('Os produtos entraram na nota sem movimentar o estoque: a nota do recebimento não consome o pedido.');
		const [par] = await b.consultar(`SELECT INDICE FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
		const casasQtde = 7;
		for (const [indice, i] of todosProdutos.entries()) {
			const l = i.linha;
			const desconto = num(l.QUANTIDADE) ? arred((num(l.DESCONTO) / num(l.QUANTIDADE)) * i.quantidade) : 0;
			const produto = modelos.get(i.produto);
			const controla = produto && sn(produto.contr_lote_serie) && i.movimenta;
			let lotes;
			if (controla) {
				let falta = i.quantidade;
				lotes = [];
				for (const lt of i.d.lotes.filter((x) => num(x.SEQUENCIA) === i.sequencia)) {
					const q = Math.min(falta, num(lt.QTDE_SEPARADA));
					if (q > 0) { lotes.push({ lote_serie_id: num(lt.LOTE_SERIE), quantidade: q }); falta = arred(falta - q, 7); }
				}
				if (falta > 1e-7) throw new ErroFaturar(422, `${i.rotulo}: separe os lotes/séries do produto antes de faturar (faltam ${falta}).`, [`${i.rotulo}: separe os lotes/séries do produto antes de faturar.`]);
				lotesUsados.set(`${i.pedido}:${i.sequencia}`, lotes.map((x) => ({ lote: x.lote_serie_id, quantidade: x.quantidade })));
			}
			const item = {
				produto, produtoId: i.produto, quantidade: i.quantidade, unitario: num(l.UNITARIO), desconto,
				total: arred(i.quantidade * num(l.UNITARIO)), cfop: '', numero: indice + 1, lotes,
				unid: { item: num(l.ITEM_UNID), fatorQtde: num(l.FATOR_QTDE) || 1, fatorVal: num(l.FATOR_VAL) || 1, sigla: texto(l.UNIDADE) || 'UN' },
				tributosDigitados: recalcula ? null : digitadosDoPedido(l, i.rotulo), rastro: i.rastro || null, veiculo: i.veiculo || null,
				// Dados do item do pedido, gravados pela rotina única no INSERT do movimento
				colunasSeExistirem: {
					VEIO_PED: 'S', COMPLEMENTO: texto(l.COMPLEMENTO), PRECO_TABELA: num(l.PRECO_TABELA), COD_TABELA: num(l.TABELA) || undefined, GRADE: num(l.GRADE), PADRONIZADO: num(l.PADRONIZADO),
				},
			};
			const g = await nucleo.gravarItem({
				nf, item, indice, transacao: transacaoModel, setor: c.setor, hoje, transaction: t, req, filial: c.filial,
				casasQtde, indiceCusto: num(par && par.INDICE) || 1, fornecedor: 0,
			});
			avisos.push(...g.avisos);
		}

		// Serviços (o ISS e as retenções são calculados e gravados pelo serviço de tributação)
		for (const [indice, i] of todosServicos.entries()) {
			const l = i.linha;
			const desconto = num(l.QUANTIDADE) ? arred((num(l.DESCONTO) / num(l.QUANTIDADE)) * i.quantidade) : 0;
			await inserir(t, b.PRI, 'mvto_servicos', {
				CHAVE_MVTO: chave, ITEM: indice + 1, SERVICO: i.servico, COMPLEMENTO: texto(l.COMPLEMENTO), QUANTIDADE: i.quantidade,
				VALOR_UNITARIO: num(l.UNITARIO), VALOR_DESCONTO: desconto, TOTAL: arred(i.quantidade * num(l.UNITARIO) - desconto),
				DATA_MVTO: hoje.data, PRECO_TABELA: num(l.PRECO_TABELA), CUSTO_MEDIO: num(l.CUSTO_MEDIO), ULT_CUSTO: num(l.ULT_CUSTO),
				CANCELADA: 'N', VEIO_PED: 'S', STATUS: 'A', PADRONIZADO: num(l.PADRONIZADO) || undefined,
			});
		}

		let tributos;
		try {
			tributos = await tributacaoNota.gravarTributos(chave, { transaction: t });
		} catch (e) {
			if (!(e instanceof ErroCalculo)) throw e;
			const listaErros = (e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((x) => `Impostos: ${x}`);
			throw new ErroFaturar(422, listaErros.join(' '), listaErros);
		}
		avisos.push(...(tributos.avisos || []));
		const total = arred(tributos.total);

		let titulos = { titulos: [], regerada: false };
		// Modo ordem: o título que a parcela do contrato já tem é ligado à nota em vez de gerar outro (decisão 7)
		const ligados = c.geraFinanceiro && ganchos.titulos ? await ganchos.titulos(t, { ds, c, nota: chave, numero: numeracao.numero, total }) : null;
		if (ligados) {
			titulos = ligados;
			avisos.push(...(ligados.avisos || []));
		} else if (c.geraFinanceiro) {
			const [cab] = await b.consultar(`SELECT * FROM ${b.PRI()}.cad_nf WHERE CODIGO = :chave`, { chave }, t);
			titulos = await gravarTitulos(t, {
				ds, c, nf: chave, numero: numeracao.numero, total, hoje,
				extras: { frete: num(cab.VALOR_FRETE), seguro: num(cab.VALOR_SEGURO), outras: num(cab.VALOR_OUTRAS_DESPESAS), st: num(cab.VALOR_ICMS_SUB), ipi: num(cab.TOTAL_IPI), icmsRecolhido: num(cab.VALOR_ICMS_REC) },
			});
			if (titulos.refeitaPelaForma) avisos.push(`As parcelas foram refeitas pela forma de pagamento ${texto(c.forma.DESCRICAO) || num(c.forma.CODIGO)}, a partir de hoje.`);
			else if (titulos.regerada) {
				avisos.push(varios
					? 'O total da nota é diferente da soma das parcelas dos pedidos: os valores foram recalculados com os mesmos vencimentos.'
					: 'O total da nota é diferente do total das parcelas do pedido: os valores das parcelas foram recalculados com os mesmos vencimentos.');
			}
		}

		// Conta a pagar do frete na mesma transação da nota (ligada pela CHAVE_MVTO: a exclusão da nota apaga o título)
		let freteTitulo = null;
		if (fretePg.titulo) {
			const g = await fretePagar.gravar(t, { titulo: fretePg.titulo, proposta: fretePg.proposta, nf: chave, numero: numeracao.numero, serie: num(c.serie.CODIGO), hoje });
			freteTitulo = { titulo: g.codigo, fornecedor: fretePg.titulo.fornecedor, valor: fretePg.titulo.valor, vencimento: fretePg.titulo.vencimento, historico: g.historico, alterado: fretePg.alterado };
			const cadastroPagar = require('../../../controllers/financeiro/contas_pagar')._cadastro;
			await auditoria.registrar(req, {
				...cadastroPagar.LOG, registroId: g.codigo, acao: 'I',
				depois: { filial: c.filial, documento: String(numeracao.numero), chave_mvto: chave, fornecedor: fretePg.titulo.fornecedor, valor: fretePg.titulo.valor, vencimento: fretePg.titulo.vencimento, historico: g.historico, centro_custo: fretePg.titulo.centro_custo, depart: fretePg.titulo.depart },
				descricao: `conta a pagar do frete gerada no faturamento da nota ${texto(c.serie.NOME)}-${numeracao.numero}${fretePg.alterado ? ' (alterada no faturamento)' : ''}`,
			});
		}

		const situacoes = [];
		for (const x of c.pedidos) {
			await vincularPedido(t, { d: x.d, x, nf: chave, lotesUsados, recebimento: !!ganchos.recebimento });
			situacoes.push(await atualizarSituacao(t, { d: x.d, c, corpo, hoje, recebimento: !!ganchos.recebimento }));
		}
		await nucleoSaida.datasDeCompra(t, { cliente: num(p.CLIENTE), total, hoje, atualizaRede: sn(ds[0].parametros.ATUALIZA_DATA_COMPRA_REDE_GRUPO) });
		// Conta corrente do vendedor, na transação da nota e depois dos vínculos com o pedido (o crédito aprovado usa o faturado)
		const contaCorrente = await contaCorrenteVendedor.lancar(t, { nota: chave });
		avisos.push(...contaCorrente.avisos);
		if (ganchos.aposGravar) await ganchos.aposGravar(t, { ds, c, nota: chave, numero: numeracao.numero, total });

		const codigosPedidos = ds.map((d) => num(d.pedido.CODIGO));
		// Antecipações dos pedidos (nota de débito, chamado 52508): referencia a nota de débito emitida ou dispensa a pendente
		const notaDebito = await require('../nota_debito_antecipacao/faturamento').aoFaturar(t, { pedidos: codigosPedidos, nota: chave, dataEmissao: hoje.data, req });
		avisos.push(...notaDebito.avisos);
		for (const [i, d] of ds.entries()) {
			const outros = codigosPedidos.filter((x) => x !== num(d.pedido.CODIGO));
			const rastros = rastreabilidade.descrever(c.pedidos[i].produtos.map((x) => ({ numero: x.sequencia, rastro: x.rastro })));
			const veiculos = dadosVeiculo.descrever(c.pedidos[i].produtos.map((x) => ({ numero: x.sequencia, veiculo: x.veiculo })));
			await auditoria.registrar(req, {
				tabela: 'cad_orca', entidade: 'Pedido de venda', registroId: num(d.pedido.CODIGO), acao: 'A',
				antes: { situacao: texto(d.pedido.SITUACAO) }, depois: { situacao: situacoes[i].situacao, ...(rastros ? { rastreabilidade: rastros } : {}), ...(veiculos ? { veiculos } : {}) },
				rotulos: { situacao: 'Situação', rastreabilidade: 'Rastreabilidade digitada na nota', veiculos: 'Dados dos veículos na nota' },
				descricao: `faturado na nota ${texto(c.serie.NOME)}-${numeracao.numero}${outros.length ? ` junto com o(s) pedido(s) ${outros.join(', ')}` : ''}${credito && credito.liberado ? ' com o bloqueio de venda liberado' : ''}${previsao.historico.has(num(d.pedido.CODIGO)) ? `, ${previsao.historico.get(num(d.pedido.CODIGO))}` : ''}${freteTitulo && i === 0 ? `, conta a pagar do frete ${freteTitulo.titulo} gerada` : ''}${fretePg.proposta && !freteTitulo && fretePg.alterado && i === 0 ? ', conta a pagar do frete não gerada (escolhido no faturamento)' : ''}`,
			});
		}
		const sitBase = situacoes.find((x) => x.pedido === lista[0]) || situacoes[0];
		return {
			nota: chave, numero: numeracao.numero, serie: { codigo: num(c.serie.CODIGO), nome: texto(c.serie.NOME), modelo: texto(c.serie.MODELO) },
			total, titulos: titulos.titulos, situacao: sitBase.situacao, situacao_separacao: sitBase.sitSepar,
			pedidos: situacoes.map((x) => ({ pedido: x.pedido, situacao: x.situacao, situacao_separacao: x.sitSepar })),
			transmitir_automatico: sn(c.tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE), credito_liberado: !!(credito && credito.liberado),
			frete_pagar: freteTitulo, avisos, comissaoDoPedido: sn(ds[0].parametros.COMIS_ORC), codigosPedidos, contaCorrente,
		};
	});
	// Com responsável financeiro, o número do grupo dos títulos é reservado (trava nomeada, como o agrupamento)
	const r = num(previos[0].CLIENTE_FINANC) ? await agrupamento.comTrava('R', executar) : await executar();

	// Depois da nota gravada: comissões (falha não desfaz a nota; vira aviso), pelo núcleo comum
	const comissoes = await nucleoSaida.gerarComissoes({ notas: [r.nota], req, pedidos: r.comissaoDoPedido ? r.codigosPedidos : [] });
	r.avisos.push(...comissoes.avisos);
	await contaCorrenteVendedor.registrarLogs(req, r.contaCorrente);
	delete r.contaCorrente;
	delete r.comissaoDoPedido;
	delete r.codigosPedidos;
	return r;
}

module.exports = { faturar, conferir, gravarTitulos, conferirVarios, conferirCredito, conferirPrevisao, conferirFretePagar, conferirSituacao, listaDePedidos, ErroFaturar, PERMISSAO_LIBERAR_CREDITO, digitadosDoPedido, escolhas, rastrosDigitados };
