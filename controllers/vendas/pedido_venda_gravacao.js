const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, entidade, agora, paraLatin1, dataBr, numero, arred,
	registroParaAcao, podeVer, apelidoUsuario,
} = require('./pedido_venda').interno;
const regrasVenda = require('./pedido_venda_parametros');
const servicoPrecos = require('../../services/precos');
const precosVenda = require('./pedido_venda_precos');
const tributacao = require('../../services/fiscal/tributacao');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const impostosPedido = require('../../services/vendas/pedido_impostos');
const codigosFiscais = require('../../services/fiscal/tributacao/codigos');
const pedidoVersao = require('../../services/vendas/pedido_versao');
const anexosVenda = require('../../services/vendas/anexos_venda');
const custoItem = require('../../services/vendas/custo_item_venda');
const vendedoresPedido = require('../../services/vendas/comissao_motor/pedido_vendedores');
const previsaoViagem = require('../../services/vendas/previsao_viagem');
const creditoVendedor = require('../../services/vendas/conta_corrente_vendedor/aprovacao');
const saldoVendedor = require('../../services/vendas/conta_corrente_vendedor/saldo');
const travas = require('./pedido_venda_travas');
const entregaVenda = require('./pedido_venda_entrega');
const vencimentos = require('../../utils/vencimento');

/*
 * Gravação do formulário de Vendas (orçamento, ordem de serviço e pedido) do SAX Web:
 *   POST /pedidos_venda        cria (017.05 Novo; com "finalizar", também 017.11 e já vira pedido)
 *   PUT  /pedidos_venda/:id    altera — em aberto (EA) tudo, com 017.06; pedido aprovado (AI/AP) só os dados gerais,
 *                              com 019.05 (itens e pagamento só estornando: produtos, serviços ou parcelas no corpo = 409);
 *                              faturado, baixado, cancelado ou reprovado não.
 *   POST /pedidos_venda/:id/aprovar   "Finalizar (converter em pedido)" da grid e da visualização (017.11): a mesma
 *                              rotina do PUT com "finalizar" e sem mudar nada do registro (finalizar() abaixo), com as
 *                              mesmas conferências do "Salvar e finalizar" (transação, parcelas × total, desconto máximo
 *                              do vendedor com a autorização, preço mínimo, regras dos parâmetros) e o recálculo dos
 *                              impostos. Não exige 017.06 (como a finalização da consulta do desktop).
 *
 * Alteração simultânea (decisões de 16/11/2026): o GET devolve `versao` (services/vendas/pedido_versao.js) e o PUT
 * pode trazê-la. Com ela, a API confere antes e de novo dentro da transação, com a linha de cad_orca travada
 * (FOR UPDATE): diferente = 409 { codigo: 'alterado' } (outra pessoa alterou) ou { codigo: 'situacao' } (mudou de
 * situação, ex.: aprovado e virou pedido), sem gravar nada. Sem `versao` no corpo, como antes.
 *
 * Tudo numa transação (cad_orca + pro_orca + ser_orca + par_orca + vend_orca), com o usuário logado, auditoria e log_status.
 * Vendedores do pedido (vend_orca) sempre, como o desktop; com a comissão sobre o pedido (COMIS_ORC = S), a comissão dos
 * itens é calculada logo depois, fora da transação: se falhar, o registro fica gravado e a resposta avisa (decisão 12 do
 * Gerador sobre pedido, docs/comissoes/gravacao_pedido.md; services/vendas/comissao_motor/pedido_vendedores.js).
 * Só entram as colunas listadas aqui (e que existem no banco do cliente). Os totais são recalculados como o desktop:
 * TOTAL_PRODUTOS/TOTAL_SERVICOS = soma bruta dos itens, DESC_PROD/DESC_SERV = soma dos descontos dos itens (o desconto
 * geral da tela é rateado nos itens), TOTAL_LIQ = bruto - desconto; as parcelas precisam fechar com o total geral.
 * Itens já existentes mantêm as quantidades separada, movimentada e faturada, a unidade e o complemento; itens novos
 * recebem a unidade de venda padrão do produto.
 *
 * Preço (etapa 2 do orçamento, docs/vendas_orcamento_comparacao/decisoes.md): o preço de cada item para o cliente vem do
 * serviço único services/precos/venda.js (pedido_venda_precos.js): unitário ausente no corpo = o preço do cliente;
 * unitário diferente dele exige 017.61; tabela do item diferente da do orçamento exige 017.36; líquido abaixo do mínimo
 * (desconto máximo do produto/tabela/unidade ou da forma, promoção) exige 017.14 ou a liberação do supervisor (422 com
 * o que passou do limite). Grava PRECO_TABELA e TOTAL_MINIMO de cada item, como o desktop.
 *
 * Impostos (etapa 6C do cálculo de impostos, docs/fiscal/08_etapa6_proposta.md): a API recalcula na gravação, dentro da
 * mesma transação, pelo serviço de tributação (services/fiscal/tributacao, o mesmo do POST /fiscal/impostos) e ignora
 * os impostos que a tela ou o aplicativo mandarem (decisão 7). Grava a transação (cad_orca.TRANSACAO: o parâmetro da
 * empresa, senão a escolhida; a edição mantém a gravada — decisões 5 e 6), o consumidor final, a presença no índice do
 * desktop (9 → 6, decisão 10), os totais de impostos e o TOTAL_GERAL pela fórmula do desktop (decisão 11), as regras e
 * alíquotas de cada item em pro_orca/ser_orca e o IBS/CBS em pro_orca_ibscbs/ser_orca_ibscbs (decisão 12; mapeamento em
 * services/vendas/pedido_impostos.js). Transação obrigatória só para finalizar. Pedido aprovado não recalcula (17).
 *
 * Previsão de viagem (chamado 51693, services/vendas/previsao_viagem): orçamento (TIPO 1) em aberto, com a 017.80 e o
 * parâmetro "Previsão de viagens". O corpo traz `previsao_viagem` (null apaga) e os produtos com o unitário SEM frete;
 * depois das conferências de preço, o CIF rateia o frete no unitário (pro_orca.VALOR_PREVISAO_FRETE_UNITARIO, como o
 * desktop) e FOB/Outro põem o total em VALOR_FRETE, antes dos impostos. Produtos no corpo sem a previsão (aplicativo):
 * o frete embutido sai do unitário lido e a previsão gravada é rateada de novo.
 *
 * Travas comerciais (22/12/2026, pedido_venda_travas.js): carteira do vendedor (001.18), validade (`data_validade`, 017.66 e
 * 017.67), estoque ao gravar e ao finalizar, e bloqueio do cliente ao finalizar (017.21). O que o usuário pode confirmar
 * volta em 422 { codigo: 'confirmar_travas', confirmacoes } e é mandado de novo em `confirmacoes: [chaves]`. Também: cliente
 * com orçamento vencido (017.71), custo zerado e margem mínima ao finalizar (017.38), unidade do produto (017.65) e
 * endereço de entrega (`entrega`, 017.32 e 019.29; pedido_venda_entrega.js).
 */

const P = () => bancoEmpresa.prefixo();
const pub = () => `${P()}_publico`;
const prin = () => `${P()}_principal`;

// Corpo -> coluna de cad_orca: [coluna, tipo, tamanho/opções]
const CABECALHO = {
	id_interna: ['ID_INTERNA', 'texto', 30],
	filial_id: ['FILIAL', 'codigo'], cliente_id: ['CLIENTE', 'codigo'], vendedor_id: ['VENDEDOR', 'codigo'], setor_id: ['SETOR', 'codigo'],
	centro_custo_id: ['DEPART', 'codigo'], projeto_id: ['ID_PROJETO', 'codigo'], atividade_id: ['ID_ATIVIDADE', 'codigo'], tabela_id: ['TABELA_PRECO_ID', 'codigo'], tipo_pedido_id: ['TIPO_PEDIDO', 'codigo'],
	forma_pagamento_id: ['FORMA_PAGAMENTO', 'codigo'], serie_id: ['SERIE', 'codigo'], transportadora_id: ['TRANSPORTADORA', 'codigo'],
	intermediador_marketplace_id: ['MARKETPLACE_INTERMEDIADOR_ID', 'codigo'], intermediador_pagamento_id: ['INTERMEDIADOR_PAGAMENTO_ID', 'codigo'],
	contato: ['CONTATO', 'texto', 100], previsao_entrega: ['PREVISAO_ENTREGA', 'data'],
	// Validade: só do orçamento (TIPO 1); ausente no novo = cadastro + dias da empresa; mudar exige 017.66 (pedido_venda_travas.js)
	data_validade: ['DATA_VALIDADE', 'data'],
	observacoes: ['OBSERVACOES', 'texto', 60000], observacoes2: ['OBSERVACOES2', 'texto', 60000], complemento: ['COMPLEMENTO', 'texto', 255],
	// Frete e volumes
	frete: ['FRETE', 'opcao', ['C', 'F', 'T', 'R', 'D', 'S']], valor_frete: ['VALOR_FRETE', 'valor'], valor_seguro: ['VALOR_SEGURO', 'valor'],
	// Cotação de frete Datafrete (CadOrcamentos.pas sbConsultarDataFreteClick): número da cotação escolhida e o valor
	// cotado (com o parâmetro VALOR_FRETE_CONSULTA_API = N, o frete do pedido fica zerado e o cotado só aqui)
	cotacao_datafrete_id: ['COTACAO_DATAFRETE_ID', 'texto', 50], valor_frete_api: ['VALOR_FRETE_API', 'valor'],
	quantidade: ['QUANTIDADE', 'valor'], quantidade_fiscal: ['QUANTIDADE_FISCAL', 'valor'],
	especie: ['ESPECIE', 'texto', 20], marca: ['MARCA', 'texto', 20], numero: ['NUMERO', 'texto', 20],
	placa_veiculo: ['PLACA_VEICULO', 'texto', 8], estado_veiculo: ['ESTADO_VEICULO', 'texto', 2], rntc_veiculo: ['RNTC_VEICULO', 'texto', 20],
	placa_reboque_1: ['PLACA_REBOQUE_1', 'texto', 8], estado_reboque_1: ['ESTADO_REBOQUE_1', 'texto', 2], rntc_reboque_1: ['RNTC_REBOQUE_1', 'texto', 20],
	placa_reboque_2: ['PLACA_REBOQUE_2', 'texto', 8], estado_reboque_2: ['ESTADO_REBOQUE_2', 'texto', 2], rntc_reboque_2: ['RNTC_REBOQUE_2', 'texto', 20],
	// Despesas e caixas dos impostos (os valores dos impostos são calculados pela API: services/vendas/pedido_impostos.js;
	// os que a tela mandar — base_ipi, total_ipi, valor_icms_sub... — são ignorados)
	outras_despesas: ['OUTRAS_DESPESAS', 'valor'], adic_financeiro: ['ADIC_FINANCEIRO', 'valor'],
	per_desconto_produto: ['PER_DESCONTO_PRODUTO', 'valor'], per_desconto_servico: ['PER_DESCONTO_SERVICO', 'valor'],
	tributos: ['TRIBUTOS', 'sn'], subtr_irff: ['SUBTR_IRRF', 'sn'], subtr_inss: ['SUBTR_INSS', 'sn'],
	subtr_issqn: ['SUBTR_ISSQN', 'sn'], subtr_csll: ['SUBTR_CSLL', 'sn'],
	// Ordem de serviço
	ext_int_os: ['EXT_INT_OS', 'opcao', ['E', 'I']], tipo_os: ['TIPO_OS', 'codigo'],
	tecnico_orcamento_os_id: ['TECNICO_ORCAMENTO_OS_ID', 'codigo'], tecnico_execucao_os_id: ['TECNICO_EXECUCAO_OS_ID', 'codigo'],
	data_inicio: ['DATA_INICIO', 'data'], hora_inicio: ['HORA_INICIO', 'hora'], data_termino: ['DATA_TERMINO', 'data'], hora_termino: ['HORA_TERMINO', 'hora'],
	cod_prod_os: ['COD_PROD_OS', 'codigo'], caminho_fotos: ['CAMINHO_FOTOS', 'texto', 60000],
	// Contrato (TIPO 4; CadOrcamentos.pas Tag 4, aba Contrato)
	inicio_vigencia: ['INICIO_VIGENCIA', 'data'], fim_vigencia: ['FIM_VIGENCIA', 'data'],
	periodicidade: ['FORMA_PAGTO_CONTRATO', 'opcao', ['Q', 'M', 'B', 'T', 'S', 'A']], dia_vencimento: ['INTERVALO_PARCELAS', 'codigo'],
	dia_limite: ['DIA_LIMITE_PARCELAS_CONTRATO', 'codigo'], desconto_vencimento: ['DESC_CONTR', 'valor'], data_fechamento: ['DATA_FECHAMENTO_CONTRATO', 'data'],
	cliente_financeiro_id: ['CLIENTE_FINANC', 'codigo'], responsavel_financeiro_id: ['CODIGO_RESPONSAVEL_FINANCEIRO', 'codigo'],
	represent_legal: ['REPRESENT_LEGAL', 'texto', 100], cpf_repres: ['CPF_REPRES', 'texto', 20], rg_repres: ['RG_REPRES', 'texto', 20],
	testemunha_1: ['TESTEMUNHA_1', 'texto', 100], cpf_test_1: ['CPF_TEST_1', 'texto', 20], rg_test_1: ['RG_TEST_1', 'texto', 20],
	testemunha_2: ['TESTEMUNHA_2', 'texto', 100], cpf_test_2: ['CPF_TEST_2', 'texto', 20], rg_test_2: ['RG_TEST_2', 'texto', 20],
	// CRM (Etapa 3b das oportunidades): oportunidade que gerou o registro e a origem (evento, mídia, campanha), como o
	// "Gerar orçamento/contrato/O.S." do desktop (u_consultaoportunidade.pas). Ausentes no corpo: a inclusão grava 0 (sem
	// vínculo, como o desktop) e a alteração mantém o gravado; códigos conferidos em validarCodigos (422).
	crm: ['CRM', 'codigo'], evento: ['EVENTO', 'codigo'], midia: ['MIDIA', 'codigo'], campanha: ['CAMPANHA', 'codigo'],
};
const CAMPOS_CONTRATO = ['inicio_vigencia', 'fim_vigencia', 'periodicidade', 'dia_vencimento', 'dia_limite', 'desconto_vencimento', 'data_fechamento',
	'cliente_financeiro_id', 'responsavel_financeiro_id', 'represent_legal', 'cpf_repres', 'rg_repres', 'testemunha_1', 'cpf_test_1', 'rg_test_1',
	'testemunha_2', 'cpf_test_2', 'rg_test_2'];
