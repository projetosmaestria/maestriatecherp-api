const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, entidade, agora, paraLatin1, dataBr, numero, arred,
	registroParaAcao, podeVer, apelidoUsuario,
} = require('./pedido_venda').interno;
const regrasVenda = require('./pedido_venda_parametros');
const servicoPrecos = require('../../services/precos');

/*
 * Gravação do formulário de Vendas (orçamento, ordem de serviço e pedido) do SAX Web:
 *   POST /pedidos_venda        cria (017.05 Novo; com "finalizar", também 017.11 e já vira pedido)
 *   PUT  /pedidos_venda/:id    altera — em aberto (EA) tudo, com 017.06; pedido aprovado (AI/AP) só os dados gerais,
 *                              com 019.05 (itens e pagamento só estornando); faturado, baixado, cancelado ou reprovado não.
 *
 * Tudo numa transação (cad_orca + pro_orca + ser_orca + par_orca), com o usuário logado, auditoria e log_status.
 * Só entram as colunas listadas aqui (e que existem no banco do cliente). Os totais são recalculados como o desktop:
 * TOTAL_PRODUTOS/TOTAL_SERVICOS = soma bruta dos itens, DESC_PROD/DESC_SERV = soma dos descontos dos itens (o desconto
 * geral da tela é rateado nos itens), TOTAL_LIQ = bruto - desconto; as parcelas precisam fechar com o total geral.
 * Os impostos vêm do cálculo do SAX desktop feito na tela (/pedido/imposto). Itens já existentes mantêm as quantidades
 * separada, movimentada e faturada, a unidade e o complemento; itens novos recebem a unidade de venda padrão do produto.
 */

const P = () => bancoEmpresa.prefixo();
const pub = () => `${P()}_publico`;
const prin = () => `${P()}_principal`;

// Corpo -> coluna de cad_orca: [coluna, tipo, tamanho/opções]
const CABECALHO = {
	id_interna: ['ID_INTERNA', 'texto', 30],
	filial_id: ['FILIAL', 'codigo'], cliente_id: ['CLIENTE', 'codigo'], vendedor_id: ['VENDEDOR', 'codigo'], setor_id: ['SETOR', 'codigo'],
	centro_custo_id: ['DEPART', 'codigo'], tabela_id: ['TABELA_PRECO_ID', 'codigo'], tipo_pedido_id: ['TIPO_PEDIDO', 'codigo'],
	forma_pagamento_id: ['FORMA_PAGAMENTO', 'codigo'], serie_id: ['SERIE', 'codigo'], transportadora_id: ['TRANSPORTADORA', 'codigo'],
	indicador_presenca: ['INDICADOR_PRESENCA', 'codigo'],
	intermediador_marketplace_id: ['MARKETPLACE_INTERMEDIADOR_ID', 'codigo'], intermediador_pagamento_id: ['INTERMEDIADOR_PAGAMENTO_ID', 'codigo'],
	contato: ['CONTATO', 'texto', 100], previsao_entrega: ['PREVISAO_ENTREGA', 'data'],
	observacoes: ['OBSERVACOES', 'texto', 60000], observacoes2: ['OBSERVACOES2', 'texto', 60000], complemento: ['COMPLEMENTO', 'texto', 255],
	// Frete e volumes
	frete: ['FRETE', 'opcao', ['C', 'F', 'T', 'R', 'D', 'S']], valor_frete: ['VALOR_FRETE', 'valor'], valor_seguro: ['VALOR_SEGURO', 'valor'],
	quantidade: ['QUANTIDADE', 'valor'], quantidade_fiscal: ['QUANTIDADE_FISCAL', 'valor'],
	especie: ['ESPECIE', 'texto', 20], marca: ['MARCA', 'texto', 20], numero: ['NUMERO', 'texto', 20],
	placa_veiculo: ['PLACA_VEICULO', 'texto', 8], estado_veiculo: ['ESTADO_VEICULO', 'texto', 2], rntc_veiculo: ['RNTC_VEICULO', 'texto', 20],
	placa_reboque_1: ['PLACA_REBOQUE_1', 'texto', 8], estado_reboque_1: ['ESTADO_REBOQUE_1', 'texto', 2], rntc_reboque_1: ['RNTC_REBOQUE_1', 'texto', 20],
	placa_reboque_2: ['PLACA_REBOQUE_2', 'texto', 8], estado_reboque_2: ['ESTADO_REBOQUE_2', 'texto', 2], rntc_reboque_2: ['RNTC_REBOQUE_2', 'texto', 20],
	// Despesas e impostos do cabeçalho (cálculo do SAX desktop na tela)
	outras_despesas: ['OUTRAS_DESPESAS', 'valor'], adic_financeiro: ['ADIC_FINANCEIRO', 'valor'],
	per_desconto_produto: ['PER_DESCONTO_PRODUTO', 'valor'], per_desconto_servico: ['PER_DESCONTO_SERVICO', 'valor'],
	tributos: ['TRIBUTOS', 'sn'], subtr_irff: ['SUBTR_IRRF', 'sn'], subtr_inss: ['SUBTR_INSS', 'sn'],
	base_ipi: ['BASE_IPI', 'valor'], total_ipi: ['TOTAL_IPI', 'valor'], irrf: ['IRRF', 'valor'], inss: ['INSS', 'valor'],
	pis_dest: ['PIS_DEST', 'valor'], confins_dest: ['COFINS_DEST', 'valor'], csll_dest: ['CSLL_DEST', 'valor'],
	base_icms_sub: ['BASE_ICMS_SUB', 'valor'], valor_icms_sub: ['VALOR_ICMS_SUB', 'valor'], valor_icms_rec: ['VALOR_ICMS_REC', 'valor'],
	base_fcp: ['BASE_FCP', 'valor'], valor_fcp: ['VALOR_FCP', 'valor'],
	base_issqn: ['BASE_ISSQN', 'valor'], issqn: ['ISSQN', 'valor'], issqn_retido: ['ISSQN_RETIDO', 'valor'],
	// Ordem de serviço
	ext_int_os: ['EXT_INT_OS', 'opcao', ['E', 'I']], tipo_os: ['TIPO_OS', 'codigo'],
	tecnico_orcamento_os_id: ['TECNICO_ORCAMENTO_OS_ID', 'codigo'], tecnico_execucao_os_id: ['TECNICO_EXECUCAO_OS_ID', 'codigo'],
	data_inicio: ['DATA_INICIO', 'data'], hora_inicio: ['HORA_INICIO', 'hora'], data_termino: ['DATA_TERMINO', 'data'], hora_termino: ['HORA_TERMINO', 'hora'],
	cod_prod_os: ['COD_PROD_OS', 'codigo'], caminho_fotos: ['CAMINHO_FOTOS', 'texto', 60000],
};
const CAMPOS_OS = ['ext_int_os', 'tipo_os', 'tecnico_orcamento_os_id', 'tecnico_execucao_os_id', 'data_inicio', 'hora_inicio', 'data_termino', 'hora_termino', 'cod_prod_os', 'caminho_fotos'];
// Pedido aprovado: só o que não mexe em valores, itens nem pagamento
const DADOS_GERAIS = [
	'contato', 'previsao_entrega', 'observacoes', 'observacoes2', 'complemento', 'frete', 'transportadora_id', 'quantidade', 'quantidade_fiscal',
	'especie', 'marca', 'numero', 'placa_veiculo', 'estado_veiculo', 'rntc_veiculo', 'placa_reboque_1', 'estado_reboque_1', 'rntc_reboque_1',
	'placa_reboque_2', 'estado_reboque_2', 'rntc_reboque_2',
];

