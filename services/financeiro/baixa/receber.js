const b = require('./banco');
const conta = require('./conta');
const titulo = require('./titulo');
const caixa = require('../caixa_balcao');
const comissao = require('./comissao');
const credito = require('./credito');
const cheque = require('./cheque');
const cartao = require('./cartao');
const juros = require('./juros');
const contabil = require('./receber_contabil');
const indice = require('../indice_titulo');
const rateioTitulo = require('../rateio');
const notaDebito = require('../../vendas/nota_debito_antecipacao/registro');

/*
 * Baixa de títulos a receber com todas as espécies, como o SAX desktop (BAIXAR_RECEBER.pas, btnBaixarClick;
 * estorno: u_consultaReceber.pas, popEstornarBaixaClick). Faz parte do serviço único de baixa (api/CLAUDE.md).
 *
 * Uma baixa junta várias formas: dinheiro, Pix (só com o caixa aberto), cheques, cartões e crédito do cliente (do
 * próprio cliente ou, com o parâmetro CREDITO_OUTRO_CLIENTE_FORNECEDO, de outro), com troco. Cada forma é rateada entre
 * os títulos pelo valor devido de cada um (a última parcela leva a sobra dos centavos).
 *   Com o caixa do usuário aberto: um lançamento de caixa por título e espécie (mv_caixa D, X, R, C; T e S para crédito
 *     e troco) ligado ao título (caixas_mvtos com o COD_BAIXA); Pix também entra na conta do Pix (mv_conta + contas_mvtos);
 *     crédito do cliente em cred_clie + caixas_cred; COD_CAIXA no título; saldos da sessão regravados.
 *   Sem caixa: dinheiro na conta (mv_conta + contas_mvtos; juros, multa/acréscimo e desconto em lançamentos à parte quando o
 *     tipo de recebimento tem plano para eles; nada na conta se o tipo não "movimenta conta"), troco como débito na conta,
 *     crédito em cred_clie + contas_cred. Cheques ficam em carteira e cartões viram recebíveis: não lançam na conta.
 *   Valor a menos: baixa parcial (um título só, com confirmação): o título fica com o valor pago e o saldo vira um título
 *     novo (vencimento: o original ou a data da baixa, parâmetro ATUAL_DATA_RECEB).
 *   Valor a mais: o que não for troco vira crédito do cliente (permissão 102.37), como "Crédito restante" do desktop; com
 *     crédito usado na mesma baixa, primeiro diminui o crédito usado.
 *   Antecipar: o valor pago vira crédito do cliente (pagamento antecipado), além da baixa normal.
 *   Título gerado por agrupamento/desmembramento (AGRUP_ORIGEM > 0): baixa também os originadores, proporcionalmente
 *     (baixarAgrupamento); os títulos que foram agrupados (AGRUP_DESTINO > 0) não são baixados nem estornados diretamente.
 *   Título com índice financeiro (parâmetro ATUALIZAR_TITULOS_INDICE_FINAN): baixado pelo valor corrigido até o mês da data
 *     do pagamento, com o valor original e o cálculo guardados (services/financeiro/indice_titulo.js); o estorno desfaz.
 * Estorno: desfaz a baixa inteira (todos os títulos baixados juntos, pelo COD_BAIXA e pelos cartões em comum), como o
 *   desktop, com as mesmas recusas: caixa encerrado, lançamento conciliado, cheque que saiu da carteira/caixa, cartão
 *   baixado ou antecipado; e também quando o crédito gerado já foi usado (o desktop deixaria o saldo negativo).
 */

const MAX_TITULOS = 100;
const TOL = 0.004;
const CAMINHO = (codigo, funcao) => `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar ${funcao} (${codigo})</small>`;
const PERMISSOES = {
	'102.17': { funcao: 'Descontos acima do máx. (Baixa)', acao: 'dar desconto acima do máximo permitido na baixa' },
	'102.22': { funcao: 'Editar juros na baixa', acao: 'alterar os juros e a multa na baixa' },
	'102.24': { funcao: 'Alterar data na Baixa de Recebimento', acao: 'alterar a data da baixa' },
	'102.25': { funcao: 'Conceder Desconto na Baixa de Recebimento', acao: 'conceder desconto na baixa' },
	'102.37': { funcao: 'Permitir Gerar Crédito para o Cliente na baixa', acao: 'usar ou gerar crédito do cliente na baixa' },
};

/** Erro 403 com o caminho da permissão (mesmo texto das outras telas). */
function semPermissao(codigo, acao) {
	const p = PERMISSOES[codigo] || { funcao: codigo, acao: 'fazer esta operação' };
	return new b.ErroBaixa(403, `Você não tem permissão para ${acao || p.acao}.${CAMINHO(codigo, p.funcao)}`, { permissao: codigo });
}
const aviso = (codigo) => `Você não tem permissão para ${PERMISSOES[codigo].acao}.${CAMINHO(codigo, PERMISSOES[codigo].funcao)}`;

/** Fim da simulação da baixa: desfaz a transação. */
class Simulacao extends Error {}

const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));

/** Divide um valor entre os pesos (a última parte leva a diferença dos centavos). */
function ratear(valor, pesos) {
	const v = b.r2(valor);
	const soma = pesos.reduce((s, p) => s + (Number(p) || 0), 0);
	if (!(v > 0)) return pesos.map(() => 0);
	if (!(soma > 0)) return pesos.map((_, i) => (i === pesos.length - 1 ? v : 0));
	let acumulado = 0;
	return pesos.map((p, i) => {
		if (i === pesos.length - 1) return b.r2(v - acumulado);
		const parte = b.r2((v * (Number(p) || 0)) / soma);
		acumulado = b.r2(acumulado + parte);
		return parte;
	});
}