// Campos de cada tipo: OS só na OS, contrato só no contrato
const camposDoTipo = (os, contrato) => Object.keys(CABECALHO).filter((c) => (c !== 'data_validade' || (!os && !contrato)) && (os || !CAMPOS_OS.includes(c)) && (contrato || !CAMPOS_CONTRATO.includes(c)));
const CAMPOS_OS = ['ext_int_os', 'tipo_os', 'tecnico_orcamento_os_id', 'tecnico_execucao_os_id', 'data_inicio', 'hora_inicio', 'data_termino', 'hora_termino', 'cod_prod_os', 'caminho_fotos'];
// Pedido aprovado: só o que não mexe em valores, itens nem pagamento
const DADOS_GERAIS = [
	'contato', 'previsao_entrega', 'observacoes', 'observacoes2', 'complemento', 'frete', 'transportadora_id', 'quantidade', 'quantidade_fiscal',
	'especie', 'marca', 'numero', 'placa_veiculo', 'estado_veiculo', 'rntc_veiculo', 'placa_reboque_1', 'estado_reboque_1', 'rntc_reboque_1',
	'placa_reboque_2', 'estado_reboque_2', 'rntc_reboque_2', 'cotacao_datafrete_id', 'valor_frete_api',
];

// Dados do item que vêm do corpo além de produto/quantidade/valores (os impostos do item são calculados pela API)
const EXTRAS_ITEM = { peso: ['PESO', 'valor'] };

const ROTULOS = {
	situacao: 'Situação', cliente: 'Cliente', vendedor: 'Vendedor', filial: 'Empresa', setor: 'Setor de estoque', forma_pagamento: 'Forma de pagamento',
	previsao_entrega: 'Previsão de entrega', data_validade: 'Validade', endereco_entrega: 'Endereço de entrega', contato: 'Contato', observacoes: 'Observações', total_produtos: 'Total dos produtos',
	total_servicos: 'Total dos serviços', descontos: 'Descontos', total_geral: 'Total geral', itens: 'Produtos', servicos: 'Serviços', parcelas: 'Parcelas',
	frete: 'Frete', transportadora: 'Transportadora', cotacao_datafrete: 'Cotação Datafrete', valor_frete_api: 'Frete cotado (Datafrete)', projeto: 'Projeto', atividade: 'Atividade', tipo_os: 'Tipo de OS', tecnicos: 'Técnicos', ext_int_os: 'Local da OS',
	transacao: 'Transação', consumidor_final: 'Consumidor final', indicador_presenca: 'Indicador de presença', tributos: 'Calcular tributos',
	ipi: 'IPI', icms_st: 'ICMS ST', fcp_st: 'FCP ST',
	inicio_vigencia: 'Início da vigência', fim_vigencia: 'Fim da vigência', periodicidade: 'Periodicidade', dia_vencimento: 'Dia de vencimento',
	dia_limite: 'Dia limite', desconto_vencimento: 'Desconto até o vencimento', data_fechamento: 'Data de fechamento',
	cliente_financeiro: 'Cliente financeiro', responsavel_financeiro: 'Responsável financeiro', represent_legal: 'Representante legal',
	testemunhas: 'Testemunhas', oportunidade: 'Oportunidade do CRM', previsao_viagem: 'Previsão de viagem',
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
	await confere(cab.ID_PROJETO, `SELECT 1 FROM ${pub()}.projeto WHERE ID_PROJETO = :codigo`, 'o projeto', false);
	await confere(cab.TRANSPORTADORA, `SELECT 1 FROM ${pub()}.cad_forn WHERE CODIGO = :codigo`, 'a transportadora', false);
	await confere(cab.TIPO_OS, `SELECT 1 FROM ${pub()}.tipos_os WHERE CODIGO = :codigo`, 'o tipo de OS', false);
	await confere(cab.TECNICO_ORCAMENTO_OS_ID, `SELECT 1 FROM ${pub()}.cad_vend WHERE CODIGO = :codigo`, 'o técnico do orçamento', false);
	await confere(cab.TECNICO_EXECUCAO_OS_ID, `SELECT 1 FROM ${pub()}.cad_vend WHERE CODIGO = :codigo`, 'o técnico da execução', false);
	await confere(cab.CLIENTE_FINANC, `SELECT 1 FROM ${pub()}.cad_clie WHERE CODIGO = :codigo`, 'o cliente financeiro', false);
	await confere(cab.CODIGO_RESPONSAVEL_FINANCEIRO, `SELECT 1 FROM ${pub()}.cad_clie WHERE CODIGO = :codigo`, 'o responsável financeiro', false);
	await confere(cab.CRM, `SELECT 1 FROM ${prin()}.crm_oportunidade WHERE ID_OPORTUNIDADE = :codigo`, 'a oportunidade', false);
	await confere(cab.EVENTO, `SELECT 1 FROM ${prin()}.crm_eventos WHERE id = :codigo`, 'o evento', false);
	await confere(cab.MIDIA, `SELECT 1 FROM ${prin()}.crm_midias WHERE id = :codigo`, 'a mídia', false);
	await confere(cab.CAMPANHA, `SELECT 1 FROM ${prin()}.crm_campanhas WHERE id = :codigo`, 'a campanha', false);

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
			quantidade: valorNumero(p.quantidade), unitario: valorNumero(p.unitario), desconto: valorNumero(p.desconto), extras: {},
		};
		if (!item.produto) erros.push(`Produto da linha ${i + 1} sem código.`);
		if (!(item.quantidade > 0)) erros.push(`Informe a quantidade do produto ${item.produto || i + 1}.`);
		if (!(item.unitario >= 0)) erros.push(`Valor unitário inválido no produto ${item.produto || i + 1}.`);
		if (!(item.desconto >= 0)) item.desconto = 0;
		item.bruto = arred(item.quantidade * item.unitario);
		if (item.desconto > item.bruto + 0.005) erros.push(`O desconto do produto ${item.produto} é maior que o valor do item.`);
		for (const [chave, def] of Object.entries(EXTRAS_ITEM)) if (p[chave] !== undefined) item.extras[def[0]] = converter(chave, def, p[chave], erros);
		// Unidade do item (sigla de unid_prod e/ou o ITEM dela): conferida e resolvida em resolverUnidades; ausente = a
		// unidade de venda padrão (item novo) ou a gravada (item existente), como antes
		const sigla = vazio(p.unidade) ? '' : String(p.unidade).trim().toUpperCase();
		const itemUnid = parseInt(p.item_unid, 10) || 0;
		if (sigla || itemUnid) item.unidadeInformada = { sigla, item: itemUnid };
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
	// Proporcional ao líquido de cada item sobre a diferença inteira (antes usava o que ainda faltava ratear, e os
	// primeiros itens levavam mais que a parte deles); a sobra de arredondamento fica no último
	const diferenca = resto;
	itens.forEach((item, n) => {
		const parte = n === itens.length - 1 ? resto : arred(diferenca * ((item.bruto - item.desconto) / base));
		const aplicado = Math.max(-item.desconto, Math.min(parte, item.bruto - item.desconto));
		item.desconto = arred(item.desconto + aplicado);
		resto = arred(resto - aplicado);
	});
}