// Impostos do item (cálculo do SAX desktop) -> coluna de pro_orca
const IMPOSTOS_ITEM = {
	regra_pis_cofins: ['REGRA_COFINS', 'codigo'], aliquota_pis: ['ALIQ_PIS', 'valor'], incidencia_pis: ['INCIDENCIA_PIS', 'valor'], cst_pis: ['CST_PIS', 'texto', 2],
	aliquota_cofins: ['ALIQ_COFINS', 'valor'], incidencia_cofins: ['INCIDENCIA_COFINS', 'valor'], cst_cofins: ['CST_COFINS', 'texto', 2],
	aliquota_difal: ['ALIQUOTA_DIFAL', 'valor'], regra_icms: ['REGRA_ICMS', 'codigo'], aliquota_icms: ['ALIQ_ICMS', 'valor'],
	incidencia_icms: ['INCI_ICMS', 'valor'], base_icms: ['BASE_ICMS', 'valor'], valor_icms: ['VALOR_ICMS', 'valor'], cst: ['CST', 'texto', 4],
	aliquota_icms_subtracao: ['ALIQ_SUBTR', 'valor'], incidencia_icms_subtracao: ['INCID_SUBTR', 'valor'],
	aliquota_icmsst: ['ALIQ_SUBST', 'valor'], incidencia_icmsst: ['INCID_SUBST', 'valor'], margem_icmsst: ['MARG_SUBST', 'valor'], pauta_icmsst: ['PAUTA_SUBST', 'valor'],
	regra_ipi: ['REGRA_IPI', 'codigo'], cst_ipi: ['CST_IPI', 'texto', 2], tipo_tributo_ipi: ['TIPO_TRIBUT_IPI', 'opcao', ['A', 'V']],
	aliq_val_ipi: ['ALIQ_VAL_IPI', 'valor'], subtrai_desconto_base_ipi: ['SUBTRAI_DESCONTO_BASE_IPI', 'sn'],
	regra_fcp: ['REGRA_FCP', 'codigo'], aliquota_fcp: ['ALIQ_FCP', 'valor'], difer: ['DIFER', 'valor'], peso: ['PESO', 'valor'],
};

const ROTULOS = {
	situacao: 'Situação', cliente: 'Cliente', vendedor: 'Vendedor', filial: 'Empresa', setor: 'Setor de estoque', forma_pagamento: 'Forma de pagamento',
	previsao_entrega: 'Previsão de entrega', contato: 'Contato', observacoes: 'Observações', total_produtos: 'Total dos produtos',
	total_servicos: 'Total dos serviços', descontos: 'Descontos', total_geral: 'Total geral', itens: 'Produtos', servicos: 'Serviços', parcelas: 'Parcelas',
	frete: 'Frete', transportadora: 'Transportadora', tipo_os: 'Tipo de OS', tecnicos: 'Técnicos', ext_int_os: 'Local da OS',
};

/* ---------- conversões ---------- */

const vazio = (v) => v === undefined || v === null || String(v).trim() === '';
function valorNumero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}
const DATA_VAZIA = '1899-12-30';
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' ? String(v) : null);
const horaValida = (v) => (/^\d{2}:\d{2}(:\d{2})?$/.test(String(v || '')) ? String(v).padEnd(8, ':00').slice(0, 8) : null);

/** Valor da coluna conforme o tipo; erro em `erros` com o rótulo do campo. */
function converter(chave, [, tipo, extra], bruto, erros) {
	switch (tipo) {
		case 'codigo': {
			if (vazio(bruto)) return 0;
			const n = parseInt(helper.verificarDecodificarPk(bruto), 10);
			if (!(n >= 0)) { erros.push(`Código inválido em "${chave}".`); return 0; }
			return n;
		}
		case 'valor': {
			const n = valorNumero(bruto);
			if (Number.isNaN(n)) { erros.push(`Valor inválido em "${chave}".`); return 0; }
			return arred(n, 7);
		}
		case 'texto': return paraLatin1(String(bruto ?? '')).slice(0, extra);
		// Vazio como o desktop grava (data zero do Delphi): as colunas de data/hora de cad_orca não aceitam nulo
		case 'data': return dataIso(bruto) || DATA_VAZIA;
		case 'hora': return horaValida(bruto) || '00:00:00';
		case 'sn': return bruto === 'S' || bruto === true ? 'S' : 'N';
		case 'opcao': return extra.includes(String(bruto)) ? String(bruto) : extra[extra.length - 1];
		default: return null;
	}
}

/* ---------- estrutura do banco do cliente ---------- */