/** Parâmetros que a baixa de recebimentos lê (sistema e empresas dos títulos). */
async function parametros(t, filiais = []) {
	const [p] = await b.consultar(`SELECT CAMPO_CREDITO_BAIXA_RECEBER AS campo_credito, CREDITO_OUTRO_CLIENTE_FORNECEDO AS credito_outro_cliente,
		ATUAL_DATA_RECEB AS atual_data_receb, DESC_MAX_RECEB AS desc_max, CONCILIACAO_BAIXA AS conciliacao_baixa,
		EMPRESA_CHEQUE_DESCONTADO AS empresa_cheque, TIPO_PGTO_COMIS AS tipo_comissao, LIBER_COMIS AS liberacao_comissao
		FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const lista = [...new Set(filiais.map(Number).filter((n) => n > 0))];
	const empresas = lista.length ? await b.consultar(`SELECT FILIAL AS filial, IFNULL(BLOQ_CRED_CLI, 'N') AS bloq_cred_cli, IFNULL(DOC_OBRIGATORIO, 'N') AS doc_obrigatorio
		FROM ${b.PRI()}.empresas WHERE FILIAL IN (:lista)`, { lista }, t) : [];
	const s = (v, padrao = 'N') => String(v || padrao).trim().toUpperCase();
	return {
		campo_credito: s(p && p.campo_credito, 'C') === 'T' ? 'T' : 'C',
		credito_outro_cliente: s(p && p.credito_outro_cliente) === 'S',
		atual_data_receb: s(p && p.atual_data_receb) === 'S',
		desc_max: Number(p && p.desc_max) || 0,
		conciliacao_baixa: s(p && p.conciliacao_baixa) === 'S',
		empresa_cheque: s(p && p.empresa_cheque) === 'S',
		tipo_comissao: s(p && p.tipo_comissao, ''),
		liberacao_comissao: s(p && p.liberacao_comissao, ''),
		empresas: new Map(empresas.map((e) => [Number(e.filial), { bloq_cred_cli: s(e.bloq_cred_cli) === 'S', doc_obrigatorio: s(e.doc_obrigatorio) === 'S' }])),
	};
}

/** Campos do título a receber que só a baixa de recebimentos usa (cliente, antecipado, desconto no banco, cartões). */
async function extras(t, codigos) {
	if (!codigos.length) return new Map();
	const linhas = await b.consultar(`SELECT R.CODIGO AS codigo, R.CLIENTE AS cliente, COALESCE(NULLIF(TRIM(C.NOME), ''), TRIM(C.APELIDO)) AS cliente_nome,
		IFNULL(R.RECEBIMENTO_ANTECIPADO, 'N') AS antecipado, IFNULL(R.CONTA_DESCONTO, 0) AS conta_desconto,
		(SELECT COUNT(*) FROM ${b.FIN()}.contas_cartoes X WHERE X.CT_RECEB = R.CODIGO) AS cartoes, IFNULL(R.ID_INTERNA, 0) AS id_interna
		FROM ${b.FIN()}.ct_receb R LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE WHERE R.CODIGO IN (:codigos)`, { codigos }, t);
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/** Conta movimento com os dados do Pix (ct_mvto.PIX, plano e centro do Pix). */
async function contaPix(t, codigo) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO_CONTA AS tipo, FILIAL AS filial, ATIVA AS ativa, IFNULL(PIX, 'N') AS pix,
		IFNULL(ID_PLANOFINANCEIRO_PIX, 0) AS plano_pix, IFNULL(ID_CENTROCUSTO_PIX, 0) AS centro_pix FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
	return c || null;
}

/** Confere a conta do Pix (LocalizaContaPix do desktop). Devolve a conta ou lança 422. */
async function conferirContaPix(t, codigo) {
	const c = await contaPix(t, codigo);
	if (!c) throw new b.ErroBaixa(422, `Conta do Pix ${codigo} não encontrada.`);
	if (c.tipo === 'C') throw new b.ErroBaixa(422, `A conta ${c.nome} é um caixa: escolha a conta bancária que recebeu o Pix.`);
	if (String(c.pix).toUpperCase() !== 'S') throw new b.ErroBaixa(422, `A conta ${c.nome} não movimenta Pix (Financeiro > Contas movimento > campo "Movimenta Pix").`);
	if (!(Number(c.plano_pix) > 0)) throw new b.ErroBaixa(422, `A conta Pix ${c.nome} não tem plano financeiro do Pix (Financeiro > Contas movimento).`);
	if (!(Number(c.centro_pix) > 0)) throw new b.ErroBaixa(422, `A conta Pix ${c.nome} não tem centro de custo do Pix (Financeiro > Contas movimento).`);
	return c;
}

/** Confere e normaliza o pedido (sem banco). Lança 422 com todos os problemas. */
function normalizar(p) {
	const erros = [];
	const lista = (Array.isArray(p.titulos) ? p.titulos : []).map((x) => (typeof x === 'object' && x ? x : { codigo: x }))
		.map((x) => ({ codigo: Number(x.codigo) || 0, desconto: num(x.desconto), juros: num(x.juros), multa: num(x.multa) }));
	if (!lista.length) erros.push('Escolha ao menos um título.');
	if (lista.length > MAX_TITULOS) erros.push(`Baixe até ${MAX_TITULOS} títulos por vez.`);
	if (lista.some((x) => !(x.codigo > 0))) erros.push('Há título sem código na lista.');
	const repetidos = lista.map((x) => x.codigo).filter((c, i, l) => l.indexOf(c) !== i);
	if (repetidos.length) erros.push(`Título repetido na lista: ${[...new Set(repetidos)].join(', ')}.`);
	for (const x of lista) {
		for (const c of ['desconto', 'juros', 'multa']) if (x[c] !== undefined && !(x[c] >= 0)) erros.push(`Valor inválido em ${c} do título ${x.codigo}.`);
	}
	const data = p.data ? b.dataValida(p.data) : b.agora().data;
	if (!data) erros.push('Data do pagamento inválida.');
	const f = p.formas || {};
	const valor = (v, rotulo) => {
		const n = num(v);
		if (n === undefined) return 0;
		if (!(n >= 0)) { erros.push(`Valor inválido em ${rotulo}.`); return 0; }
		return b.r2(n);
	};
	const pix = { valor: valor(f.pix && f.pix.valor, 'Pix'), conta: Number(f.pix && f.pix.conta) || 0 };
	const chq = cheque.normalizar(f.cheques);
	erros.push(...chq.erros);
	const cartoes = (Array.isArray(f.cartoes) ? f.cartoes : []).map((c, i) => {
		const x = { cartao: Number(c.cartao) || 0, valor: b.r2(c.valor), parcelas: Math.max(1, Math.floor(Number(c.parcelas) || 1)), vencimento: b.dataValida(c.vencimento),
			doc: String(c.doc ?? '').trim().slice(0, 20), autorizacao: String(c.autorizacao ?? '').trim().slice(0, 20) };
		if (!x.cartao) erros.push(`Cartão ${i + 1}: escolha o cartão.`);
		if (!(x.valor > 0)) erros.push(`Cartão ${i + 1}: informe o valor.`);
		if (x.parcelas > 99) erros.push(`Cartão ${i + 1}: no máximo 99 parcelas.`);
		return x;
	});
	const cred = { valor: valor(f.credito && f.credito.valor, 'crédito do cliente'), cliente: Number(f.credito && f.credito.cliente) || 0 };
	const pedido = {
		titulos: lista, data, historico: String(p.historico || '').trim().slice(0, 500), conta: Number(p.conta) || 0,
		conciliar: p.conciliar === true || p.conciliar === 'S', antecipar: p.antecipar === true || p.antecipar === 'S', parcial: p.parcial === true || p.parcial === 'S',
		troco: valor(p.troco, 'troco'),
		// Pedido (cad_orca) a que os lançamentos de crédito desta baixa se referem (cred_clie.ORCAMENTO_ID, opcional)
		orcamento: Number(p.orcamento) || 0,
		formas: { dinheiro: valor(f.dinheiro, 'dinheiro'), pix, cheques: chq.cheques, cartoes, credito: cred },
		// Pedido sem formas (SAX Web antigo, gerador do demo): baixa total em dinheiro ou Pix, preenchida com o total
		legado: !p.formas && p.legado ? { especie: p.legado.especie === 'X' ? 'X' : 'D', contaPix: Number(p.legado.contaPix) || 0 } : null,
	};
	if (pedido.legado && pedido.legado.especie === 'X' && !pedido.legado.contaPix) erros.push('Informe a conta que recebe o Pix.');
	if (pix.valor > 0 && !pix.conta) erros.push('Informe a conta que recebe o Pix.');
	if (pedido.antecipar && cred.valor > 0) erros.push('Com "Antecipar" o valor vira crédito do cliente: não use o crédito dele na mesma baixa.');
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });
	return pedido;
}

const totalFormas = (f) => b.r2(f.dinheiro + f.pix.valor + f.cheques.reduce((s, c) => s + c.valor, 0) + f.cartoes.reduce((s, c) => s + c.valor, 0) + f.credito.valor);

/**
 * Lê e trava os títulos e confere se podem ser baixados (409 com a lista): encontrado, em aberto, não agrupado e
 * sem venda no cartão. Boleto registrado no banco não impede: quem baixa pela tela pede antes a baixa do boleto
 * (boleto_registrado.js).
 */
async function lerTitulos(t, codigos) {
	const lidos = new Map();
	for (const c of [...codigos].sort((p, q) => p - q)) {
		const l = await titulo.ler(t, 'R', c, { travar: true });
		if (l) lidos.set(c, l);
	}
	const ext = await extras(t, [...lidos.keys()]);
	const erros = [];
	for (const c of codigos) {
		const tit = lidos.get(c);
		if (!tit) { erros.push(`O título a receber ${c} não foi encontrado.`); continue; }
		Object.assign(tit, ext.get(c) || {});
		const ident = `O título a receber ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
		if (tit.baixado) erros.push(`${ident} já está baixado${tit.data_pagamento ? ` em ${b.dataBr(tit.data_pagamento)}` : ''}.`);
		if (Number(tit.agrup_destino) > 0) erros.push(`${ident} foi agrupado ou desmembrado e não é baixado diretamente.`);
		// Como o desktop (u_consultaReceber, baixa): título descontado no banco não entra na baixa de recebimentos
		if (!tit.baixado && Number(tit.conta_desconto) > 0) erros.push(`${ident} foi descontado no banco (Desconto de duplicatas) e não é baixado pela baixa de recebimentos, como no MaestriaTech desktop. Se o banco devolveu o título, cancele o desconto dele antes.`);
		if (!tit.baixado && !(Number(tit.agrup_origem) > 0) && Number(tit.cartoes) > 0) erros.push(`${ident} é de venda no cartão: a baixa dele é feita pela conciliação de cartões.`);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
	return lidos;
}

/**
 * Valores de cada título na data do pagamento: juros e multa sugeridos (os do título ou os calculados pelo tipo de
 * recebimento), ajustes pedidos e o total devido. Confere as permissões de juros (102.22) e desconto (102.25, 102.17 e
 * DESC_MAX_RECEB). `permissoes`: { '102.17': true, ... } (sem o objeto, nada é conferido).
 */
function calcularTitulos(pedido, lidos, regras, params, permissoes) {
	const pode = (c) => !permissoes || !!permissoes[c];
	const erros = [];
	const linhas = pedido.titulos.map((x) => {
		const tit = lidos.get(x.codigo);
		const regra = regras.get(Number(tit.tipo_recebimento)) || {};
		const sug = juros.sugestao(tit, regra, pedido.data);
		const desconto = x.desconto !== undefined ? b.r2(x.desconto) : b.r2(tit.desconto);
		const j = x.juros !== undefined ? b.r2(x.juros) : sug.juros;
		const multa = x.multa !== undefined ? b.r2(x.multa) : sug.multa;
		const ident = `Título ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
		if ((Math.abs(j - sug.juros) > TOL || Math.abs(multa - sug.multa) > TOL) && !pode('102.22')) throw semPermissao('102.22');
		if (desconto > b.r2(tit.desconto) + TOL) {
			if (!pode('102.25')) throw semPermissao('102.25');
			if (!pode('102.17')) {
				const maximo = b.r2((Number(tit.valor) || 0) * (params.desc_max / 100));
				if (params.desc_max <= 0) throw semPermissao('102.17', 'dar desconto na baixa (o parâmetro "Desconto máximo na baixa" está zerado)');
				if (desconto > maximo + TOL) throw semPermissao('102.17', `dar desconto acima de ${params.desc_max}% (R$ ${b.moeda(maximo)} no título ${tit.codigo})`);
			}
		}
		const devido = b.r2((Number(tit.valor) || 0) - desconto + j + multa + (Number(tit.acrescimo) || 0));
		if (desconto > b.r2((Number(tit.valor) || 0) + (Number(tit.acrescimo) || 0) + j + multa) + TOL) erros.push(`${ident}: o desconto não pode ser maior que o valor da baixa.`);
		else if (!(devido > 0)) erros.push(`${ident}: não há valor a baixar.`);
		return { x, tit, regra, sugestao: sug, desconto, juros: j, multa, acrescimo: b.r2(tit.acrescimo), devido };
	});
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });
	return linhas;
}

/**
 * Prévia da baixa (GET /baixa_titulos/preparar): títulos com juros/multa sugeridos para a data, regras dos tipos de
 * recebimento, parâmetros, destino (caixa aberto do usuário) e crédito do cliente. Só leitura.
 */
async function preparar({ codigos, data, usuario }) {
	const dia = b.dataValida(data) || b.agora().data;
	const lidos = new Map();
	for (const c of codigos) {
		const l = await titulo.ler(null, 'R', c);
		if (l) lidos.set(Number(c), l);
	}
	const ext = await extras(null, [...lidos.keys()]);
	for (const [c, tit] of lidos) Object.assign(tit, ext.get(c) || {});
	const titulos = [...lidos.values()];
	await indice.corrigir(null, titulos, dia);
	const regras = await juros.regras(null, titulos.map((x) => x.tipo_recebimento));
	const params = await parametros(null, titulos.map((x) => x.filial));
	// Título gerado por agrupamento/desmembramento: os originadores também são baixados (proporcionalmente)
	const originais = new Map();
	for (const tit of titulos.filter((x) => Number(x.agrup_origem) > 0)) {
		originais.set(tit.codigo, (await titulo.originadores(null, tit.agrup_origem)).filter((o) => o.codigo !== tit.codigo));
	}
	const sessao = await caixa.abertaDoUsuario(null, usuario);
	const saldos = sessao ? await caixa.saldosDaSessao(null, sessao.id) : null;
	const clientes = [...new Set(titulos.map((x) => Number(x.pessoa)).filter((n) => n > 0))];
	const cliente = clientes.length === 1 ? await credito.ler(null, clientes[0]) : null;
	const filial = titulos.length ? Number(titulos[0].filial) : 0;
	const empresa = params.empresas.get(filial) || {};
	// Boleto com rateio de crédito no banco: o banco já divide o valor; a baixa manual não lança a parte dos fornecedores
	const comRateio = await require('../cobranca_bancaria/rateio').titulosComRateio(null, titulos.map((x) => Number(x.codigo)));
	const boletos = await require('./boleto_registrado').situacao(titulos.filter((x) => !x.baixado).map((x) => Number(x.codigo)));
	return {
		data: dia,
		destino: sessao ? { tipo: 'caixa', sessao: sessao.id, caixa: sessao.caixa, caixa_nome: sessao.caixa_nome, saldo_dinheiro: saldos ? saldos.dinheiro : 0 } : { tipo: 'conta' },
		titulos: titulos.map((tit) => {
			const regra = regras.get(Number(tit.tipo_recebimento)) || {};
			const sug = juros.sugestao(tit, regra, dia);
			const ident = `O título ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
			let bloqueio = '';
			if (tit.baixado) bloqueio = `${ident} já está baixado.`;
			else if (Number(tit.agrup_destino) > 0) bloqueio = `${ident} foi agrupado ou desmembrado e não é baixado diretamente.`;
			else if (Number(tit.conta_desconto) > 0) bloqueio = `${ident} foi descontado no banco e não é baixado por aqui (se o banco devolveu o título, cancele o desconto antes).`;
			else if (Number(tit.cartoes) > 0) bloqueio = `${ident} é de venda no cartão: a baixa é feita pela conciliação de cartões.`;
			return {
				codigo: tit.codigo, documento: tit.documento, filial: tit.filial, cliente: tit.pessoa, cliente_nome: tit.cliente_nome || '', vencimento: tit.vencimento,
				valor: b.r2(tit.valor), desconto: b.r2(tit.desconto), acrescimo: b.r2(tit.acrescimo), juros: sug.juros, multa: sug.multa,
				// Corrigido pelo índice financeiro: `valor` é o corrigido (null = sem correção)
				correcao: tit.correcao ? { indice: tit.correcao.nome, forma: tit.correcao.forma, valor_original: tit.correcao.original, meses: tit.correcao.meses.length } : null,
				dias_atraso: sug.dias_atraso, tipo_recebimento: tit.tipo_recebimento, tipo_recebimento_nome: regra.nome || '',
				antecipado: String(tit.antecipado || '').toUpperCase() === 'S' || String(regra.antecipado || '').toUpperCase() === 'S',
				// Boleto registrado no banco: { pelo_saxweb, motivo } (a baixa do título pede a do boleto; null = sem boleto em aberto)
				boleto_banco: boletos.get(Number(tit.codigo)) || null,
				movimento_conta: String(regra.movimento_conta || 'S').toUpperCase() !== 'N', bloqueio,
				aviso_rateio: comRateio.has(Number(tit.codigo)) ? `${ident} tem boleto com rateio no banco: quando o cliente paga o boleto, o banco já divide o valor com os fornecedores e a baixa pelo retorno lança essa divisão. A baixa manual não lança a parte dos fornecedores.` : '',
				originadores: (originais.get(tit.codigo) || []).map((o) => ({ codigo: o.codigo, documento: o.documento, valor: b.r2(o.valor), vencimento: o.vencimento, nota: o.chave_mvto })),
				devido: b.r2((Number(tit.valor) || 0) - (Number(tit.desconto) || 0) + sug.juros + sug.multa + (Number(tit.acrescimo) || 0)),
			};
		}),
		parametros: {
			campo_credito: params.campo_credito, credito_outro_cliente: params.credito_outro_cliente, atual_data_receb: params.atual_data_receb,
			desc_max: params.desc_max, conciliacao_baixa: params.conciliacao_baixa, empresa_cheque: params.empresa_cheque,
			bloq_cred_cli: !!empresa.bloq_cred_cli, doc_obrigatorio: !!empresa.doc_obrigatorio,
		},
		credito: cliente ? { cliente: cliente.codigo, nome: cliente.nome, saldo: cliente.credito, liberado: cliente.liberado, disponivel: credito.disponivel(cliente, { bloqueado: !!empresa.bloq_cred_cli }) } : null,
	};
}

