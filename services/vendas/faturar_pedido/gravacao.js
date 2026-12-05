const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const Faturamento = require('../../../models/financeiro/faturamentos');
const Produto = require('../../../models/compra/produto');
const Transacoes = require('../../../models/geral/transacoes');
const VendNf = require('../../../models/financeiro/vend_nf');
const nucleo = require('../../financeiro/nota_nucleo');
const lotesEstoque = require('../../estoque/lotes');
const tributacaoNota = require('../../fiscal/tributacao/nota');
const { ErroCalculo } = require('../../fiscal/tributacao/contexto');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const agrupamento = require('../../financeiro/agrupamento');
const helper = require('../../../utils/helper.util');
const auditoria = require('../../../utils/auditoria');
const dados = require('./dados');
const regras = require('./regras');

/*
 * Faturar o pedido de venda (POST /pedidos_venda/:id/faturar), etapa 1 do faturamento de saída (decisões aprovadas em
 * 05/12/2026, docs/faturamento_saida/01_faturar_pedido.md). Como o `Faturar` do desktop (VENDAS/FuncoesVendas.pas),
 * mas numa transação única (o desktop grava sem transação): pedido travado, número pela série, cad_nf, vendedores,
 * produtos pela rotina única de estoque (nota_nucleo.gravarItem), serviços, tributos pelo serviço único
 * (tributacao/nota.gravarTributos; com a empresa sem recalcular, os do pedido como digitados), títulos a receber das
 * parcelas do pedido (com o responsável financeiro, como o agrupamento), vínculos com o pedido (pedidos_nf,
 * itens_ped_fatur, lotes_series_ped_fatur), quantidades e situação do pedido, datas de compra do cliente e auditoria.
 * Depois da transação (não desfazem a nota): comissões pelo motor e, com COMIS_ORC, as do pedido.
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

/** Quantidades escolhidas na tela: [{ tipo: 'P'|'S', sequencia, quantidade }] → Map 'P:3' → quantidade. */
function escolhas(corpo) {
	const m = new Map();
	for (const i of Array.isArray(corpo.itens) ? corpo.itens : []) {
		m.set(`${String(i.tipo || 'P').toUpperCase() === 'S' ? 'S' : 'P'}:${num(i.sequencia)}`, i.quantidade);
	}
	return m;
}

/**
 * Confere tudo o que o faturamento precisa (lança ErroFaturar 422 com a lista dos problemas). Pura sobre o que foi lido,
 * menos a transação liberada ao usuário (consulta).
 */