const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
async function colunasDe(tabela) {
	const chave = `${P()}.${tabela}`;
	const cache = cacheColunas();
	if (!cache[chave]) {
		const linhas = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela`,
			{ banco: prin(), tabela });
		cache[chave] = new Set(linhas.map((l) => l.c));
	}
	return cache[chave];
}

async function inserir(tabela, valores, transaction) {
	const existentes = await colunasDe(tabela);
	const cols = Object.keys(valores).filter((c) => existentes.has(c));
	const [id] = await db_principal.query(
		`INSERT INTO ${prin()}.${tabela} (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`,
		{ replacements: valores, transaction, type: QueryTypes.INSERT });
	return id;
}

async function atualizar(tabela, valores, onde, transaction) {
	const existentes = await colunasDe(tabela);
	const cols = Object.keys(valores).filter((c) => existentes.has(c));
	if (!cols.length) return;
	const filtro = Object.keys(onde).map((c) => `\`${c}\` = :w_${c}`).join(' AND ');
	const repl = { ...valores };
	for (const [c, v] of Object.entries(onde)) repl[`w_${c}`] = v;
	await executar(`UPDATE ${prin()}.${tabela} SET ${cols.map((c) => `\`${c}\` = :${c}`).join(', ')} WHERE ${filtro}`, repl, transaction);
}

/* ---------- validação ---------- */

/** Confere se os códigos informados existem nas tabelas de origem (0 = sem vínculo, como no desktop). */
async function validarCodigos(cab, itens, servicos, parcelas, erros, obrigatorios) {
	const confere = async (codigo, sql, rotulo, obrigatorio) => {
		if (!codigo) { if (obrigatorio) erros.push(`Informe ${rotulo}.`); return; }
		const [r] = await consultar(sql, { codigo });
		if (!r) erros.push(`${rotulo[0].toUpperCase()}${rotulo.slice(1)} ${codigo} não existe.`);
	};
	await confere(cab.CLIENTE, `SELECT 1 FROM ${pub()}.cad_clie WHERE CODIGO = :codigo`, 'o cliente', obrigatorios);
	await confere(cab.VENDEDOR, `SELECT 1 FROM ${pub()}.cad_vend WHERE CODIGO = :codigo`, 'o vendedor', obrigatorios);
	await confere(cab.FILIAL, `SELECT 1 FROM ${prin()}.empresas WHERE FILIAL = :codigo`, 'a empresa', obrigatorios);
	await confere(cab.SETOR, `SELECT 1 FROM ${prin()}.setores WHERE CODIGO = :codigo`, 'o setor de estoque', obrigatorios);
	await confere(cab.FORMA_PAGAMENTO, `SELECT 1 FROM ${pub()}.cad_fpgt WHERE CODIGO = :codigo`, 'a forma de pagamento', false);
	await confere(cab.TABELA_PRECO_ID, `SELECT 1 FROM ${pub()}.tab_precos WHERE CODIGO = :codigo`, 'a tabela de preços', false);
	await confere(cab.TIPO_PEDIDO, `SELECT 1 FROM ${pub()}.tipos_pedidos WHERE CODIGO = :codigo`, 'o tipo de pedido', false);
	await confere(cab.DEPART, `SELECT 1 FROM ${prin()}.centro_custo WHERE CODIGO = :codigo`, 'o centro de custo', false);
	await confere(cab.TRANSPORTADORA, `SELECT 1 FROM ${pub()}.cad_forn WHERE CODIGO = :codigo`, 'a transportadora', false);
	await confere(cab.TIPO_OS, `SELECT 1 FROM ${pub()}.tipos_os WHERE CODIGO = :codigo`, 'o tipo de OS', false);
	await confere(cab.TECNICO_ORCAMENTO_OS_ID, `SELECT 1 FROM ${pub()}.cad_vend WHERE CODIGO = :codigo`, 'o técnico do orçamento', false);
	await confere(cab.TECNICO_EXECUCAO_OS_ID, `SELECT 1 FROM ${pub()}.cad_vend WHERE CODIGO = :codigo`, 'o técnico da execução', false);

	const faltando = async (lista, sql, rotulo) => {
		const codigos = [...new Set(lista)].filter(Boolean);
		if (!codigos.length) return;
		const achados = new Set((await consultar(sql, { codigos })).map((r) => Number(r.c)));
		const fora = codigos.filter((c) => !achados.has(c));
		if (fora.length) erros.push(`${rotulo} não ${fora.length === 1 ? 'existe' : 'existem'}: ${fora.join(', ')}.`);
	};
	await faltando(itens.map((i) => i.produto), `SELECT CODIGO c FROM ${pub()}.cad_prod WHERE CODIGO IN (:codigos)`, 'Produto');
	await faltando(servicos.map((s) => s.servico), `SELECT CODIGO c FROM ${pub()}.cad_serv WHERE CODIGO IN (:codigos)`, 'Serviço');
	await faltando(parcelas.map((p) => p.tipo_receb), `SELECT CODIGO c FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:codigos)`, 'Tipo de recebimento');
}

/** Lê e confere produtos, serviços e parcelas do corpo (só os que vierem; ausente = não mexe). */
function lerListas(corpo, erros) {
	const lista = (nome) => (Array.isArray(corpo[nome]) ? corpo[nome] : null);
	const produtos = lista('produtos') && lista('produtos').map((p, i) => {
		const item = {
			sequencia: parseInt(p.sequencia, 10) || i + 1, produto: parseInt(helper.verificarDecodificarPk(p.produto), 10) || 0,
			quantidade: valorNumero(p.quantidade), unitario: valorNumero(p.unitario), desconto: valorNumero(p.desconto), impostos: {},
		};
		if (!item.produto) erros.push(`Produto da linha ${i + 1} sem código.`);
		if (!(item.quantidade > 0)) erros.push(`Informe a quantidade do produto ${item.produto || i + 1}.`);
		if (!(item.unitario >= 0)) erros.push(`Valor unitário inválido no produto ${item.produto || i + 1}.`);
		if (!(item.desconto >= 0)) item.desconto = 0;
		item.bruto = arred(item.quantidade * item.unitario);
		if (item.desconto > item.bruto + 0.005) erros.push(`O desconto do produto ${item.produto} é maior que o valor do item.`);
		for (const [chave, def] of Object.entries(IMPOSTOS_ITEM)) if (p[chave] !== undefined) item.impostos[def[0]] = converter(chave, def, p[chave], erros);
		return item;
	});
	const servicos = lista('servicos') && lista('servicos').map((s, i) => {
		const item = {
			sequencia: parseInt(s.sequencia, 10) || i + 1, servico: parseInt(helper.verificarDecodificarPk(s.servico), 10) || 0,
			quantidade: valorNumero(s.quantidade), unitario: valorNumero(s.unitario), desconto: valorNumero(s.desconto),
			complemento: s.complemento,
		};
		if (!item.servico) erros.push(`Serviço da linha ${i + 1} sem código.`);
		if (!(item.quantidade > 0)) erros.push(`Informe a quantidade do serviço ${item.servico || i + 1}.`);
		if (!(item.unitario >= 0)) erros.push(`Valor unitário inválido no serviço ${item.servico || i + 1}.`);
		if (!(item.desconto >= 0)) item.desconto = 0;
		item.bruto = arred(item.quantidade * item.unitario);
		if (item.desconto > item.bruto + 0.005) erros.push(`O desconto do serviço ${item.servico} é maior que o valor do item.`);
		return item;
	});
	const parcelas = lista('parcelas') && lista('parcelas').map((p, i) => {
		const parcela = {
			parcela: parseInt(p.parcela, 10) || i + 1, valor: arred(valorNumero(p.valor)), vencimento: dataIso(p.vencimento),
			tipo_receb: parseInt(p.tipo_receb, 10) || 0,
		};
		if (!parcela.vencimento) erros.push(`Informe o vencimento da parcela ${parcela.parcela}.`);
		if (!(parcela.valor > 0)) erros.push(`Informe o valor da parcela ${parcela.parcela}.`);
		return parcela;
	});
	for (const [nome, l, campo] of [['produtos', produtos, 'sequencia'], ['serviços', servicos, 'sequencia'], ['parcelas', parcelas, 'parcela']]) {
		if (l && new Set(l.map((x) => x[campo])).size !== l.length) erros.push(`Há ${nome} com a mesma sequência; recarregue a tela.`);
	}
	return { produtos, servicos, parcelas };
}

/** Rateia o desconto geral nos itens (proporcional ao valor de cada um), como o desktop grava. */
function ratearDesconto(itens, descontoTotal) {
	const atual = arred(itens.reduce((t, i) => t + i.desconto, 0));
	let resto = arred(descontoTotal - atual);
	if (!itens.length || Math.abs(resto) < 0.005) return;
	const base = itens.reduce((t, i) => t + (i.bruto - i.desconto), 0);
	if (base <= 0) return;
	itens.forEach((item, n) => {
		const parte = n === itens.length - 1 ? resto : arred(resto * ((item.bruto - item.desconto) / base));
		const aplicado = Math.max(-item.desconto, Math.min(parte, item.bruto - item.desconto));
		item.desconto = arred(item.desconto + aplicado);
		resto = arred(resto - aplicado);
	});
}

function totais(cab, produtos, servicos) {
	const t = {
		TOTAL_PRODUTOS: arred(produtos.reduce((s, i) => s + i.bruto, 0)),
		DESC_PROD: arred(produtos.reduce((s, i) => s + i.desconto, 0)),
		TOTAL_SERVICOS: arred(servicos.reduce((s, i) => s + i.bruto, 0)),
		DESC_SERV: arred(servicos.reduce((s, i) => s + i.desconto, 0)),
	};
	t.TOTAL_GERAL = arred(t.TOTAL_PRODUTOS + t.TOTAL_SERVICOS - t.DESC_PROD - t.DESC_SERV
		+ numero(cab.VALOR_FRETE) + numero(cab.VALOR_SEGURO) + numero(cab.OUTRAS_DESPESAS) + numero(cab.TOTAL_IPI)
		+ numero(cab.VALOR_ICMS_SUB) + numero(cab.ADIC_FINANCEIRO));
	return t;
}

/* ---------- itens ---------- */

async function unidadesPadrao(produtos) {
	const codigos = [...new Set(produtos.map((p) => p.produto))];
	if (!codigos.length) return new Map();
	const linhas = await consultar(`
		SELECT PRODUTO p, TRIM(SIGLA) sigla, ITEM item, FATOR_VAL fv, FATOR_QTDE fq FROM ${pub()}.unid_prod
		 WHERE PRODUTO IN (:codigos) AND PADR_SAI = 'S' ORDER BY ITEM`, { codigos });
	const mapa = new Map();
	for (const l of linhas) if (!mapa.has(Number(l.p))) mapa.set(Number(l.p), l);
	return mapa;
}

/** Sincroniza pro_orca por sequência: atualiza, inclui e remove; nunca mexe em separado/movimentado/faturado. */
async function gravarProdutos(codigo, produtos, tabela, transaction, erros) {
	const existentes = await consultar(`
		SELECT SEQUENCIA s, PRODUTO p, QTDE_SEPARADA sep, QTDE_MOV mov, QTDE_FATURADA fat FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`,
	{ codigo }, transaction);
	const porSeq = new Map(existentes.map((e) => [Number(e.s), e]));
	const novos = new Set(produtos.map((p) => p.sequencia));
	for (const e of existentes) {
		const emUso = numero(e.sep) + numero(e.mov) + numero(e.fat) > 0;
		const pedido = produtos.find((p) => p.sequencia === Number(e.s));
		if (emUso && (!pedido || pedido.produto !== Number(e.p))) erros.push(`O produto ${e.p} (item ${e.s}) já foi separado ou faturado e não pode ser removido nem trocado.`);
		else if (emUso && pedido.quantidade < Math.max(numero(e.sep), numero(e.fat)) - 0.0000001) erros.push(`A quantidade do produto ${e.p} (item ${e.s}) não pode ficar abaixo do já separado ou faturado.`);
	}
	if (erros.length) return;
	const unidades = await unidadesPadrao(produtos.filter((p) => !porSeq.has(p.sequencia) || Number(porSeq.get(p.sequencia).p) !== p.produto));
	for (const p of produtos) {
		const valores = {
			PRODUTO: p.produto, QUANTIDADE: arred(p.quantidade, 7), UNITARIO: arred(p.unitario, 7), DESCONTO: p.desconto,
			TOTAL_LIQ: arred(p.bruto - p.desconto), TABELA: tabela || 0, ...p.impostos,
		};
		const atual = porSeq.get(p.sequencia);
		if (atual && Number(atual.p) === p.produto) {
			await atualizar('pro_orca', valores, { ORCAMENTO: codigo, SEQUENCIA: p.sequencia }, transaction);
		} else {
			if (atual) await executar(`DELETE FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`, { codigo, s: p.sequencia }, transaction);
			const u = unidades.get(p.produto);
			await inserir('pro_orca', {
				ORCAMENTO: codigo, SEQUENCIA: p.sequencia, ...valores, UNIDADE: u ? paraLatin1(u.sigla).slice(0, 6) : 'UND', ITEM_UNID: u ? u.item : 1,
				FATOR_VAL: u ? u.fv : 1, FATOR_QTDE: u ? u.fq : 1, UNIT_ORIG: arred(p.unitario, 7), PRECO_TABELA: arred(p.unitario, 7),
				COMPLEMENTO: '', GRADE: 0, PADRONIZADO: 0,
			}, transaction);
		}
	}
	const remover = existentes.map((e) => Number(e.s)).filter((s) => !novos.has(s));
	if (remover.length) await executar(`DELETE FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA IN (:remover)`, { codigo, remover }, transaction);
}

async function gravarServicos(codigo, servicos, transaction, erros) {
	const existentes = await consultar(`SELECT SEQUENCIA s, SERVICO v, QTDE_FATURADA fat, QTDE_MOV mov FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
	const porSeq = new Map(existentes.map((e) => [Number(e.s), e]));
	for (const e of existentes) {
		const pedido = servicos.find((s) => s.sequencia === Number(e.s));
		if (numero(e.fat) + numero(e.mov) > 0 && (!pedido || pedido.servico !== Number(e.v))) erros.push(`O serviço ${e.v} (item ${e.s}) já foi faturado e não pode ser removido nem trocado.`);
	}
	if (erros.length) return;
	for (const s of servicos) {
		const valores = { SERVICO: s.servico, QUANTIDADE: arred(s.quantidade), UNITARIO: arred(s.unitario), DESCONTO: s.desconto };
		if (s.complemento !== undefined) valores.COMPLEMENTO = paraLatin1(s.complemento).slice(0, 255);
		const atual = porSeq.get(s.sequencia);
		if (atual && Number(atual.v) === s.servico) {
			await atualizar('ser_orca', valores, { ORCAMENTO: codigo, SEQUENCIA: s.sequencia }, transaction);
		} else {
			if (atual) await executar(`DELETE FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`, { codigo, s: s.sequencia }, transaction);
			await inserir('ser_orca', { ORCAMENTO: codigo, SEQUENCIA: s.sequencia, COMPLEMENTO: '', UNIT_ORIG: arred(s.unitario), PRECO_TABELA: arred(s.unitario), ...valores }, transaction);
		}
	}
	const remover = existentes.map((e) => Number(e.s)).filter((sq) => !servicos.some((s) => s.sequencia === sq));
	if (remover.length) await executar(`DELETE FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA IN (:remover)`, { codigo, remover }, transaction);
}