/** Crédito disponível de um cliente para a baixa (empresa do título: BLOQ_CRED_CLI). */
async function creditoDisponivel({ cliente, filial }) {
	const c = await credito.ler(null, cliente);
	if (!c) return null;
	const params = await parametros(null, [filial]);
	const empresa = params.empresas.get(Number(filial)) || {};
	return { cliente: c.codigo, nome: c.nome, saldo: c.credito, liberado: c.liberado, disponivel: credito.disponivel(c, { bloqueado: !!empresa.bloq_cred_cli }) };
}

/**
 * Baixa dos originadores de um título gerado por agrupamento/desmembramento (BAIXAR_RECEBER.pas, btnBaixarClick, bloco
 * "if AGRUP > 0"): o título vai para um grupo novo (MAX(AGRUP_DESTINO) + 1) e cada originador do grupo antigo é baixado
 * pela proporção do VALOR dele sobre o total do grupo: VALOR, VALOR_PAGO (valor − desconto + juros, sem multa, como o
 * desktop), JUROS e DESCONTO rateados; PARCIAL = 'S', AGRUP_DESTINO = grupo novo. Na baixa parcial, VALOR = VALOR_PAGO =
 * a parte do valor pago. Quando a parte é menor que o originador (desmembramento ou parcial), um título novo com o
 * restante fica no grupo antigo, junto com os outros títulos dele — a menos que outro título do grupo antigo, agrupado de
 * novo, já esteja pago (bContinue do desktop). Diferente do desktop, a última parte leva a sobra dos centavos.
 */
async function baixarAgrupamento(t, { l, pago, parcial, data, vencimentoRestante }) {
	const tit = l.tit;
	const antigo = Number(tit.agrup_origem);
	const novo = await titulo.proximoGrupo(t);
	await titulo.mudarAgrupOrigem(t, tit.codigo, novo);
	const origs = (await titulo.originadores(t, antigo, { travar: true })).filter((o) => o.codigo !== tit.codigo);
	const continuar = !(await titulo.segundoAgrupamentoPago(t, antigo, tit.codigo));
	// Corrigido pelo índice: o VALOR dos originadores continua na base original (não infla no estorno); o pago é o corrigido
	const fator = indice.fatorOriginal(tit.correcao);
	const valorDoc = tit.correcao ? tit.correcao.original : b.r2(tit.valor);
	const VALOR = parcial ? b.r2(pago * fator) : valorDoc;
	const VALOR_PAGO = parcial ? b.r2(pago) : b.r2(b.r2(tit.valor) - l.desconto + l.juros);
	const pesos = origs.map((o) => Number(o.valor) || 0);
	// Parte de cada originador = valor dele × VALOR / total do grupo; pago, juros e desconto na mesma proporção
	const partes = ratear(VALOR, pesos);
	const pagos = parcial && fator === 1 ? partes : ratear(VALOR_PAGO, pesos);
	const juros = ratear(l.juros, pesos);
	const descontos = ratear(l.desconto, pesos);
	const originadores = [];
	for (const [i, o] of origs.entries()) {
		const antes = { valor: b.r2(o.valor), valor_pago: b.r2(o.valor_pago), data_pagamento: o.data_pagamento, desconto: b.r2(o.desconto), juros: b.r2(o.juros), parcial: o.parcial, agrup_destino: o.agrup_destino };
		await titulo.baixarOriginador(t, o.codigo, { valor: partes[i], valorPago: pagos[i], desconto: descontos[i], juros: juros[i], data, grupo: novo, idInterna: tit.id_interna, valorOriginal: valorDoc });
		let restante = null;
		const sobra = b.r2((Number(o.valor) || 0) - partes[i]);
		if (continuar && sobra > TOL) {
			const codigo = await titulo.inserirRestanteOriginador(t, o.codigo, { valor: sobra, vencimento: b.dataValida(vencimentoRestante) || data, grupo: antigo, idInterna: tit.id_interna });
			restante = { codigo, valor: sobra };
		}
		originadores.push({
			codigo: o.codigo, documento: o.documento, nota: o.chave_mvto, antes, restante,
			depois: { valor: partes[i], valor_pago: pagos[i], data_pagamento: data, desconto: descontos[i], juros: juros[i], parcial: 'S', agrup_destino: novo },
			titulo: { ...o, codigo: o.codigo, chave_mvto: o.chave_mvto },
		});
	}
	return { grupo_antigo: antigo, grupo_novo: novo, originadores, restantes_gerados: continuar };
}