/** Totais brutos dos itens (TOTAL_GERAL vem do cálculo dos impostos: calcularImpostos). */
function totais(produtos, servicos) {
	return {
		TOTAL_PRODUTOS: arred(produtos.reduce((s, i) => s + i.bruto, 0)),
		DESC_PROD: arred(produtos.reduce((s, i) => s + i.desconto, 0)),
		TOTAL_SERVICOS: arred(servicos.reduce((s, i) => s + i.bruto, 0)),
		DESC_SERV: arred(servicos.reduce((s, i) => s + i.desconto, 0)),
	};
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

/**
 * Unidade informada em cada produto (sigla e/ou ITEM de unid_prod): precisa ser uma unidade do produto, e a quantidade
 * respeita a unidade (FRACIONAVEL = 'N' só inteiro; services/estoque/unidades.js). Grava em item.unidade
 * { item, sigla, fv, fq } — o preço do item sai nessa unidade (pedido_venda_precos.js) e pro_orca grava UNIDADE,
 * ITEM_UNID, FATOR_VAL e FATOR_QTDE dela. Problemas vão para `erros` (422).
 */
async function resolverUnidades(produtos, erros) {
	const comUnidade = (produtos || []).filter((p) => p.unidadeInformada && p.produto);
	if (!comUnidade.length) return;
	const codigos = [...new Set(comUnidade.map((p) => p.produto))];
	const linhas = await consultar(`
		SELECT PRODUTO p, TRIM(SIGLA) sigla, ITEM item, FATOR_VAL fv, FATOR_QTDE fq, FRACIONAVEL fr FROM ${pub()}.unid_prod
		 WHERE PRODUTO IN (:codigos) ORDER BY PRODUTO, ITEM`, { codigos });
	const unidadesEstoque = require('../../services/estoque/unidades');
	for (const p of comUnidade) {
		const { sigla, item } = p.unidadeInformada;
		const doProduto = linhas.filter((l) => Number(l.p) === p.produto);
		const u = doProduto.find((l) => (!item || Number(l.item) === item) && (!sigla || String(l.sigla || '').toUpperCase() === sigla));
		if (!u) {
			const existentes = doProduto.map((l) => String(l.sigla || '').trim()).filter(Boolean);
			erros.push(`A unidade ${sigla || `(item ${item})`} não é uma unidade do produto ${p.produto} (item ${p.sequencia})${existentes.length ? `; use ${existentes.join(', ')}` : ''}.`);
			continue;
		}
		const msg = unidadesEstoque.conferirQuantidade({ quantidade: p.quantidade, unidade: { sigla: u.sigla, fracionavel: u.fr }, rotulo: `A quantidade do produto ${p.produto} (item ${p.sequencia})` });
		if (msg) erros.push(msg);
		p.unidade = { item: Number(u.item) || 1, sigla: String(u.sigla || '').trim(), fv: numero(u.fv) || 1, fq: numero(u.fq) || 1 };
	}
}

/** Itens novos como gravarProdutos vai gravar, para a conta corrente do vendedor (services/vendas/conta_corrente_vendedor/saldo.js). */
async function itensContaVendedor(produtos, tabela) {
	const unidades = await unidadesPadrao(produtos.filter((p) => !p.unidade));
	return produtos.map((p) => {
		const u = p.unidade || unidades.get(p.produto) || {};
		return {
			produto: p.produto, quantidade: p.quantidade, unitario: p.unitario, desconto: p.desconto, preco_tabela: p.preco ? p.preco.preco_tabela : p.unitario,
			tabela_preco: p.tabela || tabela || 0, fator_val: numero(u.fv) || 1, fator_qtde: numero(u.fq) || 1,
		};
	});
}

/** Sincroniza pro_orca por sequência: atualiza, inclui e remove; nunca mexe em separado/movimentado/faturado. */
async function gravarProdutos(codigo, produtos, tabela, transaction, erros) {
	const existentes = await consultar(`
		SELECT SEQUENCIA s, PRODUTO p, QTDE_SEPARADA sep, QTDE_MOV mov, QTDE_FATURADA fat, ITEM_UNID iu FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`,
	{ codigo }, transaction);
	const porSeq = new Map(existentes.map((e) => [Number(e.s), e]));
	const novos = new Set(produtos.map((p) => p.sequencia));
	for (const e of existentes) {
		const emUso = numero(e.sep) + numero(e.mov) + numero(e.fat) > 0;
		const pedido = produtos.find((p) => p.sequencia === Number(e.s));
		if (emUso && (!pedido || pedido.produto !== Number(e.p))) erros.push(`O produto ${e.p} (item ${e.s}) já foi separado ou faturado e não pode ser removido nem trocado.`);
		else if (emUso && pedido.quantidade < Math.max(numero(e.sep), numero(e.fat)) - 0.0000001) erros.push(`A quantidade do produto ${e.p} (item ${e.s}) não pode ficar abaixo do já separado ou faturado.`);
		else if (emUso && pedido.unidade && pedido.unidade.item !== Number(e.iu)) erros.push(`A unidade do produto ${e.p} (item ${e.s}) não pode ser trocada: o item já foi separado ou faturado.`);
	}
	if (erros.length) return;
	const entrando = produtos.filter((p) => !porSeq.has(p.sequencia) || Number(porSeq.get(p.sequencia).p) !== p.produto);
	const unidades = await unidadesPadrao(entrando.filter((p) => !p.unidade));
	// Custo do item novo, como o desktop grava ao incluir (base da margem do relatório; antes ficava zero)
	// Item gravado com a unidade trocada: o custo por unidade vendida muda junto
	const trocouUnidade = (p) => !!p.unidade && porSeq.has(p.sequencia) && Number(porSeq.get(p.sequencia).p) === p.produto && Number(porSeq.get(p.sequencia).iu) !== p.unidade.item;
	const semCusto = [...entrando, ...produtos.filter(trocouUnidade)];
	const custos = semCusto.length ? await custoItem.carregar({ produtos: semCusto.map((p) => p.produto) }, transaction) : null;
	const custoDe = (p, fatorQtde) => {
		const c = custoItem.custoDoItem(custos && custos.produtos.get(p.produto), { indice: custos && custos.indice, fatorQtde });
		return { CUSTO_MEDIO: c.custo_medio, ULT_CUSTO: c.ult_custo };
	};
	for (const p of produtos) {
		const valores = {
			PRODUTO: p.produto, QUANTIDADE: arred(p.quantidade, 7), UNITARIO: arred(p.unitario, 7), DESCONTO: p.desconto,
			TOTAL_LIQ: arred(p.bruto - p.desconto), TABELA: p.tabela || tabela || 0, ...(p.extras || {}),
			// Preço do cliente (services/precos/venda.js) e o total mínimo, como o desktop grava (conferidos na finalização)
			...(p.preco ? { PRECO_TABELA: arred(p.preco.preco_tabela, 7), TOTAL_MINIMO: arred(p.totalMinimo || 0) } : {}),
		};
		const atual = porSeq.get(p.sequencia);
		// Unidade informada no corpo (resolverUnidades): troca a do item gravado; sem ela, a gravada continua
		const unidadeInformada = p.unidade ? {
			UNIDADE: paraLatin1(p.unidade.sigla).slice(0, 6), ITEM_UNID: p.unidade.item, FATOR_VAL: p.unidade.fv, FATOR_QTDE: p.unidade.fq,
		} : null;
		if (atual && Number(atual.p) === p.produto) {
			const trocaUnidade = trocouUnidade(p) ? { ...unidadeInformada, ...custoDe(p, p.unidade.fq) } : {};
			await atualizar('pro_orca', { ...valores, ...trocaUnidade }, { ORCAMENTO: codigo, SEQUENCIA: p.sequencia }, transaction);
		} else {
			if (atual) await executar(`DELETE FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`, { codigo, s: p.sequencia }, transaction);
			const u = p.unidade ? { sigla: p.unidade.sigla, item: p.unidade.item, fv: p.unidade.fv, fq: p.unidade.fq } : unidades.get(p.produto);
			await inserir('pro_orca', {
				ORCAMENTO: codigo, SEQUENCIA: p.sequencia, ...valores, UNIDADE: u ? paraLatin1(u.sigla).slice(0, 6) : 'UND', ITEM_UNID: u ? u.item : 1,
				...custoDe(p, u ? u.fq : 1),
				FATOR_VAL: u ? u.fv : 1, FATOR_QTDE: u ? u.fq : 1, UNIT_ORIG: arred(p.unitario, 7), PRECO_TABELA: arred(p.preco ? p.preco.preco_tabela : p.unitario, 7),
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
	const entrando = servicos.filter((s) => !porSeq.has(s.sequencia) || Number(porSeq.get(s.sequencia).v) !== s.servico);
	const custos = entrando.length ? await custoItem.carregar({ servicos: entrando.map((s) => s.servico) }, transaction) : null;
	for (const s of servicos) {
		const valores = { SERVICO: s.servico, QUANTIDADE: arred(s.quantidade), UNITARIO: arred(s.unitario), DESCONTO: s.desconto };
		if (s.complemento !== undefined) valores.COMPLEMENTO = paraLatin1(s.complemento).slice(0, 255);
		const atual = porSeq.get(s.sequencia);
		if (atual && Number(atual.v) === s.servico) {
			await atualizar('ser_orca', valores, { ORCAMENTO: codigo, SEQUENCIA: s.sequencia }, transaction);
		} else {
			if (atual) await executar(`DELETE FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`, { codigo, s: s.sequencia }, transaction);
			const custo = custoItem.custoDoItem(custos && custos.servicos.get(s.servico));
			await inserir('ser_orca', {
				ORCAMENTO: codigo, SEQUENCIA: s.sequencia, COMPLEMENTO: '', UNIT_ORIG: arred(s.unitario), PRECO_TABELA: arred(s.preco ? s.preco.preco_tabela : s.unitario),
				CUSTO_MEDIO: arred(custo.custo_medio), ULT_CUSTO: arred(custo.ult_custo), ...valores,
			}, transaction);
		}
	}
	const remover = existentes.map((e) => Number(e.s)).filter((sq) => !servicos.some((s) => s.sequencia === sq));
	if (remover.length) await executar(`DELETE FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA IN (:remover)`, { codigo, remover }, transaction);
}

/** Vencimento das parcelas: ano de 2020 em diante; numa alteração, a data que já estava no pedido continua aceita. */
async function conferirVencimentos(codigo, parcelas, erros) {
	const fora = (parcelas || []).filter((p) => vencimentos.erro(p.vencimento));
	if (!fora.length) return;
	const gravados = codigo
		? (await consultar(`SELECT DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento FROM ${prin()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo })).map((g) => g.vencimento) : [];
	for (const p of fora) {
		const e = vencimentos.erro(p.vencimento, gravados);
		if (e) erros.push(`Parcela ${p.parcela}: ${e}`);
	}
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
		       IF(c.DATA_VALIDADE > '1900-01-01', DATE_FORMAT(c.DATA_VALIDADE, '%Y-%m-%d'), NULL) data_validade,
		       CONCAT_WS(', ', NULLIF(TRIM(c.ENDERECO_CLI), ''), NULLIF(TRIM(c.NUMERO_CLI), ''), NULLIF(TRIM(c.COMPLEMENTO_CLI), ''), NULLIF(TRIM(c.BAIRRO_CLI), ''),
		         NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE_CLI), ''), NULLIF(TRIM(c.ESTADO_CLI), '')), ''), NULLIF(TRIM(c.CEP_CLI), '')) endereco_entrega,
		       TRIM(c.CONTATO) contato, CAST(c.OBSERVACOES AS CHAR) observacoes, c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos,
		       c.DESC_PROD + c.DESC_SERV descontos, c.TOTAL_GERAL total_geral, c.FRETE frete, c.TRANSPORTADORA transportadora,
		       IFNULL(c.COTACAO_DATAFRETE_ID, '') cotacao_datafrete, IFNULL(c.VALOR_FRETE_API, 0) valor_frete_api,
		       IF(c.ID_PROJETO > 0, CONCAT(c.ID_PROJETO, ' - ', TRIM(pj.DESCRICAO)), '') projeto,
		       IF(c.ID_ATIVIDADE > 0, CONCAT(c.ID_ATIVIDADE, ' - ', TRIM(pa.DESCRICAO)), '') atividade,
		       c.TIPO_OS tipo_os, CONCAT(c.TECNICO_ORCAMENTO_OS_ID, '/', c.TECNICO_EXECUCAO_OS_ID) tecnicos, c.EXT_INT_OS ext_int_os,
		       c.TRANSACAO transacao, TRIM(tr.NOME) transacao_nome, c.CONSUMIDOR_FINAL consumidor_final, c.INDICADOR_PRESENCA indicador_presenca,
		       c.TRIBUTOS tributos, c.TOTAL_IPI ipi, c.VALOR_ICMS_SUB icms_st, c.VALOR_FCPST fcp_st,
		       IF(c.INICIO_VIGENCIA > '1900-01-01', DATE_FORMAT(c.INICIO_VIGENCIA, '%d/%m/%Y'), '') inicio_vigencia,
		       IF(c.FIM_VIGENCIA > '1900-01-01', DATE_FORMAT(c.FIM_VIGENCIA, '%d/%m/%Y'), '') fim_vigencia, c.FORMA_PAGTO_CONTRATO periodicidade,
		       IF(c.DIA_INTERVALO = 'D', c.INTERVALO_PARCELAS, '') dia_vencimento, c.DIA_LIMITE_PARCELAS_CONTRATO dia_limite, c.DESC_CONTR desconto_vencimento,
		       IF(c.DATA_FECHAMENTO_CONTRATO > '1900-01-01', DATE_FORMAT(c.DATA_FECHAMENTO_CONTRATO, '%d/%m/%Y'), '') data_fechamento,
		       c.CLIENTE_FINANC cliente_financeiro, c.CODIGO_RESPONSAVEL_FINANCEIRO responsavel_financeiro, TRIM(c.REPRESENT_LEGAL) represent_legal,
		       CONCAT_WS(' / ', NULLIF(TRIM(c.TESTEMUNHA_1), ''), NULLIF(TRIM(c.TESTEMUNHA_2), '')) testemunhas, c.TIPO tipo_registro,
		       IF(c.CRM > 0, c.CRM, '') oportunidade,
		       (SELECT GROUP_CONCAT(CONCAT(p.PRODUTO, ' × ', ROUND(p.QUANTIDADE, 3)) ORDER BY p.SEQUENCIA SEPARATOR '; ') FROM ${prin()}.pro_orca p WHERE p.ORCAMENTO = c.CODIGO) itens,
		       (SELECT GROUP_CONCAT(CONCAT(s.SERVICO, ' × ', ROUND(s.QUANTIDADE, 2)) ORDER BY s.SEQUENCIA SEPARATOR '; ') FROM ${prin()}.ser_orca s WHERE s.ORCAMENTO = c.CODIGO) servicos,
		       (SELECT GROUP_CONCAT(CONCAT(x.PARCELA, ': ', x.VALOR, ' em ', DATE_FORMAT(x.VENCIMENTO, '%d/%m/%Y')) ORDER BY x.PARCELA SEPARATOR '; ') FROM ${prin()}.par_orca x WHERE x.ORCAMENTO = c.CODIGO) parcelas
		  FROM ${prin()}.cad_orca c LEFT JOIN ${pub()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
		  LEFT JOIN ${prin()}.transacoes tr ON tr.FILIAL = c.FILIAL AND tr.CODIGO = c.TRANSACAO AND c.TRANSACAO > 0
		  LEFT JOIN ${pub()}.projeto pj ON pj.ID_PROJETO = c.ID_PROJETO AND c.ID_PROJETO > 0
		  LEFT JOIN ${pub()}.projeto_atividades pa ON pa.ID_ATIVIDADE = c.ID_ATIVIDADE AND c.ID_ATIVIDADE > 0
		 WHERE c.CODIGO = :codigo`, { codigo }, transaction);
	if (!c) return null;
	const previsao = (await previsaoViagem.estrutura()).tabelas ? previsaoViagem.textoLog(await previsaoViagem.ler(codigo, transaction)) : '';
	return {
		...c, previsao_viagem: previsao || undefined, situacao: SITUACOES[c.situacao] || c.situacao, cliente: `${c.cliente} - ${c.cliente_nome || ''}`.trim(), cliente_nome: undefined,
		previsao_entrega: dataBr(c.previsao_entrega), data_validade: c.data_validade ? dataBr(c.data_validade) : '', total_produtos: numero(c.total_produtos), total_servicos: numero(c.total_servicos),
		descontos: numero(c.descontos), total_geral: numero(c.total_geral), valor_frete_api: numero(c.valor_frete_api),
		transacao: Number(c.transacao) > 0 ? `${c.transacao} - ${c.transacao_nome || ''}`.trim() : 'Sem transação', transacao_nome: undefined,
		consumidor_final: c.consumidor_final === 'S' ? 'Sim' : 'Não',
		indicador_presenca: impostosPedido.ROTULOS_PRESENCA[impostosPedido.presencaParaTela(c.indicador_presenca)] || String(c.indicador_presenca ?? ''),
		tributos: c.tributos === 'N' ? 'Não' : 'Sim', ipi: numero(c.ipi), icms_st: numero(c.icms_st), fcp_st: numero(c.fcp_st),
		// Campos do contrato só no log do contrato
		...(String(c.tipo_registro) === '4' ? {} : Object.fromEntries(['inicio_vigencia', 'fim_vigencia', 'periodicidade', 'dia_vencimento', 'dia_limite', 'desconto_vencimento',
			'data_fechamento', 'cliente_financeiro', 'responsavel_financeiro', 'represent_legal', 'testemunhas'].map((k) => [k, undefined]))),
		...(String(c.tipo_registro) === '4' ? { desconto_vencimento: numero(c.desconto_vencimento) } : {}), tipo_registro: undefined,
	};
}

/* ---------- impostos (etapa 6C do cálculo de impostos) ---------- */

/**
 * Transação, presença e consumidor final do corpo, resolvidos e conferidos antes de abrir a transação do banco
 * (decisões 5, 6 e 10). `gravado` = linha atual de cad_orca na edição (FILIAL, TRANSACAO).
 */
async function resolverFiscal(req, { corpo, filial, gravado = null, finalizar }, erros) {
	let informada = 0;
	if (corpo.transacao !== undefined && corpo.transacao !== null && String(corpo.transacao).trim() !== '') {
		informada = parseInt(helper.verificarDecodificarPk(corpo.transacao), 10);
		if (!(informada >= 0)) { erros.push('Transação inválida.'); informada = 0; }
	}
	// Empresa trocada na edição: a transação gravada era da outra empresa; vale como num registro novo
	const edicao = !!gravado && Number(gravado.FILIAL) === Number(filial);
	const parametro = Number(filial) > 0 ? await transacaoVenda.codigoDoParametro(filial) : 0;
	const r = transacaoVenda.resolver({ parametro, informada, gravada: gravado ? gravado.TRANSACAO : 0, edicao });
	if (r.codigo && r.origem !== 'gravada' && Number(filial) > 0) {
		const problemas = await transacaoVenda.validar({ codigo: r.codigo, filial, req, conferirVendedor: r.origem === 'informada' });
		erros.push(...problemas.map((x) => (r.origem === 'parametro' ? `${x} Corrija a transação padrão em Empresas > Parâmetros da empresa > Vendas.` : x)));
	}
	if (finalizar && !r.codigo) erros.push('Escolha a transação para finalizar (ou preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas).');
	let presenca = null;
	if (corpo.indicador_presenca !== undefined) {
		presenca = impostosPedido.presencaDoCorpo(corpo.indicador_presenca);
		if (presenca === false) { erros.push('Indicador de presença inválido (use 0 a 5 ou 9).'); presenca = null; }
	}
	let consumidor = null;
	if (corpo.consumidor_final !== undefined) {
		consumidor = impostosPedido.consumidorDoCorpo(corpo.consumidor_final);
		if (consumidor === false) { erros.push('Consumidor final inválido (use S ou N).'); consumidor = null; }
	}
	return { transacao: r.codigo, origemTransacao: r.origem, presenca, consumidor };
}

async function consumidorDoCadastro(cliente, transaction) {
	if (!Number(cliente)) return 'N';
	const [c] = await consultar(`SELECT CONSUMIDOR_FINAL cf FROM ${pub()}.cad_clie WHERE CODIGO = :cliente`, { cliente: Number(cliente) }, transaction);
	return c && String(c.cf || '').trim().toUpperCase() === 'S' ? 'S' : 'N';
}

/**
 * Recalcula os impostos do pedido pelo serviço de tributação, na transação do banco (decisão 7: os impostos do corpo
 * são ignorados). `efetivo` = cabeçalho como fica gravado (o enviado sobre o gravado); `gravado` = linha atual na edição.
 * Devolve as colunas de cad_orca, as de cada item (por sequência), o TOTAL_GERAL e os avisos do cálculo.
 * Erro de cálculo (transação/cliente/produto) = 422 com os problemas.
 */
async function calcularImpostos(req, { efetivo, produtos, servicos, fiscal, gravado = null, transaction }) {
	const despesas = { frete: numero(efetivo.VALOR_FRETE), seguro: numero(efetivo.VALOR_SEGURO), outras: numero(efetivo.OUTRAS_DESPESAS) };
	const clienteMudou = !!gravado && Number(efetivo.CLIENTE) !== Number(gravado.CLIENTE);
	// Consumidor final: o informado; na edição sem troca de cliente, o gravado; senão o do cadastro do cliente
	let consumidor = fiscal.consumidor;
	if (!consumidor && gravado && !clienteMudou && ['S', 'N'].includes(gravado.CONSUMIDOR_FINAL)) consumidor = gravado.CONSUMIDOR_FINAL;
	// Presença (código da NF-e): a informada; na edição, a gravada (índice do desktop); senão a do cliente/empresa
	let presenca = fiscal.presenca ? fiscal.presenca.nfe : null;
	if (presenca === null && gravado && !clienteMudou) presenca = impostosPedido.presencaParaTela(gravado.INDICADOR_PRESENCA);
	const cabecalho = { TRANSACAO: Number(fiscal.transacao) || 0 };
	if (!produtos.length && !servicos.length) {
		// Sem itens: impostos zerados (a caixa "Tributos" desmarcada vai ao cálculo — ponto 14 do fiscal)
		Object.assign(cabecalho, impostosPedido.CABECALHO_ZERADO, { CONSUMIDOR_FINAL: consumidor || await consumidorDoCadastro(efetivo.CLIENTE, transaction) });
		if (presenca !== null) cabecalho.INDICADOR_PRESENCA = codigosFiscais.indiceDaPresenca(presenca);
		return {
			cabecalho,
			produtos: new Map(produtos.map((p) => [p.sequencia, { colunas: impostosPedido.colunasProdutoSemImpostos(), ibscbs: null }])),
			servicos: new Map(servicos.map((x) => [x.sequencia, { colunas: impostosPedido.colunasServico({}), ibscbs: null }])),
			totalGeral: impostosPedido.totalGeral({ totaisItens: totais(produtos, servicos), despesas, acrescimo: efetivo.ADIC_FINANCEIRO }),
			avisos: [],
		};
	}
	const entrada = impostosPedido.entradaDoCalculo({
		filial: efetivo.FILIAL, cliente: efetivo.CLIENTE, transacao: fiscal.transacao, consumidorFinal: consumidor, presenca,
		frete: efetivo.FRETE, despesas, produtos, servicos, data: agora().data,
		// Caixa "Tributos" desmarcada (TRIBUTOS = 'N'): ICMS, IPI, PIS/COFINS, ISS e retenções zerados; IBS/CBS pela regra
		tributos: String(efetivo.TRIBUTOS || 'S').toUpperCase() !== 'N',
		// Caixas de retenção do pedido (o ISS retido sempre sai do total, como o desktop)
		subtrair: { inss: efetivo.SUBTR_INSS === 'S', irrf: efetivo.SUBTR_IRRF === 'S', csll: efetivo.SUBTR_CSLL === 'S' },
	});
	let r;
	try {
		// Sem transação (orçamento em aberto, parâmetro vazio): o cálculo usa a venda sem código e devolve o aviso
		r = await tributacao.calcular(entrada, { transaction, req, incluirRegras: true });
	} catch (e) {
		if (e instanceof tributacao.ErroCalculo) throw Object.assign(new Error('validacao'), { erros: (e.detalhes.length ? e.detalhes : [e.message]).map((d) => `Impostos: ${d}`) });
		throw e;
	}
	Object.assign(cabecalho, impostosPedido.cabecalhoImpostos(r), { CONSUMIDOR_FINAL: r.cabecalho.consumidorFinal === 'S' ? 'S' : 'N' });
	const indice = codigosFiscais.indiceDaPresenca(r.cabecalho.presenca);
	if (indice !== null) cabecalho.INDICADOR_PRESENCA = indice;
	const porSequencia = (lista, fn) => new Map(((lista && lista.itens) || []).map((it) => [Number(it.sequencia), fn(it)]));
	return {
		cabecalho,
		produtos: porSequencia(r.produtos, (it) => ({ colunas: impostosPedido.colunasProduto(it), ibscbs: impostosPedido.linhaIbsCbs(it.ibscbs) })),
		// IBS/CBS do serviço só com regra, como o desktop (servicoTemIBSCBS)
		servicos: porSequencia(r.servicos, (it) => ({
			colunas: impostosPedido.colunasServico(it), ibscbs: it.ibscbs && it.ibscbs.regraId > 0 ? impostosPedido.linhaIbsCbs(it.ibscbs) : null,
		})),
		totalGeral: impostosPedido.totalGeral({ resultado: r, despesas, acrescimo: efetivo.ADIC_FINANCEIRO, temProdutos: produtos.length > 0 }),
		avisos: r.avisos || [],
	};
}

/** Textos (justificativas) para as tabelas latin1 do desktop. */
const latin1 = (colunas) => Object.fromEntries(Object.entries(colunas).map(([k, v]) => [k, typeof v === 'string' ? paraLatin1(v) : v]));

/**
 * Grava os impostos de cada item (pro_orca/ser_orca, por sequência) e regrava o IBS/CBS (pro_orca_ibscbs/ser_orca_ibscbs:
 * apaga os do pedido e insere de novo, como o desktop pelo cascade). Tabela de IBS/CBS ausente no cliente: só os itens.
 */
async function gravarImpostosItens(codigo, imp, transaction) {
	for (const [tabela, tabelaIbsCbs, chave, mapa] of [
		['pro_orca', 'pro_orca_ibscbs', 'PRO_ORCA_ID', imp.produtos],
		['ser_orca', 'ser_orca_ibscbs', 'SER_ORCA_ID', imp.servicos],
	]) {
		const linhas = await consultar(`SELECT CODIGO c, SEQUENCIA s FROM ${prin()}.${tabela} WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
		for (const l of linhas) {
			const i = mapa.get(Number(l.s));
			if (i) await atualizar(tabela, latin1(i.colunas), { CODIGO: Number(l.c) }, transaction);
		}
		if (!linhas.length || !(await colunasDe(tabelaIbsCbs)).size) continue;
		await executar(`DELETE FROM ${prin()}.${tabelaIbsCbs} WHERE ${chave} IN (:ids)`, { ids: linhas.map((l) => Number(l.c)) }, transaction);
		for (const l of linhas) {
			const i = mapa.get(Number(l.s));
			if (i && i.ibscbs) await inserir(tabelaIbsCbs, { [chave]: Number(l.c), ...latin1(i.ibscbs) }, transaction);
		}
	}
}

/* ---------- gravação ---------- */

/**
 * Regras do contrato na gravação (CadOrcamentos.pas Tag 4): vigência obrigatória e coerente (MSG_070), periodicidade
 * válida, tipo de recebimento em todas as parcelas (MSG_069/076) e, sem a parcela proporcional, cada parcela com o
 * valor do contrato (MSG_079: a média das parcelas é o total do contrato). Também ajusta o cabeçalho: dia de vencimento
 * como "dia fixo" (DIA_INTERVALO = 'D') e responsável financeiro vazio = NULL (chave estrangeira em cad_clie).
 */
function regrasContrato(corpo, cab, efetivo, erros) {
	if (corpo.periodicidade !== undefined && !['Q', 'M', 'B', 'T', 'S', 'A'].includes(String(corpo.periodicidade).toUpperCase())) {
		erros.push('Escolha a periodicidade do contrato (quinzenal, mensal, bimestral, trimestral, semestral ou anual).');
	}
	if (cab.INTERVALO_PARCELAS !== undefined) {
		if (!(cab.INTERVALO_PARCELAS >= 1 && cab.INTERVALO_PARCELAS <= 31)) erros.push('Informe o dia de vencimento do contrato (1 a 31).');
		cab.DIA_INTERVALO = 'D';
	}
	if (cab.DIA_LIMITE_PARCELAS_CONTRATO !== undefined && cab.DIA_LIMITE_PARCELAS_CONTRATO > 30) erros.push('O dia limite vai de 1 a 30 (vazio = sem limite).');
	if (cab.CODIGO_RESPONSAVEL_FINANCEIRO === 0) cab.CODIGO_RESPONSAVEL_FINANCEIRO = null;
	const inicio = String(efetivo.INICIO_VIGENCIA || '').slice(0, 10);
	const fim = String(efetivo.FIM_VIGENCIA || '').slice(0, 10);
	if (!(inicio > '1900-01-01') || !(fim > '1900-01-01')) erros.push('É necessário informar o período de vigência para poder gravar.');
	else if (fim < inicio) erros.push('O fim da vigência não pode ser antes do início.');
}

function regrasParcelasContrato(parcelas, total, proporcional, erros) {
	if (parcelas.some((p) => !(Number(p.tipo_receb) > 0))) erros.push('É necessário informar o Tipo de Recebimento de todas as Parcelas para poder gravar.');
	const msg = require('../../services/vendas/contrato_parcelas').conferirValores(parcelas, total, proporcional);
	if (msg) erros.push(msg);
}

/**
 * Impostos e total geral para conferir o pagamento. Ao finalizar, a conferência segue mesmo com pendências já
 * encontradas (transação, preço, cadastro...), para a resposta trazer todas numa lista só "Corrija antes de finalizar";
 * nesse caso uma falha do cálculo (consequência das pendências) não vira erro novo: devolve null e ficam as que já havia.
 */
async function impostosParaConferir(req, dados, erros) {
	if (!erros.length) return calcularImpostos(req, dados);
	try {
		return await calcularImpostos(req, dados);
	} catch (e) {
		return null;
	}
}

function erro422(res, erros, verbo = 'salvar') {
	const lista = [...new Set(erros)];
	return res.status(422).json({ message: `Corrija antes de ${verbo}:<br>• ${lista.join('<br>• ')}`, erros: lista });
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

/** Endereço principal do cadastro do cliente (contratos e módulos; orçamento e OS: pedido_venda_entrega.js). */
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
	return app ? { nome: 'aplicativo', computador: 'MaestriaTech App' } : { nome: 'MaestriaTech', computador: 'MaestriaTech' };
}

/**
 * Desconto máximo e preço mínimo: antes um % único (bloq_venda.DESC_MAXIMO); desde a etapa 2 do orçamento (decisões 2 e 3
 * de 20/11/2026) valem o do produto/tabela/unidade, o da forma de pagamento e a promoção, como o desktop
 * (controllers/vendas/pedido_venda_precos.js + services/precos/venda.js). Texto das liberações do supervisor para o log.
 */
function textoLiberacoes(liberacoes) {
	if (!liberacoes || !liberacoes.length) return '';
	return `; abaixo do mínimo com liberação de ${liberacoes.map((l) => `${l.supervisor} (produto ${l.produto}, item ${l.sequencia})`).join(', ')}`;
}

/** Resposta guardada em vez de enviada (criarPedido): { status, corpo }. */
function coletor() {
	const resultado = { status: 200, corpo: null };
	const res = {
		headersSent: false, resultado,
		status(c) { resultado.status = c; return res; },
		json(j) { resultado.corpo = j; res.headersSent = true; return res; },
	};
	return res;
}

/** POST /pedidos_venda — novo orçamento ou OS (com "finalizar", já aprovado como pedido). */
module.exports.criar = (req, res) => incluir(req, res, req.body || {});

/**
 * A mesma inclusão do POST /pedidos_venda para quem gera o registro sem passar pela tela (ex.: "Gerar orçamento" da
 * oportunidade do CRM, controllers/crm/oportunidade_pedido.js): todas as conferências, preço, impostos, vendedores,
 * auditoria e resposta iguais. Devolve { status, corpo } (201 com { codigo, ... }; 403/409/422/500 com { message, erros? }).
 * Opções (rodam dentro da transação da gravação; lançar um erro desfaz tudo):
 *   antesDeGravar(transaction)       antes do INSERT de cad_orca (ex.: travar e conferir a origem). Para recusar com uma
 *                                    resposta própria: throw Object.assign(new Error(), { resposta: { status, corpo } }).
 *   depoisDeGravar(transaction, id)  depois dos itens, impostos e vendedores (ex.: nota na oportunidade).
 *   unidadeLivre                     não confere a 017.65: a unidade já foi escolhida na origem (oportunidade).
 */
async function criarPedido(req, corpo, opcoes = {}) {
	const res = coletor();
	await incluir(req, res, corpo || {}, opcoes);
	return res.resultado;
}
module.exports.criarPedido = criarPedido;

async function incluir(req, res, corpo, { antesDeGravar = null, depoisDeGravar = null, unidadeLivre = false } = {}) {
	try {
		const origem = marcarOrigem(req);
		const os = String(corpo.tipo) === '3';
		const contrato = String(corpo.tipo) === '4';
		const finalizar = corpo.finalizar === true || corpo.finalizar === 'S';
		if (!(await pode(PERMISSAO.novo, req))) return semPermissao(res, `incluir ${os ? 'ordens de serviço' : contrato ? 'contratos' : 'orçamentos'}`, PERMISSAO.novo);
		if (finalizar && !(await pode(PERMISSAO.aprovar, req))) return semPermissao(res, 'finalizar (aprovar) orçamentos e ordens de serviço', PERMISSAO.aprovar);
		// Previsão de viagem: só no orçamento (TIPO 1), com a 017.80
		const comPrevisao = corpo.previsao_viagem !== undefined && corpo.previsao_viagem !== null;
		if (comPrevisao && (os || contrato)) return res.status(422).json({ message: 'A previsão de viagem é só do orçamento.', erros: ['A previsão de viagem é só do orçamento.'] });
		if (comPrevisao && !(await pode(previsaoViagem.PERMISSAO, req))) return semPermissao(res, 'lançar a previsão de viagem do orçamento', previsaoViagem.PERMISSAO);

		const erros = [];
		const permitidas = camposDoTipo(os, contrato);
		const cab = lerCabecalho(corpo, permitidas, erros);
		// Token de integração: só nas empresas da Liberação de filial do usuário dele (as telas já oferecem só as liberadas)
		if (req.integracao && Number(cab.FILIAL) > 0 && !(await filiais.liberada(req, cab.FILIAL))) {
			const message = `A empresa ${cab.FILIAL} não está liberada para o usuário de integração. Libere em Cadastros > Colaboradores > Liberação de filial.`;
			return res.status(403).json({ codigo: 'empresa_nao_liberada', message, erros: [message] });
		}
		let regrasDoContrato = null;
		if (contrato) {
			regrasDoContrato = await require('./contrato_venda').parametros(cab.FILIAL);
			if (regrasDoContrato.educacao) return res.status(409).json({ message: 'Contrato de empresa Educação (pedagógico): o cadastro continua no MaestriaTech desktop.' });
			regrasContrato(corpo, cab, cab, erros);
		}
		const { produtos = [], servicos = [], parcelas = [] } = Object.fromEntries(Object.entries(lerListas(corpo, erros)).map(([k, v]) => [k, v || []]));
		// Valores iniciais dos parâmetros (cliente, tipo de pedido, tabela, observações, recebimento e validade)
		const validadeInformada = cab.DATA_VALIDADE;
		delete cab.DATA_VALIDADE;
		await regrasVenda.preencherPadroes(req, { cab, parcelas, os, dataCadastro: agora().data, paraLatin1 });
		const conf = travas.nova(corpo);
		if (!os && !contrato) await travas.validade(req, { informada: validadeInformada, padrao: cab.DATA_VALIDADE, cadastro: agora().data }, erros);
		if (validadeInformada !== undefined) cab.DATA_VALIDADE = validadeInformada;
		if (!contrato) {
			const recusa = await travas.carteira(req, cab.CLIENTE) || (os ? '' : await travas.clienteVencido(req, { cliente: cab.CLIENTE, hoje: agora().data }));
			if (recusa) erros.push(recusa);
		}
		// Tabela do orçamento: a padrão do desktop (cliente → usuário → empresa); outra exige 017.36
		await precosVenda.conferirTabelaCabecalho(req, { cab, informada: !vazio(corpo.tabela_id) && Number(cab.TABELA_PRECO_ID) > 0 }, erros);
		await validarCodigos(cab, produtos, servicos, parcelas, erros, true);
		await conferirVencimentos(0, parcelas, erros);
		// Unidade informada nos produtos: do produto e com quantidade válida para ela (preço e pro_orca nela)
		await resolverUnidades(produtos, erros);
		if (!contrato && !unidadeLivre) await travas.unidade(req, { produtos }, erros);
		const entrega = contrato ? await enderecoDoCliente(cab.CLIENTE) : await entregaVenda.preparar(req, { informado: corpo.entrega, cliente: cab.CLIENTE }, erros);
		// Previsão de viagem conferida (km, modalidade, viagens só para mais) com os produtos que entram
		const previsao = comPrevisao ? await previsaoViagem.preparar(req, corpo.previsao_viagem, {
			produtos, filial: cab.FILIAL, dataCadastro: agora().data, previsaoEntrega: cab.PREVISAO_ENTREGA,
		}, erros) : undefined;
		// Preço de venda do item para o cliente (services/precos/venda.js): unitário/desconto ausentes vêm dele
		const precosConf = erros.length ? null : await precosVenda.prepararItens(req, {
			cab, produtos, servicos, corpoProdutos: corpo.produtos || [], corpoServicos: corpo.servicos || [],
		}, erros);
		ratearDesconto(produtos, corpo.desconto_produto !== undefined ? valorNumero(corpo.desconto_produto) : produtos.reduce((t, i) => t + i.desconto, 0));
		ratearDesconto(servicos, corpo.desconto_servico !== undefined ? valorNumero(corpo.desconto_servico) : servicos.reduce((t, i) => t + i.desconto, 0));
		// Valor unitário (017.61), tabela do item (017.36) e preço mínimo/desconto máximo (017.14 ou liberação do supervisor)
		const liberacoes = precosVenda.conferirItens(req, precosConf, { produtos, servicos }, erros);
		// Previsão de viagem nos produtos (CIF: frete no unitário) e no frete do cabeçalho, depois do preço e antes dos impostos
		if (previsao && !previsao.remover) Object.assign(cab, previsaoViagem.aplicar(previsao, produtos));
		// Transação, presença e consumidor final (etapa 6C); os impostos são calculados na transação do banco
		const fiscal = await resolverFiscal(req, { corpo, filial: cab.FILIAL, finalizar }, erros);
		await regrasVenda.validar(req, { efetivo: cab, os, contrato, produtos, servicos, clienteMudou: true }, erros);
		// Tipo de pedido que exige anexo (OBRIGATORIO_ANEXO_PEDIDO): o orçamento novo ainda não tem, não finaliza direto
		if (finalizar) erros.push(...await anexosVenda.pendenciaFinalizar({ tipoPedido: cab.TIPO_PEDIDO }));
		// Produto bloqueado para recálculo de preço não entra (como o desktop; services/precos/bloqueio.js)
		erros.push(...await servicoPrecos.bloqueio.conferir(produtos.map((p) => p.produto)));
		if (!os && !contrato) await travas.estoque(req, conf, { filial: cab.FILIAL, setor: cab.SETOR, produtos, finalizar }, erros);
		if (finalizar && !contrato) await travas.vencido(req, conf, { validade: cab.DATA_VALIDADE, hoje: agora().data }, erros);
		// Finalizar com pendências: segue até a conferência do pagamento (nada é gravado) para listar todas de uma vez
		if (erros.length && !finalizar) return erro422(res, erros);

		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const status = parseInt(corpo.status, 10) || 0;
		const [statusValido] = status ? await consultar(`SELECT TRIM(DESCRICAO) d FROM ${pub()}.cad_status WHERE CODIGO = :status`, { status }) : [];
		let t = null;
		let avisosImpostos = [];
		let descVendedor = null;
		const codigo = await db_principal.transaction(async (transaction) => {
			if (antesDeGravar) await antesDeGravar(transaction);
			// Impostos recalculados pela API (os do corpo são ignorados) e o total geral pela fórmula do desktop
			const imp = await impostosParaConferir(req, { efetivo: cab, produtos, servicos, fiscal, transaction }, erros);
			if (!imp) throw Object.assign(new Error('validacao'), { erros });
			t = { ...totais(produtos, servicos), TOTAL_GERAL: imp.totalGeral };
			validarPagamento({ finalizar, os, contrato, produtos, servicos, parcelas, total: t.TOTAL_GERAL, forma: cab.FORMA_PAGAMENTO }, erros);
			if (contrato) regrasParcelasContrato(parcelas, t.TOTAL_GERAL, regrasDoContrato.proporcional, erros);
			if (finalizar && !contrato) {
				await travas.custoMargem(req, conf, { cab, produtos }, erros, transaction);
				await travas.bloqueioFinalizar(req, conf, { cab, produtos, servicos, total: t.TOTAL_GERAL }, erros, transaction);
			}
			// Conta corrente do vendedor antes do INSERT: a venda barrada não gasta número
			if (!contrato) {
				const cabVendedor = { ...cab, TRANSACAO: fiscal.transacao };
				await travas.freteFob(req, { cab, total: t.TOTAL_GERAL }, erros, transaction);
				await travas.limiteVendedor(req, conf, {
					cab: cabVendedor, carregar: async () => ({ itens: await itensContaVendedor(produtos, cab.TABELA_PRECO_ID) }), produtos: t.TOTAL_PRODUTOS, finalizar,
				}, erros, transaction);
			}
			if (erros.length) throw Object.assign(new Error('validacao'), { erros });
			// Desconto máximo do vendedor (parâmetro da empresa): acima dele, finalizar só com autorização
			descVendedor = await precosVenda.conferirDescontoVendedor(req, { efetivo: cab, produtos, servicos, finalizar, autorizacao: corpo.autorizacao_desconto, transaction });
			if (descVendedor && descVendedor.precisa) throw Object.assign(new Error('autorizacao'), { autorizacao: descVendedor });
			if (conf.confirmar.length) throw Object.assign(new Error('confirmar'), { confirmar: true });
			const id = await inserir('cad_orca', {
				TIPO: contrato ? '4' : os ? '3' : '1', SITUACAO: finalizar ? 'AI' : 'EA', DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
				...(finalizar ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
				LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: statusValido ? status : 0, QTDE_PARCELAS: parcelas.length,
				...(os ? { DATA_INICIO: quando.data, HORA_INICIO: quando.hora } : {}),
				// OBSERVACOES e OBSERVACOES2 são MEDIUMTEXT NOT NULL sem padrão (o MySQL não aceita padrão em TEXT): no modo
				// estrito o INSERT sem elas é recusado ("doesn't have a default value"). Vazias como o desktop; o cab substitui
				OBSERVACOES: '', OBSERVACOES2: '',
				...entrega, ...cab, ...t, ...imp.cabecalho,
			}, transaction);
			if (produtos.length) await gravarProdutos(id, produtos, cab.TABELA_PRECO_ID, transaction, erros);
			if (servicos.length) await gravarServicos(id, servicos, transaction, erros);
			if (parcelas.length) await gravarParcelas(id, parcelas, transaction, erros);
			if (erros.length) throw Object.assign(new Error('validacao'), { erros });
			if (previsao && !previsao.remover) await previsaoViagem.gravar(transaction, id, previsao);
			await gravarImpostosItens(id, imp, transaction);
			await vendedoresPedido.gravarVendedores(transaction, { codigo: id, vendedor: cab.VENDEDOR, cliente: cab.CLIENTE, usuario, novo: true });
			if (depoisDeGravar) await depoisDeGravar(transaction, id);
			avisosImpostos = imp.avisos;
			if (statusValido) await registrarStatus(id, status, statusValido.d, usuario, quando, transaction, origem.computador);
			return id;
		}).catch((e) => {
			if (e.erros) return { erros: e.erros };
			if (e.autorizacao) return { autorizacao: e.autorizacao };
			if (e.confirmar) return { confirmar: true };
			if (e.resposta) return { resposta: e.resposta };
			throw e;
		});
		if (codigo.resposta) return res.status(codigo.resposta.status).json(codigo.resposta.corpo);
		if (codigo.erros) return erro422(res, codigo.erros, finalizar ? 'finalizar' : 'salvar');
		if (codigo.autorizacao) return precosVenda.pedirAutorizacao(res, codigo.autorizacao);
		if (codigo.confirmar) return travas.responder(res, conf);
		const textosDesc = precosVenda.textosDescontoVendedor(descVendedor);
		const avisoComissao = await comissaoDoPedido(codigo, finalizar);

		const depois = await resumoParaLog(codigo);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: contrato ? 'Contrato' : finalizar ? 'Pedido de venda' : (os ? 'Ordem de serviço' : 'Orçamento de venda'),
			registroId: codigo, acao: 'I', depois, descricao: `nº ${codigo} incluído pelo ${origem.nome}${textoLiberacoes(liberacoes)}${textosDesc.log}${travas.textoLog(conf)}`,
		});
		const nome = contrato ? 'Contrato' : finalizar ? 'Pedido' : (os ? 'Ordem de serviço' : 'Orçamento');
		// VERIFICA_ORCAMENTO_ABERTO: só informa os outros orçamentos/pedidos em aberto do cliente
		const avisoAberto = await regrasVenda.avisoOrcamentoAberto(req, cab.CLIENTE, codigo).catch(() => '');
		const avisoCliente = contrato ? '' : await avisoDoCliente(conf, { finalizar, codigo, cab, produtos, servicos, total: t.TOTAL_GERAL });
		const aviso = [avisoAberto, textosDesc.aviso, avisoComissao, avisoCliente].filter(Boolean).join(' ');
		res.status(201).json({
			message: `${nome} ${codigo} ${os && !finalizar ? 'incluída' : 'incluído'}.${aviso ? ` ${aviso}` : ''}`,
			codigo, situacao: finalizar ? 'AI' : 'EA', total_geral: t.TOTAL_GERAL, aviso, avisos_impostos: avisosImpostos,
			versao: (await pedidoVersao.calcular(codigo).catch(() => null) || {}).versao || null,
		});
	} catch (erro) {
		console.error('Erro ao incluir registro de venda:', erro);
		res.status(500).json({ message: 'Erro ao salvar. Nada foi gravado; os dados continuam na tela.' });
	}
};

/** Aviso do bloqueio do cliente depois de gravar: o da finalização ou, só salvando, o da etapa "Finalização do orçamento". */
async function avisoDoCliente(conf, { finalizar, ...dados }) {
	if (finalizar) return conf.avisos.join(' ');
	const motivos = await travas.avisosBloqueio(dados, 'orcamento_fim').catch((e) => { console.error('Aviso do bloqueio do cliente:', e); return []; });
	return motivos.length ? `Atenção ao cliente: ${motivos.join(' ')}` : '';
}

/** Comissão do pedido depois da gravação (pedido_vendedores.avisoComissao; só com COMIS_ORC = S, senão nada). */
function comissaoDoPedido(codigo, pedido) {
	return vendedoresPedido.avisoComissao(codigo, { pedido });
}

function validarPagamento({ finalizar, os, contrato = false, produtos, servicos, parcelas, total, forma }, erros) {
	if (finalizar && !produtos.length && !servicos.length) erros.push('Inclua ao menos um produto ou serviço para finalizar.');
	// Contrato: cada parcela vale o contrato (regrasParcelasContrato); a forma de pagamento é a periodicidade
	if (contrato) {
		if (finalizar && total > 0 && !parcelas.length) erros.push('Gere as parcelas do contrato para finalizar.');
		return;
	}
	if (parcelas.length) {
		const soma = arred(parcelas.reduce((s, p) => s + p.valor, 0));
		if (Math.abs(soma - total) > 0.05) erros.push(`As parcelas somam ${soma.toFixed(2).replace('.', ',')} e o total é ${total.toFixed(2).replace('.', ',')}. Gere as parcelas de novo.`);
	} else if (finalizar && total > 0) {
		erros.push('Escolha a forma de pagamento e gere as parcelas para finalizar.');
	}
	if (!os && !forma && parcelas.length) erros.push('Informe a forma de pagamento.');
}

async function registrarStatus(codigo, status, descricao, usuario, quando, transaction, computador = 'MaestriaTech') {
	// Inclusão já com status: linha do "Log de status" pela rotina única (sem status anterior)
	const quem = await apelidoUsuario(usuario);
	await require('../../services/vendas/status_pedido').registrar(transaction, {
		codigo, para: status, descricaoPara: descricao, apelido: quem.apelido, computador, origem: 'incluído com este status',
	});
}

/**
 * PUT /pedidos_venda/:id — altera (em aberto: tudo; pedido aprovado: só dados gerais).
 * Com somenteFinalizar (POST /pedidos_venda/:id/aprovar, "Finalizar" da grid): o corpo vale só pela autorização do
 * desconto do vendedor e pela versão; nada do registro muda além da situação, das datas do pedido e dos impostos/totais
 * recalculados — as mesmas conferências e efeitos do "Salvar e finalizar".
 */
/*
 * `atualizacao` (opcional, "Atualizar custos e valores", controllers/vendas/pedido_venda_valores.js): { permissao } no
 * lugar da 017.06, parcelas(total, transaction) para as parcelas na proporção do novo total, depoisDeGravar(transaction)
 * para os custos dos itens, descricao e mensagem.
 */
async function alterarOuFinalizar(req, res, { somenteFinalizar = false, atualizacao = null } = {}) {
	try {
		const recebido = req.body || {};
		const corpo = somenteFinalizar
			? { finalizar: true, autorizacao_desconto: recebido.autorizacao_desconto, confirmacoes: recebido.confirmacoes, versao: recebido.versao }
			: recebido;
		const origem = marcarOrigem(req);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const finalizar = corpo.finalizar === true || corpo.finalizar === 'S';
		const r = codigo ? await registroParaAcao(codigo) : null;
		if (!r || !(await podeVer(req, r))) return res.status(404).json({ message: 'Registro de venda não encontrado.' });
		const os = String(r.tipo) === '3';
		const contrato = String(r.tipo) === '4';
		if (contrato) {
			const bloqueio = await require('./contrato_venda').somenteConsulta(codigo, r.filial);
			if (bloqueio) return res.status(409).json({ message: bloqueio });
		}
		const aberto = r.situacao === 'EA';
		const aprovado = ['AI', 'AP'].includes(r.situacao);
		const nomeReg = `${entidade(r).replace(' de venda', '')} ${codigo}`;
		// Alteração simultânea: confere a versão já aqui (mensagem certa mesmo sem a permissão da nova situação)
		const versaoCliente = String(corpo.versao || '').trim();
		const conflito = await pedidoVersao.conferir(codigo, versaoCliente, { nome: nomeReg });
		if (conflito) return res.status(409).json(conflito);

		if (somenteFinalizar && !aberto) {
			return res.status(409).json({ codigo: 'situacao', situacao: r.situacao, message: `Não é possível finalizar: ${nomeReg.toLowerCase()} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}. Atualize a tela.` });
		}
		if (!aberto && !aprovado) {
			return res.status(409).json({ codigo: 'situacao', situacao: r.situacao, message: `${nomeReg} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()} e não pode ser alterado.` });
		}
		if (atualizacao && (!aberto || contrato)) {
			return res.status(409).json({ codigo: 'situacao', situacao: r.situacao, message: `${nomeReg}: custos e valores só são atualizados em orçamentos e ordens de serviço em aberto.` });
		}
		// Pedido aprovado com itens ou pagamento no corpo: antes a API ignorava as listas e respondia 200
		if (aprovado && (['produtos', 'servicos', 'parcelas'].some((k) => Array.isArray(corpo[k])) || corpo.previsao_viagem !== undefined)) {
			return res.status(409).json({
				codigo: 'situacao', situacao: r.situacao,
				message: `${nomeReg} já é um pedido aprovado: produtos, serviços e parcelas só mudam estornando o pedido. Nada foi gravado.`,
			});
		}
		// Finalizar pela grid/visualização: só a 017.11 (o registro não é editado), como a finalização da consulta do desktop
		if (atualizacao && !(await pode(atualizacao.permissao, req))) return semPermissao(res, 'atualizar custos e valores do orçamento', atualizacao.permissao);
		if (aberto && !somenteFinalizar && !atualizacao && !(await pode(PERMISSAO.alterar, req))) return semPermissao(res, 'alterar orçamentos e ordens de serviço', PERMISSAO.alterar);
		if (aprovado && !(await pode(PERMISSAO.alterar_pedido, req))) return semPermissao(res, 'alterar pedidos de venda', PERMISSAO.alterar_pedido);
		if (finalizar && (!aberto || !(await pode(PERMISSAO.aprovar, req)))) {
			if (!aberto) return res.status(409).json({ message: `${nomeReg} já está aprovado.` });
			return semPermissao(res, 'finalizar (aprovar) orçamentos e ordens de serviço', PERMISSAO.aprovar);
		}
		// Previsão de viagem (chamado 51693): só no orçamento, com a 017.80 e com os produtos no corpo (o rateio CIF muda o unitário)
		const previsaoNoCorpo = corpo.previsao_viagem !== undefined;
		if (previsaoNoCorpo && (os || contrato)) return res.status(422).json({ message: 'A previsão de viagem é só do orçamento.', erros: ['A previsão de viagem é só do orçamento.'] });
		if (previsaoNoCorpo && !Array.isArray(corpo.produtos)) return res.status(422).json({ message: 'Mande os produtos junto com a previsão de viagem.', erros: ['Mande os produtos junto com a previsão de viagem.'] });
		if (previsaoNoCorpo && !(await pode(previsaoViagem.PERMISSAO, req))) return semPermissao(res, 'lançar a previsão de viagem do orçamento', previsaoViagem.PERMISSAO);

		const erros = [];
		const permitidas = aprovado ? DADOS_GERAIS : camposDoTipo(os, contrato);
		const cab = lerCabecalho(corpo, permitidas, erros);
		let regrasDoContrato = null;
		if (contrato && !aprovado) {
			const [vig] = await consultar(`SELECT DATE_FORMAT(INICIO_VIGENCIA, '%Y-%m-%d') INICIO_VIGENCIA, DATE_FORMAT(FIM_VIGENCIA, '%Y-%m-%d') FIM_VIGENCIA FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo });
			regrasContrato(corpo, cab, { ...vig, ...cab }, erros);
			regrasDoContrato = await require('./contrato_venda').parametros(cab.FILIAL || r.filial);
		}
		// Pedido aprovado: itens e pagamento ficam como estão (para mudar, estorna)
		const listas = aprovado ? { produtos: null, servicos: null, parcelas: null } : lerListas(corpo, erros);
		await validarCodigos(cab, listas.produtos || [], listas.servicos || [], listas.parcelas || [], erros, false);
		await conferirVencimentos(codigo, listas.parcelas, erros);
		await resolverUnidades(listas.produtos, erros);
		// Produtos sem a previsão no corpo (aplicativo): o unitário lido já tem o frete do CIF; sai aqui e a previsão
		// gravada é rateada de novo nos produtos que ficam
		if (listas.produtos && !previsaoNoCorpo && !os && !contrato && (await previsaoViagem.estrutura()).tabelas) await previsaoViagem.semFreteGravado(codigo, listas.produtos);
		// Regras dos parâmetros com o que fica gravado (o enviado sobre o que já estava)
		const [gravado] = await consultar(`
			SELECT FILIAL, CLIENTE, CONTATO, FRETE, TRANSPORTADORA, TIPO_PEDIDO, ID_INTERNA, DEPART, IFNULL(ID_PROJETO, 0) ID_PROJETO, IFNULL(ID_ATIVIDADE, 0) ID_ATIVIDADE, TRANSACAO, TABELA_PRECO_ID,
			       DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') DATA_CADASTRO, IF(PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) PREVISAO_ENTREGA,
			       IF(DATA_VALIDADE > '1900-01-01', DATE_FORMAT(DATA_VALIDADE, '%Y-%m-%d'), NULL) DATA_VALIDADE, SETOR,
			       ENDERECO_CLI, NUMERO_CLI, COMPLEMENTO_CLI, BAIRRO_CLI, CIDADE_CLI, ESTADO_CLI, CEP_CLI, CODIGO_IBGE_CLI
			  FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo });
		// Previsão do corpo conferida, ou a gravada para ratear de novo nos produtos que vieram sem ela
		let previsao;
		if (previsaoNoCorpo && listas.produtos) {
			previsao = await previsaoViagem.preparar(req, corpo.previsao_viagem, {
				produtos: listas.produtos, filial: cab.FILIAL ?? gravado.FILIAL, dataCadastro: gravado.DATA_CADASTRO,
				previsaoEntrega: cab.PREVISAO_ENTREGA !== undefined ? cab.PREVISAO_ENTREGA : gravado.PREVISAO_ENTREGA,
			}, erros);
		} else if (listas.produtos && !os && !contrato && (await previsaoViagem.estrutura()).tabelas) {
			previsao = await previsaoViagem.gravadaParaReaplicar(codigo);
		}
		// Tabela do orçamento trocada na edição (diferente da gravada e da padrão) exige 017.36
		if (!aprovado && cab.TABELA_PRECO_ID !== undefined) await precosVenda.conferirTabelaCabecalho(req, { cab, informada: true, gravado }, erros);
		const gravados = listas.produtos
			? (await consultar(`SELECT SEQUENCIA s, PRODUTO p, ITEM_UNID iu FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo })).map((x) => ({ sequencia: Number(x.s), produto: Number(x.p), itemUnid: Number(x.iu) || 0 }))
			: [];
		// Preço de venda do item para o cliente (services/precos/venda.js), antes do rateio do desconto geral
		const precosConf = (listas.produtos || listas.servicos) && !erros.length ? await precosVenda.prepararItens(req, {
			cab, codigo, produtos: listas.produtos, servicos: listas.servicos, corpoProdutos: corpo.produtos || [], corpoServicos: corpo.servicos || [],
		}, erros) : null;
		let liberacoes = [];
		if (listas.produtos && corpo.desconto_produto !== undefined) ratearDesconto(listas.produtos, valorNumero(corpo.desconto_produto));
		await regrasVenda.validar(req, {
			efetivo: { ...gravado, ...cab }, codigo, os, contrato, produtos: listas.produtos, servicos: listas.servicos, gravados,
			clienteMudou: cab.CLIENTE !== undefined && Number(cab.CLIENTE) !== Number(gravado.CLIENTE), somenteGerais: aprovado,
		}, erros);
		// Travas comerciais (contrato fica de fora): cliente trocado, validade mudada e, ao finalizar, vencimento e estoque
		const conf = travas.nova(corpo);
		const clienteMudou = !aprovado && cab.CLIENTE > 0 && Number(cab.CLIENTE) !== Number(gravado.CLIENTE);
		// Endereço de entrega: o do cliente novo, ou o informado (017.32 em aberto, 019.29 no pedido aprovado)
		if (!contrato && !atualizacao) {
			Object.assign(cab, await entregaVenda.preparar(req, { informado: corpo.entrega, cliente: cab.CLIENTE || gravado.CLIENTE, gravado, clienteMudou, aprovado }, erros));
		}
		if (aberto && !contrato && !atualizacao) {
			await travas.unidade(req, { produtos: listas.produtos, gravados }, erros);
			const efetivo = { ...gravado, ...cab };
			if (clienteMudou) {
				const recusa = await travas.carteira(req, cab.CLIENTE) || (os ? '' : await travas.clienteVencido(req, { cliente: cab.CLIENTE, codigo, hoje: agora().data }));
				if (recusa) erros.push(recusa);
			}
			await travas.validade(req, { informada: cab.DATA_VALIDADE, padrao: gravado.DATA_VALIDADE, cadastro: gravado.DATA_CADASTRO }, erros);
			if (finalizar) {
				await travas.vencido(req, conf, { validade: efetivo.DATA_VALIDADE, hoje: agora().data }, erros);
				if (!os) await travas.estoque(req, conf, { codigo, filial: efetivo.FILIAL, setor: efetivo.SETOR, produtos: listas.produtos, finalizar }, erros);
			}
		}
		// Anexo obrigatório para finalizar pelo tipo de pedido (uFuncoesGenericasOrcamento.pas 848)
		if (finalizar && aberto) erros.push(...await anexosVenda.pendenciaFinalizar({ codigo, tipoPedido: cab.TIPO_PEDIDO !== undefined ? cab.TIPO_PEDIDO : gravado.TIPO_PEDIDO }));
		// Produto bloqueado para recálculo de preço: só os itens que estão entrando (os já gravados continuam, como o desktop)
		if (listas.produtos) {
			const jaGravados = new Set(gravados.map((g) => g.produto));
			erros.push(...await servicoPrecos.bloqueio.conferir(listas.produtos.map((p) => p.produto).filter((p) => !jaGravados.has(p))));
		}
		// Transação, presença e consumidor final (etapa 6C): só em aberto; pedido aprovado não recalcula impostos (decisão 17)
		const fiscal = aprovado ? null : await resolverFiscal(req, { corpo, filial: cab.FILIAL ?? gravado.FILIAL, gravado, finalizar }, erros);
		// Finalizar com pendências: segue até a conferência do pagamento, dentro da transação e sem gravar nada, para a
		// resposta listar todas de uma vez (antes a falta da transação escondia as parcelas, e eram duas rodadas)
		if (erros.length && !(finalizar && aberto)) return erro422(res, erros, finalizar ? 'finalizar' : 'salvar');
		const avisoFrete = aprovado && cab.FRETE !== undefined && String(cab.FRETE) !== String(gravado.FRETE || '')
			? 'A modalidade do frete mudou, mas os impostos do pedido aprovado não são recalculados (para recalcular, estorne o pedido).' : '';

		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const antes = await resumoParaLog(codigo);
		let descVendedor = null;
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(codigo, transaction);
			if (!atual || atual.situacao !== r.situacao) {
				return { status: 409, corpo: { codigo: 'situacao', situacao: atual ? atual.situacao : null, message: `${nomeReg} mudou de situação enquanto você editava. Suas alterações não foram gravadas: recarregue a tela.` } };
			}
			// Versão de novo, com a linha travada (FOR UPDATE): ninguém grava entre a conferência e a gravação
			const conflitoTx = await pedidoVersao.conferir(codigo, versaoCliente, { nome: nomeReg, transaction });
			if (conflitoTx) return { status: 409, corpo: conflitoTx };
			if (aprovado) {
				// Trocar a modalidade do frete do pedido aprovado passa pela regra do frete FOB
				if (!contrato && cab.FRETE !== undefined && String(cab.FRETE) !== String(gravado.FRETE || '')) {
					const [v] = await consultar(`SELECT TOTAL_GERAL, VALOR_FRETE FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
					await travas.freteFob(req, { cab: { ...gravado, ...v, VENDEDOR: r.vendedor, ...cab }, total: v.TOTAL_GERAL }, erros, transaction);
					if (erros.length) return { status: 422 };
				}
				if (Object.keys(cab).length) await atualizar('cad_orca', cab, { CODIGO: codigo }, transaction);
				return { status: 200, situacao: r.situacao };
			}

			// Em aberto: listas ausentes no corpo continuam como estão; os totais são recalculados com o que ficou gravado
			const gravadas = await itensGravados(codigo, transaction);
			const produtos = listas.produtos || gravadas.produtos;
			const servicos = listas.servicos || gravadas.servicos;
			if (listas.produtos) ratearDesconto(produtos, corpo.desconto_produto !== undefined ? valorNumero(corpo.desconto_produto) : produtos.reduce((t, i) => t + i.desconto, 0));
			if (listas.servicos) ratearDesconto(servicos, corpo.desconto_servico !== undefined ? valorNumero(corpo.desconto_servico) : servicos.reduce((t, i) => t + i.desconto, 0));
			// Unitário (017.61), tabela (017.36) e mínimo (017.14 ou liberação) nos itens que vieram e mudaram (todos, se o
			// cliente, a forma ou a tabela mudou); os já gravados sem mudança continuam como estão
			liberacoes = precosVenda.conferirItens(req, precosConf, { produtos: listas.produtos ? produtos : [], servicos: listas.servicos ? servicos : [] }, erros);
			if (erros.length && !finalizar) return { status: 422 };
			// Previsão de viagem nos produtos e no frete (depois do preço, antes dos impostos); apagada: o frete sai dos produtos
			if (previsao && listas.produtos) Object.assign(cab, previsaoViagem.aplicar(previsao, produtos));
			const [despesas] = await consultar(`
				SELECT VALOR_FRETE, VALOR_SEGURO, OUTRAS_DESPESAS, ADIC_FINANCEIRO, FORMA_PAGAMENTO, FILIAL, CLIENTE, FRETE, TRIBUTOS,
				       SUBTR_IRRF, SUBTR_INSS, SUBTR_CSLL, TRANSACAO, CONSUMIDOR_FINAL, INDICADOR_PRESENCA
				  FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
			// Impostos recalculados com o que fica gravado (o enviado sobre o gravado); os do corpo são ignorados
			const imp = await impostosParaConferir(req, { efetivo: { ...despesas, ...cab }, produtos, servicos, fiscal, gravado: despesas, transaction }, erros);
			if (!imp) return { status: 422 };
			const t = { ...totais(produtos, servicos), TOTAL_GERAL: imp.totalGeral };
			// Atualizar custos e valores: as parcelas acompanham o novo total (mesmos vencimentos e tipos)
			const parcelasNovas = atualizacao && !listas.parcelas ? await atualizacao.parcelas(t.TOTAL_GERAL, transaction) : null;
			const parcelas = listas.parcelas || parcelasNovas || gravadas.parcelas;
			validarPagamento({ finalizar, os, contrato, produtos, servicos, parcelas, total: t.TOTAL_GERAL, forma: cab.FORMA_PAGAMENTO ?? despesas.FORMA_PAGAMENTO }, erros);
			if (contrato && regrasDoContrato) regrasParcelasContrato(parcelas, t.TOTAL_GERAL, regrasDoContrato.proporcional, erros);
			const paraBloqueio = { codigo, cab: { ...gravado, ...despesas, VENDEDOR: r.vendedor, TABELA_PRECO_ID: gravadas.tabela, ...cab }, produtos, servicos, total: t.TOTAL_GERAL };
			if (finalizar && !contrato) {
				await travas.custoMargem(req, conf, paraBloqueio, erros, transaction);
				await travas.bloqueioFinalizar(req, conf, paraBloqueio, erros, transaction);
			}
			const gravando = !somenteFinalizar && !atualizacao;
			if (!contrato && gravando) await travas.freteFob(req, paraBloqueio, erros, transaction);
			if (erros.length) return { status: 422 };
			// Desconto máximo do vendedor (parâmetro da empresa) com todos os itens que ficam: acima dele, finalizar só com
			// autorização (os itens gravados que não vieram no corpo têm o preço calculado agora)
			descVendedor = await precosVenda.conferirDescontoVendedor(req, {
				efetivo: { ...despesas, TABELA_PRECO_ID: gravadas.tabela, ...cab }, orcamento: codigo, produtos, servicos, finalizar,
				autorizacao: corpo.autorizacao_desconto, transaction,
			});
			if (descVendedor && descVendedor.precisa) return { status: 422, autorizacao: descVendedor };
			if (conf.confirmar.length) return { status: 422, confirmar: true };

			const valores = { ...cab, ...t, ...imp.cabecalho, QTDE_PARCELAS: parcelas.length };
			if (contrato && cab.CLIENTE && Number(cab.CLIENTE) !== Number(gravadas.cliente)) Object.assign(valores, await enderecoDoCliente(cab.CLIENTE));
			if (finalizar) Object.assign(valores, { SITUACAO: 'AI', DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora });
			await atualizar('cad_orca', valores, { CODIGO: codigo }, transaction);
			// Crédito aprovado na conta corrente do vendedor (464.11): sai se produto, quantidade, preço ou desconto mudar
			const creditoAntes = listas.produtos ? await creditoVendedor.foto(codigo, transaction) : null;
			if (listas.produtos) await gravarProdutos(codigo, produtos, cab.TABELA_PRECO_ID ?? gravadas.tabela, transaction, erros);
			if (listas.servicos) await gravarServicos(codigo, servicos, transaction, erros);
			if (listas.parcelas || (parcelasNovas && parcelasNovas.mudou)) await gravarParcelas(codigo, parcelas, transaction, erros);
			if (erros.length) throw Object.assign(new Error('validacao'), { erros });
			const creditoRetirado = await creditoVendedor.conferirEdicao(transaction, codigo, creditoAntes);
			// Saldo do vendedor com os itens como ficaram gravados e o crédito que continua valendo; barrado, desfaz tudo
			if (!contrato && !atualizacao) {
				await travas.limiteVendedor(req, conf, {
					cab: { ...paraBloqueio.cab, TRANSACAO: fiscal.transacao }, produtos: t.TOTAL_PRODUTOS, retirado: creditoRetirado, gravando, finalizar,
					carregar: async () => ({ itens: await saldoVendedor.lerItens(codigo, transaction), credito: await creditoVendedor.valorAprovado(codigo, transaction) }),
				}, erros, transaction);
				if (erros.length) throw Object.assign(new Error('validacao'), { erros });
				if (conf.confirmar.length) throw Object.assign(new Error('confirmar'), { confirmar: true });
			}
			if (previsao && !previsao.reaplicada) await previsaoViagem.gravar(transaction, codigo, previsao);
			await gravarImpostosItens(codigo, imp, transaction);
			// Vendedores do pedido: a lista que falta é criada; com ela, só o 1º acompanha a troca do vendedor (decisão 4)
			const [quem] = await consultar(`SELECT VENDEDOR v, CLIENTE c FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
			await vendedoresPedido.gravarVendedores(transaction, { codigo, vendedor: quem && quem.v, cliente: quem && quem.c, usuario });
			if (atualizacao && atualizacao.depoisDeGravar) await atualizacao.depoisDeGravar(transaction);
			return { status: 200, situacao: finalizar ? 'AI' : 'EA', total_geral: t.TOTAL_GERAL, avisos_impostos: imp.avisos, paraBloqueio, creditoRetirado };
		}).catch((e) => {
			if (e.confirmar) return { status: 422, confirmar: true };
			if (!e.erros) throw e;
			for (const x of e.erros) if (!erros.includes(x)) erros.push(x);
			return { status: 422 };
		});
		if (resultado.status === 422 && resultado.autorizacao) return precosVenda.pedirAutorizacao(res, resultado.autorizacao);
		if (resultado.status === 422 && resultado.confirmar) return travas.responder(res, conf);
		if (resultado.status === 422) return erro422(res, erros, finalizar ? 'finalizar' : 'salvar');
		if (resultado.status !== 200) return res.status(resultado.status).json(resultado.corpo || { message: resultado.message });
		const textosDesc = precosVenda.textosDescontoVendedor(descVendedor);
		// Pedido aprovado edita só dados gerais: itens e parcelas não mudam, a comissão do pedido fica (decisão 8)
		const avisoComissao = aprovado ? '' : await comissaoDoPedido(codigo, resultado.situacao === 'AI');
		const avisoCliente = aprovado || contrato || atualizacao ? '' : await avisoDoCliente(conf, { finalizar, ...resultado.paraBloqueio });
		const avisoCredito = resultado.creditoRetirado > 0
			? `Os itens mudaram: o crédito de R$ ${resultado.creditoRetirado.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} aprovado na conta corrente do vendedor foi retirado e precisa de nova aprovação.` : '';
		const aviso = [avisoFrete, textosDesc.aviso, avisoComissao, avisoCliente, avisoCredito].filter(Boolean).join(' ');

		const depois = await resumoParaLog(codigo);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: entidade({ ...r, situacao: resultado.situacao, data_pedido: finalizar ? quando.data : r.data_pedido }),
			registroId: codigo, acao: 'A', antes, depois,
			descricao: `nº ${codigo}${atualizacao ? `: ${atualizacao.descricao || 'custos e valores atualizados'}` : somenteFinalizar ? ' finalizado (convertido em pedido)' : finalizar ? ' alterado e finalizado' : ''} pelo ${origem.nome}${textoLiberacoes(liberacoes)}${textosDesc.log}${travas.textoLog(conf)}${avisoCredito ? '; crédito na conta corrente do vendedor retirado' : ''}`,
		});
		// Pedido vindo da Mercos: a alteração vai para a fila (com "Enviar à Mercos as alterações do pedido"; etapa 5)
		await require('../../services/integracao/mercos/enfileirar').aoAlterarPedido(codigo);
		// "Ordem de serviço 12 finalizada: virou pedido." / "Orçamento 10 salvo e finalizado."
		const feminino = nomeReg.startsWith('Ordem');
		const mensagem = atualizacao ? `${nomeReg}: custos e valores atualizados.` : somenteFinalizar
			? `${nomeReg} finalizad${feminino ? 'a' : 'o'}: agora é o pedido ${codigo}.`
			: `${nomeReg} salvo${finalizar ? ' e finalizado' : ''}.`;
		res.json({
			message: `${mensagem}${aviso ? ` ${aviso}` : ''}`, codigo, situacao: resultado.situacao,
			total_geral: resultado.total_geral, avisos_impostos: resultado.avisos_impostos || [], ...(aviso ? { aviso } : {}),
			...(avisoCredito ? { credito_retirado: resultado.creditoRetirado } : {}),
			// Versão nova: quem continua na tela pode salvar de novo sem recarregar
			versao: (await pedidoVersao.calcular(codigo).catch(() => null) || {}).versao || null,
		});
	} catch (erro) {
		console.error(`Erro ao ${somenteFinalizar ? 'finalizar' : 'alterar'} registro de venda:`, erro);
		if (!res.headersSent) {
			res.status(500).json({ message: somenteFinalizar ? 'Erro ao finalizar. Nada foi gravado.' : 'Erro ao salvar. Nada foi gravado; os dados continuam na tela.' });
		}
	}
}

module.exports.alterar = (req, res) => alterarOuFinalizar(req, res);
/** POST /pedidos_venda/:id/aprovar — "Finalizar (converter em pedido)" pela grid ou pela visualização. */
module.exports.finalizar = (req, res) => alterarOuFinalizar(req, res, { somenteFinalizar: true });
/** "Atualizar custos e valores" (pedido_venda_valores.js): a mesma rotina do PUT, com as opções de `atualizacao`. */
module.exports.atualizarValores = (req, res, atualizacao) => alterarOuFinalizar(req, res, { atualizacao });

/** Itens, parcelas e dados gravados (para recalcular quando o corpo não traz alguma lista). */
async function itensGravados(codigo, transaction) {
	const [cab] = await consultar(`SELECT CLIENTE cliente, TABELA_PRECO_ID tabela FROM ${prin()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
	// Tabela, unidade e fator do item: para o preço do cliente no desconto máximo do vendedor (pedido_venda_precos.js)
	const produtos = (await consultar(`SELECT SEQUENCIA s, PRODUTO p, QUANTIDADE q, UNITARIO u, DESCONTO d, TABELA t, ITEM_UNID iu, FATOR_VAL fv FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((i) => ({
			sequencia: Number(i.s), produto: Number(i.p), quantidade: numero(i.q), unitario: numero(i.u), desconto: numero(i.d), bruto: arred(numero(i.q) * numero(i.u)),
			tabelaItem: Number(i.t) || 0, itemUnid: Number(i.iu) || 0, fatorVal: numero(i.fv) || 1,
		}));
	const servicos = (await consultar(`SELECT SEQUENCIA s, SERVICO v, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${prin()}.ser_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((i) => ({ sequencia: Number(i.s), servico: Number(i.v), quantidade: numero(i.q), unitario: numero(i.u), desconto: numero(i.d), bruto: arred(numero(i.q) * numero(i.u)) }));
	const parcelas = (await consultar(`SELECT PARCELA parcela, VALOR valor, TIPO_RECEB tipo_receb FROM ${prin()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction))
		.map((p) => ({ parcela: Number(p.parcela), valor: numero(p.valor), tipo_receb: Number(p.tipo_receb) || 0 }));
	return { cliente: cab && cab.cliente, tabela: cab && cab.tabela, produtos, servicos, parcelas };
}

module.exports.CABECALHO = CABECALHO;
module.exports.DADOS_GERAIS = DADOS_GERAIS;
module.exports.CAMPOS_CONTRATO = CAMPOS_CONTRATO;
// Peças da gravação reaproveitadas por quem gera o pedido sem passar pela tela (contratos e os módulos instalados ao lado da API)
module.exports.interno = {
	regrasContrato, regrasParcelasContrato, validarPagamento,
	inserir, atualizar, gravarProdutos, gravarServicos, gravarParcelas, totais, ratearDesconto, validarCodigos, enderecoDoCliente,
	resumoParaLog, calcularImpostos, gravarImpostosItens, valorNumero, resolverUnidades, colunasDe, ROTULOS,
};