async function gravarParcelas(codigo, parcelas, transaction, erros) {
	const [faturadas] = await consultar(`SELECT COUNT(*) n FROM ${prin()}.par_orca WHERE ORCAMENTO = :codigo AND (FATURADO = 'S' OR ORDEM_FATUR > 0)`, { codigo }, transaction);
	if (Number(faturadas.n) > 0) { erros.push('As parcelas já foram faturadas e não podem ser alteradas.'); return; }
	await executar(`DELETE FROM ${prin()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
	for (const p of parcelas) {
		await inserir('par_orca', {
			ORCAMENTO: codigo, PARCELA: p.parcela, VALOR: p.valor, VENCIMENTO: p.vencimento, TIPO_RECEB: p.tipo_receb, ORDEM_FATUR: 0, FATURADO: 'N',
		}, transaction);
	}
}

/* ---------- registro para auditoria ---------- */

async function resumoParaLog(codigo, transaction) {
	const [c] = await consultar(`
		SELECT c.SITUACAO situacao, c.CLIENTE cliente, TRIM(cl.NOME) cliente_nome, c.VENDEDOR vendedor, c.FILIAL filial, c.SETOR setor,
		       c.FORMA_PAGAMENTO forma_pagamento, IF(c.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(c.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega,
		       TRIM(c.CONTATO) contato, CAST(c.OBSERVACOES AS CHAR) observacoes, c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos,
		       c.DESC_PROD + c.DESC_SERV descontos, c.TOTAL_GERAL total_geral, c.FRETE frete, c.TRANSPORTADORA transportadora,
		       c.TIPO_OS tipo_os, CONCAT(c.TECNICO_ORCAMENTO_OS_ID, '/', c.TECNICO_EXECUCAO_OS_ID) tecnicos, c.EXT_INT_OS ext_int_os,
		       (SELECT GROUP_CONCAT(CONCAT(p.PRODUTO, ' × ', ROUND(p.QUANTIDADE, 3)) ORDER BY p.SEQUENCIA SEPARATOR '; ') FROM ${prin()}.pro_orca p WHERE p.ORCAMENTO = c.CODIGO) itens,
		       (SELECT GROUP_CONCAT(CONCAT(s.SERVICO, ' × ', ROUND(s.QUANTIDADE, 2)) ORDER BY s.SEQUENCIA SEPARATOR '; ') FROM ${prin()}.ser_orca s WHERE s.ORCAMENTO = c.CODIGO) servicos,
		       (SELECT GROUP_CONCAT(CONCAT(x.PARCELA, ': ', x.VALOR, ' em ', DATE_FORMAT(x.VENCIMENTO, '%d/%m/%Y')) ORDER BY x.PARCELA SEPARATOR '; ') FROM ${prin()}.par_orca x WHERE x.ORCAMENTO = c.CODIGO) parcelas
		  FROM ${prin()}.cad_orca c LEFT JOIN ${pub()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
		 WHERE c.CODIGO = :codigo`, { codigo }, transaction);
	if (!c) return null;
	return {
		...c, situacao: SITUACOES[c.situacao] || c.situacao, cliente: `${c.cliente} - ${c.cliente_nome || ''}`.trim(), cliente_nome: undefined,
		previsao_entrega: dataBr(c.previsao_entrega), total_produtos: numero(c.total_produtos), total_servicos: numero(c.total_servicos),
		descontos: numero(c.descontos), total_geral: numero(c.total_geral),
	};
}

/* ---------- gravação ---------- */

function erro422(res, erros) {
	const lista = [...new Set(erros)];
	return res.status(422).json({ message: `Corrija antes de salvar:<br>• ${lista.join('<br>• ')}`, erros: lista });
}

/** Cabeçalho do corpo (só as chaves permitidas que vierem). */
function lerCabecalho(corpo, permitidas, erros) {
	const cab = {};
	for (const chave of permitidas) {
		if (corpo[chave] === undefined) continue;
		const def = CABECALHO[chave];
		const v = converter(chave, def, corpo[chave], erros);
		if (v !== null) cab[def[0]] = v;
	}
	return cab;
}

/** Endereço de entrega copiado do cadastro do cliente (como o desktop). */
async function enderecoDoCliente(cliente) {
	const [c] = await consultar(`
		SELECT ENDERECO e, NUMERO n, COMPLEMENTO c, BAIRRO b, CIDADE m, ESTADO u, CEP cep, COD_CIDADE_IBGE ibge
		  FROM ${pub()}.cad_clie WHERE CODIGO = :cliente`, { cliente }).catch(() => []);
	if (!c) return {};
	return {
		ENDERECO_CLI: c.e || '', NUMERO_CLI: c.n || '', COMPLEMENTO_CLI: c.c || '', BAIRRO_CLI: c.b || '', CIDADE_CLI: c.m || '',
		ESTADO_CLI: c.u || '', CEP_CLI: c.cep || '', CODIGO_IBGE_CLI: c.ibge ? String(c.ibge) : '',
	};
}

/** Origem da gravação: aplicativo (corpo origem = APP ou header x-origem) ou SAX Web; vai para a auditoria e o log_status. */
function marcarOrigem(req) {
	const app = String((req.body && req.body.origem) || req.headers['x-origem'] || '').toUpperCase() === 'APP';
	if (app) req.origemAuditoria = 'APP';
	return app ? { nome: 'aplicativo', computador: 'SAX App' } : { nome: 'SAX Web', computador: 'SAX Web' };
}

/**
 * Desconto máximo por item (bloq_venda.DESC_MAXIMO do desktop, também usado pela tela: GET /parametros). Confere o
 * percentual de cada produto e serviço depois do rateio do desconto geral; 0 ou 100 = sem limite.
 */
async function conferirDescontoMaximo(produtos, servicos, erros) {
	const [b] = await consultar(`SELECT DESC_MAXIMO m FROM ${prin()}.bloq_venda LIMIT 1`).catch(() => []);
	const maximo = Number(b && b.m) || 0;
	if (!(maximo > 0 && maximo < 100)) return;
	const fora = (lista, nome, campo) => lista.filter((i) => i.bruto > 0 && (i.desconto / i.bruto) * 100 > maximo + 0.005)
		.map((i) => `O desconto do ${nome} ${i[campo]} (${((i.desconto / i.bruto) * 100).toFixed(2).replace('.', ',')}%) passa do máximo permitido (${String(maximo).replace('.', ',')}%).`);
	erros.push(...fora(produtos || [], 'produto', 'produto'), ...fora(servicos || [], 'serviço', 'servico'));
}

/** POST /pedidos_venda — novo orçamento ou OS (com "finalizar", já aprovado como pedido). */
module.exports.criar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const origem = marcarOrigem(req);
		const os = String(corpo.tipo) === '3';
		const finalizar = corpo.finalizar === true || corpo.finalizar === 'S';
		if (!(await pode(PERMISSAO.novo, req))) return semPermissao(res, `incluir ${os ? 'ordens de serviço' : 'orçamentos'}`, PERMISSAO.novo);
		if (finalizar && !(await pode(PERMISSAO.aprovar, req))) return semPermissao(res, 'finalizar (aprovar) orçamentos e ordens de serviço', PERMISSAO.aprovar);

		const erros = [];
		const permitidas = Object.keys(CABECALHO).filter((c) => os || !CAMPOS_OS.includes(c));
		const cab = lerCabecalho(corpo, permitidas, erros);
		const { produtos = [], servicos = [], parcelas = [] } = Object.fromEntries(Object.entries(lerListas(corpo, erros)).map(([k, v]) => [k, v || []]));
		// Valores iniciais dos parâmetros (cliente, tipo de pedido, tabela, observações, recebimento e validade)
		await regrasVenda.preencherPadroes(req, { cab, parcelas, os, dataCadastro: agora().data, paraLatin1 });
		await validarCodigos(cab, produtos, servicos, parcelas, erros, true);
		ratearDesconto(produtos, corpo.desconto_produto !== undefined ? valorNumero(corpo.desconto_produto) : produtos.reduce((t, i) => t + i.desconto, 0));
		ratearDesconto(servicos, corpo.desconto_servico !== undefined ? valorNumero(corpo.desconto_servico) : servicos.reduce((t, i) => t + i.desconto, 0));
		await conferirDescontoMaximo(produtos, servicos, erros);
		const t = totais(cab, produtos, servicos);
		validarPagamento({ finalizar, os, produtos, servicos, parcelas, total: t.TOTAL_GERAL, forma: cab.FORMA_PAGAMENTO }, erros);
		await regrasVenda.validar(req, { efetivo: cab, os, produtos, servicos, clienteMudou: true }, erros);
		// Produto bloqueado para recálculo de preço não entra (como o desktop; services/precos/bloqueio.js)
		erros.push(...await servicoPrecos.bloqueio.conferir(produtos.map((p) => p.produto)));
		if (erros.length) return erro422(res, erros);

		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const status = parseInt(corpo.status, 10) || 0;
		const [statusValido] = status ? await consultar(`SELECT TRIM(DESCRICAO) d FROM ${pub()}.cad_status WHERE CODIGO = :status`, { status }) : [];
		const codigo = await db_principal.transaction(async (transaction) => {
			const id = await inserir('cad_orca', {
				TIPO: os ? '3' : '1', SITUACAO: finalizar ? 'AI' : 'EA', DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
				...(finalizar ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
				LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: statusValido ? status : 0, QTDE_PARCELAS: parcelas.length,
				...(os ? { DATA_INICIO: quando.data, HORA_INICIO: quando.hora } : {}),
				...(await enderecoDoCliente(cab.CLIENTE)), ...cab, ...t,
			}, transaction);
			if (produtos.length) await gravarProdutos(id, produtos, cab.TABELA_PRECO_ID, transaction, erros);
			if (servicos.length) await gravarServicos(id, servicos, transaction, erros);
			if (parcelas.length) await gravarParcelas(id, parcelas, transaction, erros);
			if (erros.length) throw Object.assign(new Error('validacao'), { erros });
			if (statusValido) await registrarStatus(id, status, statusValido.d, usuario, quando, transaction, origem.computador);
			return id;
		}).catch((e) => { if (e.erros) return { erros: e.erros }; throw e; });
		if (codigo.erros) return erro422(res, codigo.erros);

		const depois = await resumoParaLog(codigo);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: finalizar ? 'Pedido de venda' : (os ? 'Ordem de serviço' : 'Orçamento de venda'),
			registroId: codigo, acao: 'I', depois, descricao: `nº ${codigo} incluído pelo ${origem.nome}`,
		});
		const nome = finalizar ? 'Pedido' : (os ? 'Ordem de serviço' : 'Orçamento');
		// VERIFICA_ORCAMENTO_ABERTO: só informa os outros orçamentos/pedidos em aberto do cliente
		const aviso = await regrasVenda.avisoOrcamentoAberto(req, cab.CLIENTE, codigo).catch(() => '');
		res.status(201).json({
			message: `${nome} ${codigo} ${os && !finalizar ? 'incluída' : 'incluído'}.${aviso ? ` ${aviso}` : ''}`,
			codigo, situacao: finalizar ? 'AI' : 'EA', total_geral: t.TOTAL_GERAL, aviso,
		});
	} catch (erro) {
		console.error('Erro ao incluir registro de venda:', erro);
		res.status(500).json({ message: 'Erro ao salvar. Nada foi gravado; os dados continuam na tela.' });
	}
};

function validarPagamento({ finalizar, os, produtos, servicos, parcelas, total, forma }, erros) {
	if (finalizar && !produtos.length && !servicos.length) erros.push('Inclua ao menos um produto ou serviço para finalizar.');
	if (parcelas.length) {
		const soma = arred(parcelas.reduce((s, p) => s + p.valor, 0));
		if (Math.abs(soma - total) > 0.05) erros.push(`As parcelas somam ${soma.toFixed(2).replace('.', ',')} e o total é ${total.toFixed(2).replace('.', ',')}. Gere as parcelas de novo.`);
	} else if (finalizar && total > 0) {
		erros.push('Escolha a forma de pagamento e gere as parcelas para finalizar.');
	}
	if (!os && !forma && parcelas.length) erros.push('Informe a forma de pagamento.');
}

async function registrarStatus(codigo, status, descricao, usuario, quando, transaction, computador = 'SAX Web') {
	const quem = await apelidoUsuario(usuario);
	await executar(`
		INSERT INTO ${P()}_xlog.log_status (APELIDO, COMPUTADOR, DATA, HORA, STATUS, HISTORICO, ORC_OS_PED)
		VALUES (:apelido, :computador, :data, :hora, :status, :historico, :codigo)`,
	{
		apelido: paraLatin1(quem.apelido).slice(0, 20), computador, data: quando.data, hora: quando.hora, status, codigo,
		historico: paraLatin1(`Alteração de status do Orçamento: ${codigo}(${status}/${descricao})`),
	}, transaction);
}

/** PUT /pedidos_venda/:id — altera (em aberto: tudo; pedido aprovado: só dados gerais). */
module.exports.alterar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const origem = marcarOrigem(req);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const finalizar = corpo.finalizar === true || corpo.finalizar === 'S';
		const r = codigo ? await registroParaAcao(codigo) : null;
		if (!r || !(await podeVer(req, r))) return res.status(404).json({ message: 'Registro de venda não encontrado.' });
		const os = String(r.tipo) === '3';
		const aberto = r.situacao === 'EA';
		const aprovado = ['AI', 'AP'].includes(r.situacao);
		const nomeReg = `${entidade(r).replace(' de venda', '')} ${codigo}`;

		if (!aberto && !aprovado) {
			return res.status(409).json({ message: `${nomeReg} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()} e não pode ser alterado.` });
		}
		if (aberto && !(await pode(PERMISSAO.alterar, req))) return semPermissao(res, 'alterar orçamentos e ordens de serviço', PERMISSAO.alterar);
		if (aprovado && !(await pode(PERMISSAO.alterar_pedido, req))) return semPermissao(res, 'alterar pedidos de venda', PERMISSAO.alterar_pedido);
		if (finalizar && (!aberto || !(await pode(PERMISSAO.aprovar, req)))) {
			if (!aberto) return res.status(409).json({ message: `${nomeReg} já está aprovado.` });
			return semPermissao(res, 'finalizar (aprovar) orçamentos e ordens de serviço', PERMISSAO.aprovar);
		}

		const erros = [];
		const permitidas = aprovado ? DADOS_GERAIS : Object.keys(CABECALHO).filter((c) => os || !CAMPOS_OS.includes(c));
		const cab = lerCabecalho(corpo, permitidas, erros);
		// Pedido aprovado: itens e pagamento ficam como estão (para mudar, estorna)
		const listas = aprovado ? { produtos: null, servicos: null, parcelas: null } : lerListas(corpo, erros);
		await validarCodigos(cab, listas.produtos || [], listas.servicos || [], listas.parcelas || [], erros, false);
		// Regras dos parâmetros com o que fica gravado (o enviado sobre o que já estava)
		const [gravado] = await consultar(`
			SELECT FILIAL, CLIENTE, CONTATO, FRETE, TRANSPORTADORA, TIPO_PEDIDO, ID_INTERNA, DEPART FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo });
		const gravados = listas.produtos
			? (await consultar(`SELECT SEQUENCIA s, PRODUTO p FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo })).map((x) => ({ sequencia: Number(x.s), produto: Number(x.p) }))
			: [];
		if (listas.produtos && corpo.desconto_produto !== undefined) ratearDesconto(listas.produtos, valorNumero(corpo.desconto_produto));
		await regrasVenda.validar(req, {
			efetivo: { ...gravado, ...cab }, codigo, os, produtos: listas.produtos, servicos: listas.servicos, gravados,
			clienteMudou: cab.CLIENTE !== undefined && Number(cab.CLIENTE) !== Number(gravado.CLIENTE), somenteGerais: aprovado,
		}, erros);
		// Produto bloqueado para recálculo de preço: só os itens que estão entrando (os já gravados continuam, como o desktop)
		if (listas.produtos) {
			const jaGravados = new Set(gravados.map((g) => g.produto));
			erros.push(...await servicoPrecos.bloqueio.conferir(listas.produtos.map((p) => p.produto).filter((p) => !jaGravados.has(p))));
		}
		if (erros.length) return erro422(res, erros);

		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const antes = await resumoParaLog(codigo);
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(codigo, transaction);
			if (!atual || atual.situacao !== r.situacao) return { status: 409, message: `${nomeReg} mudou de situação enquanto você editava. Recarregue a tela.` };
			if (aprovado) {
				if (Object.keys(cab).length) await atualizar('cad_orca', cab, { CODIGO: codigo }, transaction);
				return { status: 200, situacao: r.situacao };
			}

			// Em aberto: listas ausentes no corpo continuam como estão; os totais são recalculados com o que ficou gravado
			const gravadas = await itensGravados(codigo, transaction);
			const produtos = listas.produtos || gravadas.produtos;
			const servicos = listas.servicos || gravadas.servicos;
			if (listas.produtos) ratearDesconto(produtos, corpo.desconto_produto !== undefined ? valorNumero(corpo.desconto_produto) : produtos.reduce((t, i) => t + i.desconto, 0));
			if (listas.servicos) ratearDesconto(servicos, corpo.desconto_servico !== undefined ? valorNumero(corpo.desconto_servico) : servicos.reduce((t, i) => t + i.desconto, 0));
			// Desconto máximo só nos itens que vieram (os já gravados continuam como estão)
			await conferirDescontoMaximo(listas.produtos ? produtos : [], listas.servicos ? servicos : [], erros);
			if (erros.length) return { status: 422 };
			const [despesas] = await consultar(`SELECT VALOR_FRETE, VALOR_SEGURO, OUTRAS_DESPESAS, TOTAL_IPI, VALOR_ICMS_SUB, ADIC_FINANCEIRO, FORMA_PAGAMENTO FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
			const t = totais({ ...despesas, ...cab }, produtos, servicos);
			const parcelas = listas.parcelas || gravadas.parcelas;
			validarPagamento({ finalizar, os, produtos, servicos, parcelas, total: t.TOTAL_GERAL, forma: cab.FORMA_PAGAMENTO ?? despesas.FORMA_PAGAMENTO }, erros);
			if (erros.length) return { status: 422 };

			const valores = { ...cab, ...t, QTDE_PARCELAS: parcelas.length };
			if (cab.CLIENTE && Number(cab.CLIENTE) !== Number(gravadas.cliente)) Object.assign(valores, await enderecoDoCliente(cab.CLIENTE));
			if (finalizar) Object.assign(valores, { SITUACAO: 'AI', DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora });
			await atualizar('cad_orca', valores, { CODIGO: codigo }, transaction);
			if (listas.produtos) await gravarProdutos(codigo, produtos, cab.TABELA_PRECO_ID ?? gravadas.tabela, transaction, erros);
			if (listas.servicos) await gravarServicos(codigo, servicos, transaction, erros);
			if (listas.parcelas) await gravarParcelas(codigo, parcelas, transaction, erros);
			if (erros.length) throw Object.assign(new Error('validacao'), { erros });
			return { status: 200, situacao: finalizar ? 'AI' : 'EA', total_geral: t.TOTAL_GERAL };
		}).catch((e) => { if (e.erros) return { status: 422 }; throw e; });
		if (resultado.status === 422) return erro422(res, erros);
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });

		const depois = await resumoParaLog(codigo);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: entidade({ ...r, situacao: resultado.situacao, data_pedido: finalizar ? quando.data : r.data_pedido }),
			registroId: codigo, acao: 'A', antes, depois, descricao: `nº ${codigo}${finalizar ? ' alterado e finalizado' : ''} pelo ${origem.nome}`,
		});
		res.json({ message: `${nomeReg} salvo${finalizar ? ' e finalizado' : ''}.`, codigo, situacao: resultado.situacao, total_geral: resultado.total_geral });
	} catch (erro) {
		console.error('Erro ao alterar registro de venda:', erro);
		res.status(500).json({ message: 'Erro ao salvar. Nada foi gravado; os dados continuam na tela.' });
	}
};