/**
 * Baixa de títulos a receber (POST /baixa_titulos, tipo R). pedido (ver normalizar): { titulos: [{ codigo, desconto?,
 * juros?, multa? }], data, historico, conta (sem caixa), conciliar, antecipar, parcial, troco, formas: { dinheiro,
 * pix: { valor, conta }, cheques: [...], cartoes: [{ cartao, valor, parcelas, vencimento, doc, autorizacao }],
 * credito: { cliente, valor } } }. opcoes: { usuario, permissoes: { '102.17': bool, ... }, transaction, simular }. Com
 * simular, faz tudo e desfaz (as mesmas conferências e recusas, sem gravar nada).
 */
async function baixar(pedidoBruto, { usuario, permissoes = null, transaction = null, simular = false, req = null } = {}) {
	const pedido = normalizar(pedidoBruto);
	const pode = (c) => !permissoes || !!permissoes[c];
	return b.comTravaCodBaixa(() => b.emTransacao(transaction, async (t) => {
		const lidos = await lerTitulos(t, pedido.titulos.map((x) => x.codigo));
		await require('./index').conferirBaixaMultipla({ tipo: 'R', titulos: pedido.titulos }, lidos, t);
		const titulosLidos = [...lidos.values()];
		await indice.corrigir(t, titulosLidos, pedido.data);
		const params = await parametros(t, titulosLidos.map((x) => x.filial));
		const regras = await juros.regras(t, titulosLidos.map((x) => x.tipo_recebimento));
		if (pedido.data !== b.agora().data && !pode('102.24')) throw semPermissao('102.24');
		const linhas = calcularTitulos(pedido, lidos, regras, params, permissoes);
		const total = b.r2(linhas.reduce((s, l) => s + l.devido, 0));
		const f = pedido.formas;
		const sessao = await caixa.abertaDoUsuario(t, usuario, { travar: true });
		if (pedido.legado) {
			if (pedido.legado.especie === 'X' && sessao) f.pix = { valor: total, conta: pedido.legado.contaPix };
			else {
				f.dinheiro = total;
				if (pedido.legado.especie === 'X' && !pedido.conta) pedido.conta = pedido.legado.contaPix;
			}
		}
		const totalCheques = b.r2(f.cheques.reduce((s, c) => s + c.valor, 0));
		const totalCartoes = b.r2(f.cartoes.reduce((s, c) => s + c.valor, 0));
		let usarCredito = f.credito.valor;
		const bruto = totalFormas(f);
		const clientes = [...new Set(titulosLidos.map((x) => Number(x.pessoa)).filter((n) => n > 0))];
		const clienteUnico = clientes.length === 1 ? clientes[0] : 0;
		const primeiro = linhas[0];
		const empresa = params.empresas.get(Number(primeiro.tit.filial)) || {};

		// Valores: o que foi pago (formas − troco), sobra e falta
		if (!(bruto > 0)) throw new b.ErroBaixa(422, 'Informe o valor recebido em pelo menos uma forma (dinheiro, Pix, cheque, cartão ou crédito).');
		const troco = pedido.troco;
		let pago = b.r2(bruto - troco);
		if (troco > 0 && pago < total - TOL) throw new b.ErroBaixa(422, `O troco (R$ ${b.moeda(troco)}) é maior que o valor recebido a mais.`);
		let sobra = b.r2(pago - total);
		if (sobra > TOL && usarCredito > 0) {
			// Como o desktop (cbxCredito): o valor a mais primeiro diminui o crédito usado
			const menos = Math.min(sobra, usarCredito);
			usarCredito = b.r2(usarCredito - menos);
			sobra = b.r2(sobra - menos);
			pago = b.r2(pago - menos);
		}
		const parcial = sobra < -TOL;
		if (parcial) {
			if (linhas.length > 1) throw new b.ErroBaixa(422, `Não é possível fazer baixa parcial de vários títulos: o valor informado (R$ ${b.moeda(pago)}) é menor que o total (R$ ${b.moeda(total)}).`);
			if (!pedido.parcial) {
				throw new b.ErroBaixa(409, `O valor informado (R$ ${b.moeda(pago)}) é menor que o total do título (R$ ${b.moeda(total)}). Confirme a baixa parcial: o restante de R$ ${b.moeda(-sobra)} fica em um título novo.`,
					{ parcial: true, falta: b.r2(-sobra) });
			}
		}
		if (pedido.antecipar && sobra > TOL) throw new b.ErroBaixa(422, `Com "Antecipar", o valor pago vira crédito do cliente: informe o valor a mais (R$ ${b.moeda(sobra)}) como troco.`);
		const gerarCredito = sobra > TOL ? sobra : 0;
		if (gerarCredito > 0) {
			if (!pode('102.37')) throw semPermissao('102.37', `receber a mais e gerar crédito para o cliente (R$ ${b.moeda(gerarCredito)}); informe o valor a mais como troco`);
			if (!clienteUnico) throw new b.ErroBaixa(422, 'Não é possível receber a mais na baixa de títulos de vários clientes: informe o valor a mais como troco.');
		}
		if (pedido.antecipar && !clienteUnico) throw new b.ErroBaixa(422, 'Com "Antecipar", baixe títulos de um só cliente.');
		// Reforma Tributária (chamado 52508): a antecipação a partir do início da nota de débito (parâmetro da empresa)
		// precisa do pedido de venda do cliente, de onde saem os itens da nota de débito
		const exigeNotaDebito = pedido.antecipar && await notaDebito.exige(t, { filial: primeiro.tit.filial, data: pedido.data });
		if (exigeNotaDebito) await notaDebito.conferirPedido(t, { orcamento: pedido.orcamento, cliente: clienteUnico, filial: primeiro.tit.filial });

		// Crédito do cliente (saldo travado na transação)
		let clienteCredito = null;
		if (usarCredito > 0) {
			if (!pode('102.37')) throw semPermissao('102.37');
			const codigoCred = f.credito.cliente || clienteUnico;
			if (!codigoCred) throw new b.ErroBaixa(422, 'Informe o cliente de quem vem o crédito.');
			if (codigoCred !== clienteUnico && !params.credito_outro_cliente) {
				throw new b.ErroBaixa(422, 'Só é permitido usar o crédito do próprio cliente do título (parâmetro do sistema "Usar crédito de outro cliente/fornecedor na baixa").');
			}
			clienteCredito = await credito.ler(t, codigoCred, { travar: true });
			if (!clienteCredito) throw new b.ErroBaixa(422, `Cliente ${codigoCred} do crédito não encontrado.`);
			const disp = credito.disponivel(clienteCredito, { bloqueado: !!empresa.bloq_cred_cli });
			if (usarCredito > disp + TOL) {
				throw new b.ErroBaixa(422, `Crédito superior ao disponível para ${clienteCredito.nome || `o cliente ${clienteCredito.codigo}`}: R$ ${b.moeda(disp)}${empresa.bloq_cred_cli ? ' (a empresa só deixa usar o crédito liberado)' : ''}.`);
			}
		}

		// Destino: caixa aberto do usuário ou a conta informada
		let destino;
		if (sessao) {
			destino = { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome };
		} else {
			if (f.pix.valor > 0) throw new b.ErroBaixa(422, 'Pix só é recebido com o caixa aberto (Financeiro > Movimento de caixa/balcão), como no MaestriaTech desktop. Sem caixa, informe o valor como dinheiro na conta que recebeu o Pix.');
			if (!pedido.conta) throw new b.ErroBaixa(422, 'Abra o caixa (Financeiro > Movimento de caixa/balcão) ou informe a conta em que a baixa será lançada.');
			const c = await conta.dados(t, pedido.conta);
			if (!c) throw new b.ErroBaixa(422, `Conta movimento ${pedido.conta} não encontrada.`);
			if (c.tipo === 'C') throw new b.ErroBaixa(422, `A conta ${c.nome} é um caixa: abra o caixa no Movimento de caixa para baixar por ele.`);
			destino = { tipo: 'conta', conta: c.codigo, conta_nome: c.nome };
		}
		let pix = null;
		if (f.pix.valor > 0) pix = await conferirContaPix(t, f.pix.conta);
		if (troco > 0 && sessao) {
			const saldo = await caixa.saldosDaSessao(t, sessao.id);
			if (b.r2(saldo.dinheiro + f.dinheiro) < troco - TOL) throw new b.ErroBaixa(422, `Saldo em dinheiro insuficiente no caixa para o troco (R$ ${b.moeda(saldo.dinheiro + f.dinheiro)} com o dinheiro desta baixa).`);
		}

		// Cheques: repetidos no cadastro de cheques (EntrCheques do desktop)
		if (f.cheques.length) {
			const repetidos = await cheque.jaCadastrados(t, f.cheques);
			if (repetidos.length) {
				throw new b.ErroBaixa(409, `Já existe cheque cadastrado com esses dados: ${repetidos.map((c) => `conta ${c.conta}, cheque ${c.numero}, R$ ${b.moeda(c.valor)}, vencimento ${b.dataBr(c.vencimento)}`).join('; ')}.`, { cheques_repetidos: repetidos });
			}
		}
		// Cartões: cadastro ativo, DOC obrigatório (empresa) ou exigido pela integração XKEY Conciliação
		const cartoes = [];
		for (const [i, c] of f.cartoes.entries()) {
			const cad = await cartao.ler(t, c.cartao);
			if (!cad || String(cad.ativo).toUpperCase() === 'N') throw new b.ErroBaixa(422, `Cartão ${i + 1}: cartão ${c.cartao} não encontrado ou inativo.`);
			const emp = params.empresas.get(Number(cad.filial)) || (await parametros(t, [cad.filial])).empresas.get(Number(cad.filial)) || {};
			const integrar = String(cad.integrar_conciliadora).toUpperCase() === 'S' && (await cartao.integracaoAtiva(t, cad.filial));
			if (!c.doc && (emp.doc_obrigatorio || integrar)) throw new b.ErroBaixa(422, `Cartão ${i + 1} (${cad.nome}): informe o DOC${integrar ? ' (exigido pela integração MaestriaTech Conciliação)' : ''}.`);
			cartoes.push({ ...c, cad, integrar, recebiveis: cartao.parcelas(cad, { valor: c.valor, quantidade: c.parcelas, vencimento: c.vencimento, data: pedido.data }) });
		}
		// Comissão "pela conciliação do cartão" (ACC) com cheque ou cartão: o desktop divide a comissão por recebível
		if (params.liberacao_comissao === 'ACC' && params.tipo_comissao === 'P' && (totalCheques > 0 || totalCartoes > 0)) {
			const [c] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PRI()}.comis_pgto WHERE COD_REC IN (:codigos)`, { codigos: [...lidos.keys()] }, t);
			if (Number(c && c.qtd) > 0) throw new b.ErroBaixa(409, 'Com a comissão liberada pela conciliação do cartão, a baixa com cheque ou cartão de título com comissão ainda é feita no MaestriaTech desktop (que divide a comissão por cheque e por parcela do cartão).');
		}

		const codBaixa = await b.proximoCodigoBaixa(t);
		const pesos = linhas.map((l) => (parcial ? pago : l.devido));
		const partes = {
			D: ratear(f.dinheiro, pesos), X: ratear(f.pix.valor, pesos), R: ratear(totalCheques, pesos), C: ratear(totalCartoes, pesos),
		};
		const docs = linhas.map((l) => l.tit.documento || l.tit.codigo).join(', ');
		const nomeCliente = (tit) => `${tit.pessoa}-${tit.cliente_nome || ''}`;
		const historicoBase = (l, valor) => {
			const base = `Baixa do Recebimento - Documento: ${l.tit.documento || l.tit.codigo}; Valor: ${b.moeda(valor)}; Cliente: ${nomeCliente(l.tit)}${l.regra.nome ? `, Tip.Rec: ${l.regra.nome}` : ''}`;
			return pedido.historico ? `${base}. ${pedido.historico}` : base;
		};
		const refDocs = linhas.length === 1 ? `ref. a baixa do documento ${docs}` : `ref. as baixas dos documentos: ${docs}`;
		const feitos = [];
		const movConta = String(primeiro.regra.movimento_conta || 'S').toUpperCase() !== 'N';
		const conciliacao = pedido.conciliar ? pedido.data : '';

		// Títulos: parcial (divide o título) e a baixa
		for (const [i, l] of linhas.entries()) {
			const valorPago = parcial ? pago : l.devido;
			const antes = { data_pagamento: l.tit.data_pagamento, valor_pago: b.r2(l.tit.valor_pago), desconto: b.r2(l.tit.desconto), juros: b.r2(l.tit.juros), multa: b.r2(l.tit.multa), caixa: Number(l.tit.cod_caixa) || '', valor: l.tit.correcao ? l.tit.correcao.original : b.r2(l.tit.valor) };
			let divisao = null;
			if (parcial) {
				divisao = await titulo.dividirParcial(t, 'R', { ...l.tit, desconto: l.desconto, juros: l.juros, multa: l.multa }, {
					pago, vencimentoRestante: params.atual_data_receb ? pedido.data : l.tit.vencimento, agrupado: Number(l.tit.agrup_origem) > 0,
					fatorRestante: params.atual_data_receb ? 1 : indice.fatorOriginal(l.tit.correcao),
				});
			}
			await titulo.gravarBaixa(t, 'R', l.tit.codigo, {
				data: pedido.data, valorPago, desconto: l.desconto, juros: l.juros, multa: l.multa, codCaixa: sessao ? sessao.id : 0,
				extras: { RECEBIMENTO_ANTECIPADO: pedido.antecipar ? 'S' : 'N', CLIENTE_CREDITO_ID: (clienteCredito && clienteCredito.codigo) || Number(l.tit.pessoa) || 0, CARTORIO: 0, CAUCAO: 0, INADIMPLENCIA: 0, VALOR_ORIGINAL: b.r2(l.tit.valor) },
			});
			let corrigido = null;
			if (l.tit.correcao) {
				corrigido = await indice.gravar(t, l.tit.codigo, l.tit.correcao, divisao ? divisao.valor_original : l.tit.correcao.corrigido);
				await rateioTitulo.recalcular(t, 'R', l.tit.codigo);
			}
			const agrupamento = Number(l.tit.agrup_origem) > 0
				? await baixarAgrupamento(t, { l, pago, parcial, data: pedido.data, vencimentoRestante: params.atual_data_receb ? pedido.data : l.tit.vencimento })
				: null;
			feitos.push({
				codigo: l.tit.codigo, documento: l.tit.documento, valor_pago: valorPago, parcial: divisao, agrupamento, lancamentos_caixa: [], lancamentos_conta: [], antes,
				depois: { data_pagamento: pedido.data, valor_pago: valorPago, desconto: l.desconto, juros: l.juros, multa: l.multa, caixa: sessao ? sessao.id : '', ...(divisao ? { valor: divisao.valor_original } : {}), ...(corrigido || {}) },
				correcao: l.tit.correcao ? { indice: l.tit.correcao.nome, forma: l.tit.correcao.forma, original: l.tit.correcao.original, corrigido: l.tit.correcao.corrigido, meses: l.tit.correcao.meses.length } : null,
				formas: { dinheiro: partes.D[i], pix: partes.X[i], cheques: partes.R[i], cartoes: partes.C[i] },
			});
		}

		if (sessao) {
			// Caixa: um lançamento por título e espécie (Lanca_Caixa + Gravar_Caixas_Mvtos)
			for (const [i, l] of linhas.entries()) {
				const feito = feitos[i];
				const hist = historicoBase(l, feito.valor_pago);
				const noCaixa = async (tipo, especie, valor, historico, contaPixId = 0) => {
					const mc = await caixa.lancar(t, { sessao: sessao.id, tipo, especie, valor, historico, contaPix: contaPixId });
					if (mc) { await titulo.vincularCaixa(t, { tipo: 'R', titulo: l.tit.codigo, lancamento: mc, codBaixa }); feito.lancamentos_caixa.push(mc); }
					return mc;
				};
				await noCaixa('C', 'D', partes.D[i], f.pix.valor > 0 ? `${hist} pago c/PIX` : hist);
				if (partes.X[i] > 0) {
					await noCaixa('C', 'X', partes.X[i], `PIX Documento ${l.tit.documento || l.tit.codigo}`, pix.codigo);
					const mv = await conta.lancar(t, {
						conta: pix.codigo, tipo: 'C', valor: partes.X[i], plano: l.tit.plano, centro: l.tit.centro, data: pedido.data,
						historico: `PIX Transferência do caixa: ${sessao.id}-${sessao.caixa_nome} p/ a conta cod.: ${pix.codigo}-${pix.nome}`,
					});
					await titulo.vincularConta(t, { tipo: 'R', titulo: l.tit.codigo, lancamento: mv, codBaixa, rateio: partes.X[i] });
					feito.lancamentos_conta.push(mv);
				}
				await noCaixa('C', 'R', partes.R[i], `Cheques do cliente ${nomeCliente(l.tit)} ${refDocs}`);
				await noCaixa('C', 'C', partes.C[i], `Cartões do cliente ${nomeCliente(l.tit)} ${refDocs}`);
			}
			const ligarTodos = async (mc) => {
				for (const [i, l] of linhas.entries()) {
					await titulo.vincularCaixa(t, { tipo: 'R', titulo: l.tit.codigo, lancamento: mc, codBaixa });
					feitos[i].lancamentos_caixa.push(mc);
				}
			};
			if (usarCredito > 0) {
				const mc = await caixa.lancar(t, { sessao: sessao.id, tipo: 'D', especie: 'T', valor: usarCredito, historico: `Crédito utilizado do cliente ${clienteCredito.codigo}-${clienteCredito.nome || ''} ${refDocs}` });
				await ligarTodos(mc);
			}
			if (gerarCredito > 0) {
				const mc = await caixa.lancar(t, { sessao: sessao.id, tipo: 'C', especie: 'T', valor: gerarCredito, historico: `Crédito do cliente ${nomeCliente(primeiro.tit)} ${refDocs}` });
				await titulo.vincularCaixa(t, { tipo: 'R', titulo: primeiro.tit.codigo, lancamento: mc, codBaixa });
				feitos[0].lancamentos_caixa.push(mc);
			}
			if (troco > 0) {
				const mc = await caixa.lancar(t, { sessao: sessao.id, tipo: 'D', especie: 'S', valor: troco, historico: `TROCO referente a baixa: ${docs}` });
				await titulo.vincularCaixa(t, { tipo: 'R', titulo: primeiro.tit.codigo, lancamento: mc, codBaixa });
				feitos[0].lancamentos_caixa.push(mc);
			}
		} else if (movConta) {
			// Conta: dinheiro por título (juros, multa/acréscimo e desconto à parte quando o tipo de recebimento tem plano)
			for (const [i, l] of linhas.entries()) {
				const feito = feitos[i];
				const parte = partes.D[i];
				if (!(parte > 0)) continue;
				const extrasMv = { ID_PROJETO: l.tit.projeto || null, ID_ATIVIDADE: l.tit.atividade || null };
				const r = l.regra;
				const separados = [];
				if (l.juros > 0 && Number(r.plano_juros) > 0) separados.push({ tipo: 'C', valor: l.juros, plano: r.plano_juros, centro: r.centro_juros, historico: `LANÇAMENTO DE JUROS NA BAIXA DO DOCUMENTO, Tip.Receb: ${r.nome || ''}` });
				if (l.multa + l.acrescimo > 0 && Number(r.plano_multa) > 0) separados.push({ tipo: 'C', valor: b.r2(l.multa + l.acrescimo), plano: r.plano_multa, centro: r.centro_multa, historico: `LANÇAMENTO DE MULTAS E ACRESCIMOS NA BAIXA DO DOCUMENTO, Tip.Receb: ${r.nome || ''}` });
				if (l.desconto > 0 && Number(r.plano_desconto) > 0) separados.push({ tipo: 'D', valor: l.desconto, plano: r.plano_desconto, centro: r.centro_desconto, historico: `LANÇAMENTO DE DESCONTOS NA BAIXA DO DOCUMENTO, Tip.Receb: ${r.nome || ''}` });
				let principal = b.r2(parte - separados.reduce((s, x) => s + (x.tipo === 'C' ? x.valor : -x.valor), 0));
				const usados = principal > 0 ? separados : [];
				if (!usados.length) principal = parte;
				for (const x of usados) {
					const mv = await conta.lancar(t, { conta: destino.conta, tipo: x.tipo, valor: x.valor, plano: x.plano, centro: x.centro, data: pedido.data, conciliacao, historico: x.historico, extras: extrasMv });
					await titulo.vincularConta(t, { tipo: 'R', titulo: l.tit.codigo, lancamento: mv, codBaixa });
					feito.lancamentos_conta.push(mv);
				}
				const mv = await conta.lancar(t, { conta: destino.conta, tipo: 'C', valor: principal, plano: l.tit.plano, centro: l.tit.centro, data: pedido.data, conciliacao, historico: historicoBase(l, feito.valor_pago), extras: extrasMv });
				await titulo.vincularConta(t, { tipo: 'R', titulo: l.tit.codigo, lancamento: mv, codBaixa, rateio: principal });
				feito.lancamentos_conta.push(mv);
			}
			if (troco > 0) {
				const mv = await conta.lancar(t, { conta: destino.conta, tipo: 'D', valor: troco, plano: primeiro.tit.plano, centro: primeiro.tit.centro, data: pedido.data, conciliacao, historico: `TROCO Referente à baixa: ${docs}` });
				await titulo.vincularConta(t, { tipo: 'R', titulo: primeiro.tit.codigo, lancamento: mv, codBaixa });
				feitos[0].lancamentos_conta.push(mv);
			}
		}

		// Crédito do cliente: uso (débito do cliente do crédito) e sobra (crédito do cliente do título)
		const creditos = [];
		const ligarCredito = async (id) => {
			for (const l of linhas) await credito.vincular(t, { destino: sessao ? 'caixa' : 'conta', titulo: l.tit.codigo, credito: id, codBaixa });
		};
		if (usarCredito > 0) {
			const id = await credito.lancar(t, { cliente: clienteCredito.codigo, tipo: 'D', valor: usarCredito, data: pedido.data, orcamento: pedido.orcamento,
				historico: `Crédito usado para baixa ${linhas.length === 1 ? 'do documento' : 'dos documentos'} ${docs}, Valor ${b.moeda(usarCredito)}, Cliente ${clienteCredito.codigo}-${clienteCredito.nome || ''}` });
			await ligarCredito(id);
			creditos.push({ id, cliente: clienteCredito.codigo, tipo: 'D', valor: usarCredito });
		}
		if (gerarCredito > 0) {
			const id = await credito.lancar(t, { cliente: clienteUnico, tipo: 'C', valor: gerarCredito, data: pedido.data, orcamento: pedido.orcamento,
				historico: `Crédito restante da baixa ${linhas.length === 1 ? 'do documento' : 'dos documentos'} ${docs}, Valor ${b.moeda(total)}, Cliente ${nomeCliente(primeiro.tit)}` });
			await ligarCredito(id);
			creditos.push({ id, cliente: clienteUnico, tipo: 'C', valor: gerarCredito });
		}

		// Cheques recebidos: em carteira (conta) ou bloqueados no caixa
		const chequesGravados = [];
		for (const c of f.cheques) {
			const historico = linhas.length === 1 ? `Cheque cadastrado na baixa do documento N.º ${docs} do cliente ${nomeCliente(primeiro.tit)}`
				: clienteUnico ? `Cheque cadastrado na baixa dos documentos: ${docs} do cliente ${nomeCliente(primeiro.tit)}` : `Cheque cadastrado na baixa dos documentos: ${docs}`;
			const id = await cheque.inserir(t, c, { cliente: clienteUnico, sessao: sessao ? sessao.id : 0, conta: destino.conta, data: pedido.data, historico });
			for (const l of linhas) await cheque.vincular(t, { titulo: l.tit.codigo, cheque: id, codBaixa });
			chequesGravados.push({ id, numero: c.numero, valor: c.valor });
		}

		// Cartões: recebíveis (cartao_mvtos) ligados aos títulos e pendência da XKEY Conciliação
		const recebiveis = [];
		let integrar = false;
		for (const c of cartoes) {
			const historico = linhas.length === 1 ? `Cartão cadastrado na baixa do documento N.º ${docs} do cliente ${nomeCliente(primeiro.tit)}`
				: clienteUnico ? `Cartão cadastrado na baixa dos documentos: ${docs} do cliente ${nomeCliente(primeiro.tit)}` : `Cartão cadastrado na baixa dos documentos: ${docs}`;
			for (const p of c.recebiveis) {
				const id = await cartao.inserir(t, c.cad, p, { data: pedido.data, doc: c.doc, autorizacao: c.autorizacao, historico });
				for (const l of linhas) await cartao.vincular(t, { titulo: l.tit.codigo, mvto: id });
				recebiveis.push({ id, cartao: c.cad.nome, parcela: p.parcela, bruto: p.bruto, liquido: p.liquido, data_credito: p.vencimento });
			}
			if (c.integrar) integrar = true;
		}
		if (integrar) for (const l of linhas) await cartao.pendenciaConciliadora(t, l.tit.codigo);

		// Antecipar: o valor pago vira crédito do cliente (não fica ligado à baixa, como o desktop)
		if (pedido.antecipar) {
			const id = await credito.lancar(t, { cliente: clienteUnico, tipo: 'C', valor: pago, data: pedido.data, orcamento: pedido.orcamento,
				historico: `Crédito gerado pela baixa do documento ${docs}, Valor ${b.moeda(pago)}, Cliente ${nomeCliente(primeiro.tit)} - Tipo Recebimento ${primeiro.regra.nome || ''} Hist ${pedido.historico}` });
			const nd = exigeNotaDebito ? await notaDebito.antecipacao(t, {
				filial: primeiro.tit.filial, cliente: clienteUnico, orcamento: pedido.orcamento, credClieId: id, ctReceb: primeiro.tit.codigo, data: pedido.data, valor: pago, usuario, req,
			}) : null;
			creditos.push({ id, cliente: clienteUnico, tipo: 'C', valor: pago, antecipado: true, ...(nd ? { nota_debito: { id: nd.id, prazo: nd.prazo } } : {}) });
		}

		// Agrupamento: os originadores ficam ligados aos mesmos lançamentos, cheques, cartões e créditos (como o desktop)
		for (const f2 of feitos.filter((x) => x.agrupamento)) await titulo.vincularOriginadores(t, { titulo: f2.codigo, grupo: f2.agrupamento.grupo_novo, codBaixa });

		// Comissão (baixa total): com cheque e liberação "ao compensar", fica para a compensação. Título gerado por
		// agrupamento: a comissão é dos faturamentos de origem (originadores)
		for (const [i, l] of linhas.entries()) {
			if (parcial) continue;
			if (feitos[i].agrupamento) {
				feitos[i].comissao = [];
				for (const o of feitos[i].agrupamento.originadores) feitos[i].comissao.push(await comissao.liberarNaBaixa(t, o.titulo, { comCheque: totalCheques > 0 }));
			} else feitos[i].comissao = await comissao.liberarNaBaixa(t, l.tit, { comCheque: totalCheques > 0 });
		}
		if (sessao) destino.saldos = await caixa.gravarSaldos(t, sessao.id);
		if (simular) throw new Simulacao();
		return {
			cod_baixa: codBaixa, data: pedido.data, destino, total, pago, troco, credito_gerado: gerarCredito, credito_usado: usarCredito, parcial,
			formas: { dinheiro: f.dinheiro, pix: f.pix.valor, cheques: totalCheques, cartoes: totalCartoes, credito: usarCredito },
			titulos: feitos, creditos, cheques: chequesGravados, recebiveis, sem_movimento_conta: !sessao && !movConta,
		};
	})).catch((e) => { if (e instanceof Simulacao) return null; throw e; });
}

/**
 * Baixa pela liquidação informada pelo banco (cobrança registrada: movimentações, webhook ou retorno), na transação de
 * quem chama, como a baixa sem caixa: o valor recebido entra na conta do convênio, com juros, multa e desconto
 * separados pelos planos do tipo de recebimento, parcial/agrupamento/comissão pelas regras de sempre.
 * Os valores são os do banco: mora como juros; o que o banco recebeu a mais sem explicar vira multa e o que recebeu a
 * menos vira desconto (o boleto não aceita pagamento parcial; quem decide abatimento é o banco). Sem conferência de
 * permissões (rotina do sistema). Devolve null quando o título já está baixado (idempotente). Título com índice financeiro:
 * baixado pelo valor corrigido até a data; `diferenca_indice` traz o que o banco recebeu a mais ou a menos que o corrigido.
 */
/** Pedido de baixa a partir dos valores do banco (puro: testado em test/financeiro/cobranca_bancaria.test.js). */
function pedidoDoBanco(tit, { titulo: codigo, data, valorPago, juros: jurosBanco = 0, desconto: descontoBanco = 0, conta: contaId, historico = '' }) {
	const pago = b.r2(valorPago);
	if (!(pago > 0)) throw new b.ErroBaixa(422, 'O banco não informou o valor recebido.');
	const base = b.r2((Number(tit.valor) || 0) + (Number(tit.acrescimo) || 0));
	const j = b.r2(Math.max(0, jurosBanco));
	let desconto = b.r2(Math.max(0, descontoBanco));
	let multa = 0;
	const diferenca = b.r2(pago - (base - desconto + j));
	if (diferenca > TOL) multa = diferenca;
	else if (diferenca < -TOL) desconto = b.r2(desconto - diferenca);
	return {
		titulos: [{ codigo: Number(codigo), juros: j, multa, desconto }], data, conta: contaId,
		formas: { dinheiro: pago }, historico: String(historico || '').slice(0, 500),
	};
}

async function baixarPeloBanco(t, dados) {
	const tit = await titulo.ler(t, 'R', Number(dados.titulo), { travar: true });
	if (!tit) throw new b.ErroBaixa(404, `O título a receber ${dados.titulo} não foi encontrado.`);
	if (tit.baixado) return null;
	await indice.corrigir(t, [tit], b.dataValida(dados.data) || b.agora().data);
	const r = await baixar(pedidoDoBanco(tit, dados), { usuario: 0, permissoes: null, transaction: t });
	if (!tit.correcao || !r) return r;
	const esperado = b.r2(tit.valor + (Number(tit.acrescimo) || 0) - Math.max(0, Number(dados.desconto) || 0) + Math.max(0, Number(dados.juros) || 0));
	return { ...r, diferenca_indice: { original: tit.correcao.original, corrigido: tit.correcao.corrigido, diferenca: b.r2(b.r2(dados.valorPago) - esperado) } };
}

// ------------------------------------------------------------------------------------------------ estorno

/** Títulos baixados juntos com este: mesmo COD_BAIXA (R) nos vínculos e cartões em comum. */
async function grupoDaBaixa(t, codigo) {
	const tabelas = ['caixas_mvtos', 'contas_mvtos', 'contas_cheques', 'contas_cred', 'caixas_cred'];
	const [r] = await b.consultar(`SELECT GREATEST(${tabelas.map((x) => `IFNULL((SELECT MAX(COD_BAIXA) FROM ${b.FIN()}.${x} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB = :c), 0)`).join(', ')}) AS cod`,
		{ c: Number(codigo) }, t);
	const codBaixa = Number(r && r.cod) || 0;
	const grupo = new Set([Number(codigo)]);
	if (codBaixa > 0) {
		const linhas = await b.consultar(tabelas.map((x) => `SELECT CT_PAGAR_RECEB AS c FROM ${b.FIN()}.${x} WHERE PAGAR_RECEB = 'R' AND COD_BAIXA = :cod`).join(' UNION '), { cod: codBaixa }, t);
		linhas.forEach((l) => grupo.add(Number(l.c)));
	}
	// Cartões em comum (contas_cartoes não tem COD_BAIXA)
	for (let volta = 0; volta < 3; volta++) {
		const antes = grupo.size;
		const linhas = await b.consultar(`SELECT DISTINCT X2.CT_RECEB AS c FROM ${b.FIN()}.contas_cartoes X1 JOIN ${b.FIN()}.contas_cartoes X2 ON X2.CARTAO = X1.CARTAO
			WHERE X1.CT_RECEB IN (:lista)`, { lista: [...grupo] }, t);
		linhas.forEach((l) => grupo.add(Number(l.c)));
		if (grupo.size === antes) break;
	}
	return { codBaixa, codigos: [...grupo].sort((p, q) => p - q) };
}

/**
 * Estorno da baixa de um título a receber (e dos títulos baixados junto com ele). Com `simular`, só confere e devolve
 * o que seria desfeito (para a tela confirmar e o controller conferir o acesso a cada título).
 */
async function estornar(pedido, opcoes = {}) {
	// Mesma trava da baixa (saldos do caixa e do crédito regravados sem que estornos simultâneos se vejam); a prévia
	// (simular) não grava e quem passa a transação já ordena as gravações
	return opcoes.transaction || opcoes.simular ? estornarNaTransacao(pedido, opcoes) : b.comTravaCodBaixa(() => estornarNaTransacao(pedido, opcoes));
}

async function estornarNaTransacao({ codigo }, { simular = false, transaction = null, req = null } = {}) {
	return b.emTransacao(transaction, async (t) => {
		const base = await titulo.ler(t, 'R', codigo, { travar: !simular });
		if (!base) throw new b.ErroBaixa(404, `Título a receber ${codigo} não encontrado.`);
		const identDe = (x) => `O título a receber ${x.codigo}${x.documento ? ` (doc. ${x.documento})` : ''}`;
		if (!base.baixado) throw new b.ErroBaixa(409, `${identDe(base)} não está baixado.`);
		if (Number(base.agrup_destino) > 0) {
			// Originador de agrupamento: o desktop também não estorna direto (u_consultaReceber.pas, popEstornarBaixaClick)
			const [gerado] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento FROM ${b.FIN()}.ct_receb WHERE AGRUP_ORIGEM = :g ORDER BY CODIGO LIMIT 1`, { g: Number(base.agrup_destino) }, t);
			throw new b.ErroBaixa(409, `${identDe(base)} foi agrupado ou desmembrado: estorne a baixa do título gerado pelo agrupamento${gerado ? ` (título ${gerado.codigo}${gerado.documento ? `, doc. ${gerado.documento}` : ''})` : ''}, que desfaz também a dos títulos originais.`);
		}
		const { codBaixa, codigos } = await grupoDaBaixa(t, base.codigo);
		const titulos = [];
		for (const c of codigos) {
			const x = c === base.codigo ? base : await titulo.ler(t, 'R', c, { travar: !simular });
			// Originadores entram pelo título gerado (ficam ligados com o mesmo COD_BAIXA)
			if (x && !(Number(x.agrup_destino) > 0)) titulos.push(x);
		}
		const originaisPorTitulo = new Map();
		for (const x of titulos.filter((y) => Number(y.agrup_origem) > 0)) {
			originaisPorTitulo.set(x.codigo, (await titulo.originadores(t, x.agrup_origem, { travar: !simular })).filter((o) => o.codigo !== x.codigo));
		}
		const originais = [...originaisPorTitulo.values()].flat();
		const ext = await extras(t, titulos.map((x) => x.codigo));
		titulos.forEach((x) => Object.assign(x, ext.get(Number(x.codigo)) || {}));
		const erros = [];
		for (const x of titulos) {
			if (!x.baixado) erros.push(`${identDe(x)}, baixado junto, não está baixado.`);
		}
		if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });

		// Vínculos dos títulos e dos originadores (o desktop exclui os vínculos pelos lançamentos, cheques, cartões e créditos)
		const lista = [...titulos.map((x) => x.codigo), ...originais.map((o) => o.codigo)];
		const vCaixa = (await Promise.all(lista.map((c) => titulo.vinculosCaixa(t, 'R', c)))).flat();
		const vConta = (await Promise.all(lista.map((c) => titulo.vinculosConta(t, 'R', c)))).flat();
		const vCheques = await cheque.vinculos(t, lista);
		const vCartoes = await cartao.vinculos(t, lista);
		const vCreditos = await credito.vinculos(t, lista);

		const sessoes = [...new Set(vCaixa.map((v) => Number(v.sessao)).filter((s) => s > 0))];
		for (const s of sessoes) {
			const sessao = await caixa.ler(t, s, { travar: !simular });
			if (sessao && sessao.situacao === 'E') erros.push(`A baixa entrou no caixa ${s} (${sessao.caixa_nome}), que já foi encerrado: estorne o encerramento no Resumo de caixa antes.`);
		}
		const lancamentosConta = [...new Set(vConta.map((v) => Number(v.lancamento)))];
		for (const id of lancamentosConta) {
			const mv = await conta.ler(t, id);
			if (mv && mv.conciliado === 'S') erros.push(`O lançamento ${mv.id} da baixa está conciliado em ${b.dataBr(mv.data_conciliacao)}: desconcilie antes de estornar.`);
		}
		const chequesFora = vCheques.filter((c) => c.situacao && !['C', 'X'].includes(String(c.situacao).toUpperCase()));
		if (chequesFora.length) {
			erros.push(`Os cheques recebidos tiveram a situação alterada (${[...new Map(chequesFora.map((c) => [c.cheque, c])).values()].map((c) => `cheque ${c.numero}, R$ ${b.moeda(c.valor)}: ${cheque.SITUACOES[c.situacao] || c.situacao}`).join('; ')}). Desfaça o depósito/repasse no MaestriaTech desktop antes.`);
		}
		const cartoesFora = vCartoes.filter((c) => String(c.baixado).toUpperCase() !== 'N' || Number(c.antecipacao) !== 0);
		if (cartoesFora.length) {
			erros.push(`Os cartões recebidos já foram conciliados ou antecipados (${[...new Map(cartoesFora.map((c) => [c.mvto, c])).values()].map((c) => `conta ${c.conta}, cartão ${c.cartao}, R$ ${b.moeda(c.valor)}, crédito em ${b.dataBr(c.data_credito)}`).join('; ')}). Desfaça a conciliação do cartão antes.`);
		}
		// Pagamentos do rateio de crédito no banco (e do split do desktop) já baixados: estornados antes, como no desktop
		// (FuncoesFinanceiro.isRecebimentoUtilizadoSPLIT). Lido aqui para não criar ciclo entre os serviços.
		const rateados = await require('../cobranca_bancaria/rateio').pagamentosBaixados(t, lista);
		if (rateados.length) {
			erros.push(`O pagamento foi dividido com fornecedores (rateio no banco ou split) e os títulos a pagar dessa divisão estão baixados (${rateados.map((p) => `título ${p.codigo}${p.documento ? ` doc. ${p.documento}` : ''}, R$ ${b.moeda(p.valor)}`).join('; ')}): estorne-os em Pagamentos antes.`);
		}
		// Crédito: o saldo do cliente não pode ficar negativo ao tirar o crédito gerado (já usado em outra venda/baixa)
		const lancsCredito = [...new Map(vCreditos.filter((v) => Number(v.credito) > 0).map((v) => [Number(v.credito), v])).values()];
		const efeito = new Map();
		for (const v of lancsCredito) {
			const k = Number(v.cliente) || 0;
			efeito.set(k, b.r2((efeito.get(k) || 0) + (String(v.tipo).toUpperCase() === 'C' ? -Number(v.valor) : Number(v.valor))));
		}
		const antecipados = titulos.filter((x) => String(x.antecipado || '').toUpperCase() === 'S');
		for (const x of antecipados) efeito.set(Number(x.pessoa), b.r2((efeito.get(Number(x.pessoa)) || 0) - (Number(x.valor_pago) || 0)));
		for (const [cliente, delta] of efeito) {
			if (!(cliente > 0) || delta >= 0) continue;
			const c = await credito.ler(t, cliente, { travar: !simular });
			if (c && b.r2(c.credito + delta) < -TOL) {
				erros.push(`O crédito gerado nesta baixa para ${c.nome || `o cliente ${cliente}`} (R$ ${b.moeda(-delta)}) já foi usado: o saldo atual é R$ ${b.moeda(c.credito)}. Estorne antes o que usou o crédito.`);
			}
		}
		// Nota de débito da antecipação: emitida bloqueia o estorno; pendente ou dispensada é cancelada junto
		const nd = antecipados.length ? await notaDebito.aoEstornarTitulos(t, titulos.map((x) => x.codigo), { simular, req }) : { erros: [] };
		erros.push(...nd.erros);
		// Lote contábil da baixa: encerrado bloqueia o estorno; aberto sai junto (lote_contabil.js)
		let lotesContabeis = [];
		try {
			lotesContabeis = await contabil.conferirNoEstorno(t, identDe(base), [codBaixa, ...vCaixa.map((v) => v.cod_baixa), ...vConta.map((v) => v.cod_baixa)], titulos.map((x) => x.codigo));
		} catch (e) {
			if (!(e instanceof b.ErroBaixa)) throw e;
			erros.push(e.message);
		}
		if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });

		const resumo = {
			cod_baixa: codBaixa,
			titulos: titulos.map((x) => ({ codigo: x.codigo, documento: x.documento, cliente: x.pessoa, cliente_nome: x.cliente_nome || '', filial: x.filial, valor_pago: b.r2(x.valor_pago), vendedor: x.vendedor, chave_mvto: x.chave_mvto })),
			sessoes,
			cheques: [...new Map(vCheques.map((c) => [c.cheque, { codigo: c.cheque, numero: c.numero, valor: b.r2(c.valor) }])).values()],
			cartoes: [...new Map(vCartoes.map((c) => [c.mvto, { codigo: c.mvto, conta: c.conta, cartao: c.cartao, valor: b.r2(c.valor), data_credito: c.data_credito }])).values()],
			creditos: lancsCredito.map((v) => ({ codigo: Number(v.credito), cliente: v.cliente, tipo: v.tipo, valor: b.r2(v.valor) })),
			antecipados: antecipados.map((x) => x.codigo),
			originadores: originais.map((o) => ({ codigo: o.codigo, documento: o.documento, valor: b.r2(o.valor), valor_pago: b.r2(o.valor_pago), nota: o.chave_mvto })),
			lotes_contabeis: lotesContabeis.map((l) => ({ id: l.id, total: b.r2(l.total) })),
		};
		if (simular) return resumo;

		// Desfaz: lote contábil, caixa, conta, cheques, cartões, créditos e o título
		await contabil.excluirNoEstorno(t, lotesContabeis);
		const desfeitos = { caixa: [], conta: [] };
		for (const v of vCaixa) await titulo.desvincularCaixa(t, v.id);
		for (const lanc of [...new Set(vCaixa.map((v) => Number(v.lancamento)))]) {
			if ((await titulo.outrosUsos(t, 'caixa', lanc, 0)) === 0) { await caixa.excluirLancamento(t, lanc); desfeitos.caixa.push(lanc); }
		}
		for (const v of vConta) await titulo.desvincularConta(t, v.id);
		for (const lanc of lancamentosConta) {
			if ((await titulo.outrosUsos(t, 'conta', lanc, 0)) === 0) {
				const mv = await conta.excluir(t, lanc);
				if (mv) desfeitos.conta.push(mv.id);
			} else {
				// Lançamento que continua (de outros títulos): sai só o rateio dos títulos estornados
				for (const c of lista) await require('../rateio').excluirMovimentoTitulo(t, { tipo: 'R', titulo: c, lancamento: lanc });
			}
		}
		await cheque.excluir(t, { vinculosIds: vCheques.map((c) => c.id), cheques: vCheques.map((c) => c.cheque) });
		await cartao.excluir(t, { mvtos: vCartoes.map((c) => c.mvto) });
		await credito.excluir(t, { vinculosIds: vCreditos, lancamentos: lancsCredito.map((v) => v.credito) });
		for (const v of lancsCredito) await credito.reverter(t, { cliente: v.cliente, tipo: String(v.tipo).toUpperCase(), valor: v.valor });
		// Antecipado: como o desktop, um débito "Estorno de crédito" (aqui com o valor pago, o mesmo creditado na baixa)
		for (const x of antecipados) {
			await credito.lancar(t, { cliente: x.pessoa, tipo: 'D', valor: x.valor_pago, data: x.data_pagamento || b.agora().data, historico: `Estorno de crédito - Data : ${b.dataBr(b.agora().data)}` });
		}
		// Títulos e originadores voltam a ficar em aberto como no desktop (valor pago, data, desconto, juros e caixa zerados);
		// os originadores continuam no grupo do título gerado
		const feitos = [];
		const semCorrecao = await indice.valoresOriginais(t, titulos.map((x) => x.codigo));
		for (const x of titulos) {
			const original = semCorrecao.get(Number(x.codigo));
			await titulo.limparBaixaReceber(t, { codigos: [x.codigo], grupo: Number(x.agrup_origem) > 0 ? x.agrup_origem : 0 });
			if (original !== undefined) await rateioTitulo.recalcular(t, 'R', x.codigo);
			const orig = originaisPorTitulo.get(x.codigo) || [];
			let comissaoEstorno;
			if (orig.length) {
				comissaoEstorno = [];
				for (const o of orig) comissaoEstorno.push(await comissao.bloquearNoEstorno(t, o));
			} else comissaoEstorno = await comissao.bloquearNoEstorno(t, x);
			feitos.push({
				codigo: x.codigo, documento: x.documento, comissao: comissaoEstorno,
				antes: { data_pagamento: x.data_pagamento, valor_pago: b.r2(x.valor_pago), desconto: b.r2(x.desconto), juros: b.r2(x.juros), caixa: Number(x.cod_caixa) || '', ...(original !== undefined ? { valor: b.r2(x.valor), valor_sem_atualizacao: original } : {}) },
				depois: { data_pagamento: '', valor_pago: '', desconto: 0, juros: 0, caixa: '', ...(original !== undefined ? { valor: original, valor_sem_atualizacao: '' } : {}) },
				originadores: orig.map((o) => ({
					codigo: o.codigo, documento: o.documento,
					antes: { data_pagamento: o.data_pagamento, valor_pago: b.r2(o.valor_pago), desconto: b.r2(o.desconto), juros: b.r2(o.juros) },
					depois: { data_pagamento: '', valor_pago: '', desconto: 0, juros: 0 },
				})),
			});
		}
		const saldos = {};
		for (const s of sessoes) saldos[s] = await caixa.gravarSaldos(t, s);
		return { ...resumo, titulos: feitos, lancamentos_excluidos: desfeitos, saldos };
	});
}

module.exports = {
	PERMISSOES, semPermissao, aviso, ratear, parametros, normalizar, calcularTitulos, preparar, creditoDisponivel, contaPix, conferirContaPix,
	baixar, baixarPeloBanco, pedidoDoBanco, estornar, grupoDaBaixa,
};