async function conferir(d, corpo, { req, transaction }) {
	const p = d.pedido;
	const filial = num(p.FILIAL);
	const erros = [];
	if (!regras.TIPOS_FATURAVEIS.includes(String(p.TIPO))) erros.push('Só pedidos de venda e ordens de serviço podem ser faturados aqui (contratos e devoluções têm rotina própria).');
	if (!regras.SITUACOES_FATURAVEIS.includes(texto(p.SITUACAO).toUpperCase())) {
		erros.push(`O pedido está na situação ${texto(p.SITUACAO) || 'em aberto'}: só pedidos aprovados (integral ou parcial) ou faturados em parte podem ser faturados.`);
	}

	if (['MERCADOLIVRE_FULFILLMENT', 'B2W_FULFILLMENT', 'MAGALU_FULFILLMENT'].some((col) => sn(p[col]))) {
		erros.push('O pedido foi gerado como fulfillment (o marketplace emite a nota): não é faturado aqui.');
	}

	const codTransacao = num(corpo.transacao) || num(p.TRANSACAO);
	const tr = codTransacao ? await dados.transacao(filial, codTransacao, transaction) : null;
	if (!codTransacao) erros.push('Escolha a transação do faturamento.');
	else if (!tr) erros.push(`A transação ${codTransacao} não existe na empresa ${filial}.`);
	else {
		if (texto(tr.ENT_SAI).toUpperCase() !== 'S' || texto(tr.TIPO).toUpperCase() !== 'V') erros.push(`A transação ${codTransacao} - ${texto(tr.NOME)} não é de venda (saída).`);
		if (texto(tr.ATIVA).toUpperCase() === 'N') erros.push(`A transação ${codTransacao} - ${texto(tr.NOME)} está inativa.`);
		erros.push(...await transacaoVenda.validar({ codigo: codTransacao, filial, req, conferirVendedor: true, transaction }));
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

	// Itens com o que falta faturar e a quantidade escolhida
	const aFaturar = dados.itensAFaturar(d, tr);
	const escolha = escolhas(corpo);
	const produtos = [];
	for (const i of aFaturar.produtos) {
		const rotulo = `Item ${i.sequencia} (produto ${i.produto}${i.descricao ? ` - ${i.descricao}` : ''})`;
		const q = regras.quantidadeInformada(escolha.get(`P:${i.sequencia}`), i.maximo, rotulo);
		if (q.erro) { erros.push(q.erro); continue; }
		if (!(q.quantidade > 0)) continue;
		if (sn(i.linha.PERMUTA)) erros.push(`${rotulo}: item em permuta não pode ser faturado pelo pedido.`);
		if (sn(i.linha.BLOQ_RECALC)) erros.push(`${rotulo}: o produto está bloqueado para recálculo de preço.`);
		produtos.push({ ...i, quantidade: q.quantidade, rotulo });
	}
	const servicos = [];
	for (const i of aFaturar.servicos) {
		const rotulo = `Serviço ${i.sequencia} (${i.servico}${i.descricao ? ` - ${i.descricao}` : ''})`;
		const q = regras.quantidadeInformada(escolha.get(`S:${i.sequencia}`), i.maximo, rotulo);
		if (q.erro) { erros.push(q.erro); continue; }
		if (q.quantidade > 0) servicos.push({ ...i, quantidade: q.quantidade, rotulo });
	}
	if (tr && !produtos.length && !servicos.length) {
		const separar = aFaturar.verificaSeparacao && aFaturar.produtos.some((i) => i.saldo > 0 && !(i.maximo > 0));
		erros.push(separar
			? 'Nada a faturar: a transação fatura só o que foi separado e os produtos do pedido ainda não foram separados.'
			: 'Nada a faturar: todos os itens do pedido já foram faturados com esta transação.');
	}

	// Valor zero (Empresas > Parâmetros da empresa: "Faturar itens com valor zero")
	if (d.empresa && texto(d.empresa.FATURAR_ITENS_VALOR_ZERO).toUpperCase() === 'N') {
		for (const i of produtos) {
			const liq = i.quantidade * num(i.linha.UNITARIO) - (num(i.linha.QUANTIDADE) ? (num(i.linha.DESCONTO) / num(i.linha.QUANTIDADE)) * i.quantidade : 0);
			if (liq <= 0) erros.push(`${i.rotulo}: a empresa não fatura itens com valor zero.`);
		}
	}

	const setor = num(corpo.setor) || num(p.SETOR) || num(tr && tr.SETOR);
	if (produtos.some((i) => i.movimenta) && !setor) erros.push('Informe o setor de estoque: a transação movimenta o estoque dos produtos.');

	const geraFinanceiro = sn(tr && tr.GERA_FINANCEIRO);
	const plano = num(corpo.plano) || num(tr && tr.CENTRO_CUSTO);
	if (geraFinanceiro && !plano) erros.push('Informe o plano financeiro dos títulos (a transação não tem um padrão).');
	if (geraFinanceiro && plano) {
		const [pl] = await b.consultar(`SELECT NOME, ATIVO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano }, transaction).catch(() => [null]);
		if (pl === undefined) erros.push(`O plano financeiro ${plano} não existe.`);
		else if (pl && texto(pl.ATIVO).toUpperCase() === 'N') erros.push(`O plano financeiro ${plano} - ${texto(pl.NOME)} está inativo.`);
	}
	if (geraFinanceiro && !d.parcelas.length) erros.push('O pedido não tem parcelas a faturar: inclua as parcelas no pedido antes de faturar.');

	if (erros.length) throw new ErroFaturar(422, erros.join(' '), erros);
	return { tr, serie: s, produtos, servicos, setor, plano, geraFinanceiro, filial };
}

/** Bloqueio de venda do cliente (decisão 7): 409 com os motivos; quem tem 017.21 (ou supervisor) pode liberar. */
async function conferirCredito(d, c, corpo, { req, transaction }) {
	const bloqueio = require('../bloqueio_venda');
	if (typeof bloqueio.conferirFaturamento !== 'function') return null;
	const totalProd = c.produtos.reduce((s, i) => s + num(i.linha.UNITARIO) * num(i.linha.QUANTIDADE), 0);
	const descProd = c.produtos.reduce((s, i) => s + num(i.linha.DESCONTO), 0);
	const totalServ = c.servicos.reduce((s, i) => s + num(i.linha.UNITARIO) * num(i.linha.QUANTIDADE), 0);
	const descServ = c.servicos.reduce((s, i) => s + num(i.linha.DESCONTO), 0);
	const cli = await dados.cliente(num(d.pedido.CLIENTE), transaction);
	const conferencia = await bloqueio.conferirFaturamento({
		pedido: num(d.pedido.CODIGO), cliente: num(d.pedido.CLIENTE), redeGrupo: num(cli && cli.REDE_GRUPO), centroCusto: num(d.pedido.DEPART),
		empresa: c.filial, formaPagamento: num(d.pedido.FORMA_PAGAMENTO), vendedores: d.vendedores,
		itens: d.produtos.map((l) => ({ produto: num(l.PRODUTO), tabela: num(l.TABELA), permuta: texto(l.PERMUTA) })),
		total: num(d.pedido.TOTAL_GERAL), descontoProdutosPct: totalProd ? arred((descProd * 100) / totalProd) : 0,
		descontoServicosPct: totalServ ? arred((descServ * 100) / totalServ) : 0,
		servicos: d.servicos.filter((l) => regras.APROVADOS_SERVICO.includes(texto(l.APROVADO).toUpperCase())).map((l) => num(l.SERVICO)),
	}, { transaction });
	if (!conferencia || !conferencia.bloqueado) return conferencia;
	// Item em permuta (recusado) não tem liberação, nem pela 017.21 nem pelo supervisor
	const podeLiberar = !conferencia.recusado
		&& await helper.verificarPermissao(PERMISSAO_LIBERAR_CREDITO.codigo, req.userId);
	if (corpo.liberar_credito && podeLiberar) return { ...conferencia, liberado: true };
	throw new ErroFaturar(409, 'Venda bloqueada para este cliente.', conferencia.motivos || [], {
		codigo: 'credito', motivos: conferencia.motivos || [], pode_liberar: !!podeLiberar,
		permissao: podeLiberar ? null : PERMISSAO_LIBERAR_CREDITO,
	});
}

async function inserir(t, banco, tabela, valores) {
	const cols = await dados.colunas(banco, tabela, t);
	const v = Object.fromEntries(Object.entries(valores).filter(([k, x]) => cols.has(k) && x !== undefined));
	const nomes = Object.keys(v);
	return b.inserir(`INSERT INTO ${banco()}.${tabela} (${nomes.join(', ')}) VALUES (${nomes.map((k) => `:${k}`).join(', ')})`, v, t);
}

async function gravarTitulos(t, { d, c, nf, numero, total, extras, hoje }) {
	const p = d.pedido;
	const emp = d.empresa || {};
	const deslocar = sn(emp.RECALC_VENCTO) && sn(c.tr.ATUALIZAR_VENCIMENTO_PARCELAS)
		? Math.max(0, regras.diasEntre(String(p.DATA_CADASTRO instanceof Date ? p.DATA_CADASTRO.toISOString() : p.DATA_CADASTRO).slice(0, 10), hoje.data)) : 0;
	const { parcelas, regerada } = regras.parcelasDaNota(d.parcelas, { totalNota: total, cobrancaFrete: emp.COBRANCA_FRETE, extras, deslocarDias: deslocar });
	const responsavel = num(p.CLIENTE_FINANC);
	const serieNome = texto(c.serie.NOME);
	const gravados = [];
	for (const parc of parcelas) {
		const grupo = responsavel ? await agrupamento.proximoGrupo(t, 'R') : 0;
		const base = {
			FILIAL: c.filial, DOCUMENTO: regras.documentoTitulo(serieNome, numero, parc.parcela, parcelas.length), VALOR: parc.valor,
			ACRESCIMO: 0, VENCIMENTO: parc.vencimento, TIPO_EQUIFAX: ['0', '1', '2'].includes(texto(emp.TIPO_EQUIFAX)) ? texto(emp.TIPO_EQUIFAX) : '0',
			HISTORICO: Buffer.from(`(Contr./Ped.: ${num(p.CODIGO)})`, 'latin1'), CENTRO_CUSTO: c.plano, SERIE: num(c.serie.CODIGO),
			DEPART: num(p.DEPART) || num(c.tr.DEPART), VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: parc.tipo_recebimento,
			IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N', VENDEDOR: num(p.VENDEDOR) || null, DATA_LANCAMENTO: hoje.data, DESCONTO: 0, JUROS: 0,
			PARCELA: parc.parcela, NUM_BLOQUETO: '', DATA_DESCONTO: '0000-00-00', CONTA_DESCONTO: 0, INADIMPLENCIA: '0000-00-00',
			CARTORIO: '0000-00-00', CAUCAO: '0000-00-00', COD_CAIXA: 0, OBS_PERDIDO: '', COMPETENCIA: hoje.competencia,
			ID_PROJETO: num(p.ID_PROJETO) || null, ID_ATIVIDADE: num(p.ID_ATIVIDADE) || null, PARCELA_ID: parc.origem || null,
			MOEDA_ID: num(p.ID_MOEDA) || null,
		};
		// Título do cliente (ligado à nota); com responsável financeiro fica como origem do agrupamento (AGRUP_DESTINO)
		const codigo = await inserir(t, b.FIN, 'ct_receb', { ...base, CLIENTE: num(p.CLIENTE), CHAVE_MVTO: nf, AGRUP_ORIGEM: 0, AGRUP_DESTINO: grupo });
		gravados.push({ codigo, cliente: num(p.CLIENTE), parcela: parc.parcela, valor: parc.valor, vencimento: parc.vencimento, documento: base.DOCUMENTO });
		if (responsavel) {
			// Título do responsável financeiro (FuncoesVendas.pas l. 8452-8560): o que será cobrado, gerado pelo agrupamento
			const codResp = await inserir(t, b.FIN, 'ct_receb', {
				...base, CLIENTE: responsavel, CHAVE_MVTO: 0, AGRUP_ORIGEM: grupo, AGRUP_DESTINO: 0, RESPONSAVEL_FINANCEIRO_ID: undefined,
			});
			gravados.push({ codigo: codResp, cliente: responsavel, responsavel: true, parcela: parc.parcela, valor: parc.valor, vencimento: parc.vencimento, documento: base.DOCUMENTO });
		}
	}
	return { titulos: gravados, regerada };
}

/** Atualiza os itens do pedido e grava os vínculos com a nota. */
async function vincularPedido(t, { d, c, nf, lotesUsados }) {
	const pedido = num(d.pedido.CODIGO);
	await b.executar(`INSERT IGNORE INTO ${b.PRI()}.pedidos_nf (NF, PEDIDO, COMP_VEND) VALUES (:nf, :pedido, 'V')`, { nf, pedido }, t);
	for (const i of c.produtos) {
		await b.executar(`INSERT INTO ${b.PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
			VALUES (:pedido, 'V', :nf, :seq, 'P', :q, :q)`, { pedido, nf, seq: i.sequencia, q: i.quantidade }, t);
		await b.executar(`UPDATE ${b.PRI()}.pro_orca SET QTDE_MOV = QTDE_MOV + :q, QTDE_FATURADA = QTDE_FATURADA + :q,
			QTDE_SEPARADA = GREATEST(0, QTDE_SEPARADA - :q) WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq`, { pedido, seq: i.sequencia, q: i.quantidade }, t);
		await lotesEstoque.faturarLotesPedido({ pedido, nota: nf, sequencia: i.sequencia, lotes: lotesUsados.get(i.sequencia) || [], transaction: t });
	}
	for (const i of c.servicos) {
		await b.executar(`INSERT INTO ${b.PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
			VALUES (:pedido, 'V', :nf, :seq, 'S', :q, :q)`, { pedido, nf, seq: i.sequencia, q: i.quantidade }, t);
		await b.executar(`UPDATE ${b.PRI()}.ser_orca SET QTDE_MOV = QTDE_MOV + :q, QTDE_FATURADA = QTDE_FATURADA + :q
			WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq`, { pedido, seq: i.sequencia, q: i.quantidade }, t);
	}
}

async function atualizarSituacao(t, { d, c, corpo, hoje }) {
	const pedido = num(d.pedido.CODIGO);
	const prods = await b.consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, QTDE_SEPARADA FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :pedido`, { pedido }, t);
	const servs = await b.consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA FROM ${b.PRI()}.ser_orca WHERE ORCAMENTO = :pedido`, { pedido }, t);
	const situacao = regras.situacaoDepois(prods, servs);
	const sitSepar = regras.situacaoSeparacao(prods);
	const atualizar = regras.atualizarSituacao(c.tr, corpo.atualizar_situacao);
	const status = num(d.empresa && d.empresa.STATUS_PEDIDO_SEPAR_FINALIZADA);
	const tudoFaturado = prods.every((l) => num(l.QTDE_FATURADA) >= num(l.QUANTIDADE) - 1e-7);
	await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ${atualizar ? 'SITUACAO = :situacao, ' : ''}SIT_SEPAR = :sitSepar, DATA_BAIXA = :data, HORA_BAIXA = :hora
		${status && tudoFaturado ? ', STATUS = :status' : ''} WHERE CODIGO = :pedido`, { situacao, sitSepar, data: hoje.data, hora: hoje.hora, status, pedido }, t);
	// Parcelas do pedido: faturadas quando o pedido termina; faturado em parte, continuam para o próximo faturamento (que
	// reparte o total dele nelas), como o desktop (FuncoesVendas.pas l. 9580-9610)
	if (situacao === 'FI' && c.geraFinanceiro) {
		await b.executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'S' WHERE ORCAMENTO = :pedido`, { pedido }, t);
	}
	return { situacao: atualizar ? situacao : texto(d.pedido.SITUACAO), sitSepar, atualizada: atualizar };
}

async function datasDeCompra(t, { d, total, hoje }) {
	const cliente = num(d.pedido.CLIENTE);
	if (!cliente) return;
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET PRIMEIRA_COMPRA = :data, VALOR_PRIM_COMPRA = :valor
		WHERE CODIGO = :cliente AND (PRIMEIRA_COMPRA IS NULL OR PRIMEIRA_COMPRA <= '1899-12-30')`, { data: hoje.data, valor: arred(total), cliente }, t);
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET ULTIMA_COMPRA = :data, VALOR_ULT_COMPRA = :valor WHERE CODIGO = :cliente`, { data: hoje.data, valor: arred(total), cliente }, t);
	if (sn(d.parametros.ATUALIZA_DATA_COMPRA_REDE_GRUPO)) {
		const cli = await dados.cliente(cliente, t);
		if (cli && num(cli.REDE_GRUPO) > 0) {
			await b.executar(`UPDATE ${b.PUB()}.cad_clie SET ULTIMA_COMPRA = :data WHERE REDE_GRUPO = :rede`, { data: hoje.data, rede: num(cli.REDE_GRUPO) }, t);
		}
	}
}

/**
 * Fatura o pedido. corpo: { transacao, serie, numero_nf?, plano?, setor?, itens?: [{ tipo, sequencia, quantidade }],
 * atualizar_situacao?, liberar_credito?, observacoes? }. Devolve { nota, numero, serie, total, titulos, situacao, avisos }.
 */
async function faturar(codigo, corpo = {}, { req } = {}) {
	const usuarioId = num(req && req.userId);
	const previo = await dados.pedido(codigo);
	if (!previo) throw new ErroFaturar(404, 'Pedido não encontrado.');
	const executar = () => db_principal.transaction(async (t) => {
		const d = await dados.carregar(codigo, { transaction: t, travar: true });
		const c = await conferir(d, corpo, { req, transaction: t });
		const credito = await conferirCredito(d, c, corpo, { req, transaction: t });
		const hoje = nucleo.hojeLocal();
		const p = d.pedido;

		let numeracao;
		try {
			numeracao = await nucleo.numeroDaSerie({ serie: num(c.serie.CODIGO), pedido: num(p.CODIGO), informado: corpo.numero_nf }, { transaction: t });
		} catch (e) {
			if (e instanceof nucleo.ErroNumeracao) throw new ErroFaturar(e.status, e.message, [e.message]);
			throw e;
		}

		// Frete e seguro do pedido proporcionais ao valor dos produtos faturados (o desktop levava o frete inteiro a cada
		// faturamento parcial — decisão 18)
		const valorPedido = d.produtos.filter((l) => regras.APROVADOS_PRODUTO.includes(texto(l.APROVADO).toUpperCase()))
			.reduce((s, l) => s + num(l.QUANTIDADE) * num(l.UNITARIO), 0);
		const valorNota = c.produtos.reduce((s, i) => s + i.quantidade * num(i.linha.UNITARIO), 0);
		const fracao = valorPedido > 0 ? Math.min(1, valorNota / valorPedido) : 1;

		const cabecalho = {
			filial: c.filial, serie: num(c.serie.CODIGO), transacao: num(c.tr.CODIGO), cli_for: 'C', codigo_cli_for: num(p.CLIENTE),
			numero_nf: numeracao.numero, data_cadastro: hoje.data, data_emissao: hoje.data, dt_saida_entrada: hoje.data, hora_saida_entrada: hoje.hora,
			situacao_nfe: 'N', depart: num(p.DEPART) || num(c.tr.DEPART), centro_custo: c.plano, vendedor_id: num(p.VENDEDOR) || usuarioId,
			usuario_faturamento_id: usuarioId || null, pedido: num(p.CODIGO), observacoes: texto(corpo.observacoes) || texto(p.OBSERVACOES),
			endereco_cli_for: texto(p.ENDERECO_CLI), numero_cli_for: texto(p.NUMERO_CLI), complemento_cli_for: texto(p.COMPLEMENTO_CLI),
			bairro_cli_for: texto(p.BAIRRO_CLI), cidade_cli_for: texto(p.CIDADE_CLI), estado_cli_for: texto(p.ESTADO_CLI), cep_cli_for: texto(p.CEP_CLI) || '00000-000',
			base_icms: 0, valor_icms: 0, total_nf: 0, val_prod_manip: 0,
		};
		const nf = await Faturamento.create(cabecalho, { transaction: t });
		const chave = num(nf.codigo);

		// Demais colunas do pedido que a nota também tem, ERRO_GRAV 'N' (nota gravada inteira) e o frete proporcional
		const colNf = await dados.colunas(b.PRI, 'cad_nf', t);
		const extra = {};
		for (const col of COPIAR_DO_PEDIDO) if (colNf.has(col) && p[col] !== undefined && p[col] !== null) extra[col] = p[col];
		Object.assign(extra, {
			VALOR_FRETE: arred(num(p.VALOR_FRETE) * fracao), VALOR_SEGURO: arred(num(p.VALOR_SEGURO) * fracao),
			ERRO_GRAV: 'N', CODIGO_IBGE_CLI_FOR: p.CODIGO_IBGE_CLI,
		});
		const sets = Object.keys(extra).filter((k) => colNf.has(k) && extra[k] !== undefined);
		if (sets.length) {
			await b.executar(`UPDATE ${b.PRI()}.cad_nf SET ${sets.map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :chave`,
				{ ...Object.fromEntries(sets.map((k) => [k, extra[k]])), chave }, t);
		}

		for (const [i, vend] of d.vendedores.entries()) await VendNf.create({ cod_nf: chave, vendedor: vend, seq: i + 1 }, { transaction: t });

		// Produtos pela rotina única de estoque, com os lotes separados no pedido
		const transacaoModel = await Transacoes.findOne({ where: { codigo: num(c.tr.CODIGO), filial: c.filial }, transaction: t });
		const modelos = new Map((await Produto.findAll({ where: { codigo: [...new Set(c.produtos.map((i) => i.produto))] } })).map((x) => [num(x.codigo), x]));
		const recalcula = texto(d.empresa && d.empresa.RECALC_TRIBUTOS).toUpperCase() !== 'N';
		const lotesUsados = new Map();
		const avisos = [];
		if (credito && credito.aviso && !credito.bloqueado) avisos.push(`Atenção ao crédito do cliente: ${(credito.motivos || []).join(' ')}`.trim());
		if (credito && credito.liberado) avisos.push('Venda liberada manualmente apesar do bloqueio do cliente.');
		const [par] = await b.consultar(`SELECT INDICE FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
		const casasQtde = 7;
		for (const [indice, i] of c.produtos.entries()) {
			const l = i.linha;
			const desconto = num(l.QUANTIDADE) ? arred((num(l.DESCONTO) / num(l.QUANTIDADE)) * i.quantidade) : 0;
			const produto = modelos.get(i.produto);
			const controla = produto && sn(produto.contr_lote_serie) && i.movimenta;
			let lotes;
			if (controla) {
				let falta = i.quantidade;
				lotes = [];
				for (const lt of d.lotes.filter((x) => num(x.SEQUENCIA) === i.sequencia)) {
					const q = Math.min(falta, num(lt.QTDE_SEPARADA));
					if (q > 0) { lotes.push({ lote_serie_id: num(lt.LOTE_SERIE), quantidade: q }); falta = arred(falta - q, 7); }
				}
				if (falta > 1e-7) throw new ErroFaturar(422, `${i.rotulo}: separe os lotes/séries do produto antes de faturar (faltam ${falta}).`, [`${i.rotulo}: separe os lotes/séries do produto antes de faturar.`]);
				lotesUsados.set(i.sequencia, lotes.map((x) => ({ lote: x.lote_serie_id, quantidade: x.quantidade })));
			}
			const item = {
				produto, produtoId: i.produto, quantidade: i.quantidade, unitario: num(l.UNITARIO), desconto,
				total: arred(i.quantidade * num(l.UNITARIO)), cfop: '', numero: indice + 1, lotes,
				unid: { item: num(l.ITEM_UNID), fatorQtde: num(l.FATOR_QTDE) || 1, fatorVal: num(l.FATOR_VAL) || 1, sigla: texto(l.UNIDADE) || 'UN' },
				tributosDigitados: recalcula ? null : digitadosDoPedido(l, i.rotulo),
			};
			const g = await nucleo.gravarItem({
				nf, item, indice, transacao: transacaoModel, setor: c.setor, hoje, transaction: t, req, filial: c.filial,
				casasQtde, indiceCusto: num(par && par.INDICE) || 1, fornecedor: 0,
			});
			avisos.push(...g.avisos);
			await b.executar(`UPDATE ${b.PRI()}.mvto_produtos SET VEIO_PED = 'S', COMPLEMENTO = :compl, PRECO_TABELA = :tabela, GRADE = :grade, PADRONIZADO = :padr
				WHERE CHAVE_MVTO = :chave AND TIPO = 'F' AND ITEM = :item`, {
				compl: texto(l.COMPLEMENTO), tabela: num(l.PRECO_TABELA), grade: num(l.GRADE), padr: num(l.PADRONIZADO), chave, item: indice + 1,
			}, t).catch(() => {});
		}

		// Serviços (o ISS e as retenções são calculados e gravados pelo serviço de tributação)
		for (const [indice, i] of c.servicos.entries()) {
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
			const lista = (e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((x) => `Impostos: ${x}`);
			throw new ErroFaturar(422, lista.join(' '), lista);
		}
		avisos.push(...(tributos.avisos || []));
		const total = arred(tributos.total);

		let titulos = { titulos: [], regerada: false };
		if (c.geraFinanceiro) {
			const [cab] = await b.consultar(`SELECT * FROM ${b.PRI()}.cad_nf WHERE CODIGO = :chave`, { chave }, t);
			titulos = await gravarTitulos(t, {
				d, c, nf: chave, numero: numeracao.numero, total, hoje,
				extras: { frete: num(cab.VALOR_FRETE), seguro: num(cab.VALOR_SEGURO), outras: num(cab.VALOR_OUTRAS_DESPESAS), st: num(cab.VALOR_ICMS_SUB), ipi: num(cab.TOTAL_IPI), icmsRecolhido: num(cab.VALOR_ICMS_REC) },
			});
			if (titulos.regerada) avisos.push('O total da nota é diferente do total das parcelas do pedido: os valores das parcelas foram recalculados com os mesmos vencimentos.');
		}

		await vincularPedido(t, { d, c, nf: chave, lotesUsados });
		const sit = await atualizarSituacao(t, { d, c, corpo, hoje });
		await datasDeCompra(t, { d, total, hoje });

		await auditoria.registrar(req, {
			tabela: 'cad_orca', entidade: 'Pedido de venda', registroId: num(p.CODIGO), acao: 'A',
			antes: { situacao: texto(p.SITUACAO) }, depois: { situacao: sit.situacao },
			rotulos: { situacao: 'Situação' },
			descricao: `faturado na nota ${texto(c.serie.NOME)}-${numeracao.numero}${credito && credito.liberado ? ' com o bloqueio de venda liberado' : ''}`,
		});
		return {
			nota: chave, numero: numeracao.numero, serie: { codigo: num(c.serie.CODIGO), nome: texto(c.serie.NOME), modelo: texto(c.serie.MODELO) },
			total, titulos: titulos.titulos, situacao: sit.situacao, situacao_separacao: sit.sitSepar,
			transmitir_automatico: sn(c.tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE), credito_liberado: !!(credito && credito.liberado),
			avisos, comissaoDoPedido: sn(d.parametros.COMIS_ORC),
		};
	});
	// Com responsável financeiro, o número do grupo dos títulos é reservado (trava nomeada, como o agrupamento)
	const r = num(previo.CLIENTE_FINANC) ? await agrupamento.comTrava('R', executar) : await executar();

	// Depois da nota gravada: comissões (falha não desfaz a nota; vira aviso)
	try {
		const motor = require('../comissao_motor');
		await motor.gerar({ notas: [r.nota], req });
		if (r.comissaoDoPedido) await require('../comissao_motor/pedido').gerarPedidos({ pedidos: [codigo], req });
	} catch (e) {
		console.error('Faturar pedido: comissões não geradas', e && e.message);
		r.avisos.push('A nota foi gravada, mas as comissões não foram geradas agora: gere pelo Gerador de comissões.');
	}
	delete r.comissaoDoPedido;
	return r;
}

module.exports = { faturar, conferir, ErroFaturar, PERMISSAO_LIBERAR_CREDITO, digitadosDoPedido, escolhas };