/** Itens, parcelas e dados gravados (para recalcular quando o corpo não traz alguma lista). */
async function itensGravados(codigo, transaction) {
	const [cab] = await consultar(`SELECT CLIENTE cliente, TABELA_PRECO_ID tabela FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
	const produtos = (await consultar(`SELECT SEQUENCIA s, PRODUTO p, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((i) => ({ sequencia: Number(i.s), produto: Number(i.p), quantidade: numero(i.q), unitario: numero(i.u), desconto: numero(i.d), bruto: arred(numero(i.q) * numero(i.u)) }));
	const servicos = (await consultar(`SELECT SEQUENCIA s, SERVICO v, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((i) => ({ sequencia: Number(i.s), servico: Number(i.v), quantidade: numero(i.q), unitario: numero(i.u), desconto: numero(i.d), bruto: arred(numero(i.q) * numero(i.u)) }));
	const parcelas = (await consultar(`SELECT PARCELA parcela, VALOR valor FROM ${prin()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((p) => ({ parcela: Number(p.parcela), valor: numero(p.valor) }));
	return { cliente: cab && cab.cliente, tabela: cab && cab.tabela, produtos, servicos, parcelas };
}

module.exports.CABECALHO = CABECALHO;
module.exports.DADOS_GERAIS = DADOS_GERAIS;
