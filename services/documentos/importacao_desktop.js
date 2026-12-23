const html = require('./html_seguro');
const catalogo = require('./catalogo');
const ROTULOS = require('./marcadores_desktop.json');

/*
 * Modelos de documentos: importação dos modelos HTML do SAX desktop (publico.config_impressao, FORMATO 'H').
 *
 * No desktop (_Shared/CadConfigImpressao.pas, VENDAS/controller/uFuncoesImpressaoOrcamento.pas e o motor EncSubst em
 * _Shared/DADOS.pas):
 *   - o texto é gravado em latin1 com " trocado por ¤ e \ por ¥;
 *   - »XX[nnn] é um marcador (código de 2 a 4 caracteres, alguns com acento; nnn = largura, [000] = o valor como está);
 *     o MESMO código muda de sentido conforme a lista do tipo do documento: LIST_OUTROS (C, DV, OC, OV, PC) e LIST_OS
 *     (OS, PV, LT) — e a ordem de produção (PR) tem os códigos dela —, ex.: S0 é "Código do solicitante" em OUTROS e "Série do produto" em OS;
 *   - uma linha só com »»[PROD] (ou [SERV], [PARC]...) faz a LINHA SEGUINTE do HTML se repetir para cada produto
 *     (serviço, parcela...);
 *   - na OS, »»[CHEC] + linha do check-list + »»[ITEN] + linha do item: para cada check-list, a linha dele e, abaixo, uma
 *     linha para cada item marcado.
 *
 * Aqui: o marcador vira a variável com nome ({{cliente.nome}}), a repetição vira data-repetir="itens" no <tr> da linha
 * seguinte (ou num <div> em volta dela) — o check-list com itens vira <tbody data-repetir="checklists"> com a linha do
 * item marcada data-repetir="checklist_itens" (ou <div>s, fora de tabela) — e o que não tem tradução fica marcado para revisão
 * (<span class="doc-revisar" data-revisar="»XX[000]">), aparece em amarelo no editor e não sai no documento.
 * A largura fixa ([nnn] diferente de 000) não vale no HTML do SAX Web e é ignorada (aviso).
 */

const LISTA_DO_TIPO_DOC = { C: 'OUTROS', DV: 'OUTROS', OC: 'OUTROS', OV: 'OUTROS', PC: 'OUTROS', OS: 'OS', PV: 'OS', LT: 'OS', PR: 'PR' };

// Repetições do desktop com equivalente na web
const REPETICOES = {
	PROD: 'itens', SERV: 'servicos', PARC: 'parcelas', CHEC: 'checklists', GRAD: 'grades', CONT: 'contatos', SOCIO: 'socios',
	VEND: 'vendedores', SUBP: 'subprodutos', PARCS: 'parcelas_servico',
};
// Repetições que só valem logo abaixo da linha repetida do pai: »»[PROD] + linha do produto + »»[COMP] + linha do item da
// composição (e o check-list com os itens dele)
const FILHAS = { itens: { nome: 'COMP', lista: 'composicao' }, checklists: { nome: 'ITEN', lista: 'checklist_itens' } };
const NOMES_REPETICAO = {
	VEND: 'vendedores', COMP: 'composição do produto', SUBP: 'subprodutos', ITEN: 'itens do check-list', PARCS: 'parcelas de serviço',
	CONT: 'contatos do cliente', GRAD: 'grades', SOCIO: 'sócios', CHEC: 'check-lists',
};

// Marcadores com o mesmo sentido nas duas listas (fora das repetições)
const COMUNS = {
	A0: 'cliente.codigo', A1: 'cliente.nome', A2: 'cliente.apelido', Y0: 'cliente.data_nascimento', Y1: 'cliente.pai', Y2: 'cliente.mae',
	A3: 'cliente.endereco', A4: 'cliente.bairro', A5: 'cliente.cep', A6: 'cliente.cidade', A7: 'cliente.uf',
	U1: 'entrega.endereco', U2: 'entrega.bairro', U3: 'entrega.cep', U4: 'entrega.cidade', U5: 'entrega.uf',
	A8: 'cliente.documento', A9: 'cliente.rg_ie', B0: 'cliente.telefone', B1: 'cliente.telefone_residencial', B2: 'cliente.celular', I6: 'cliente.email',
	Y3: 'cliente.local_trabalho', Y4: 'cliente.cargo', A10: 'cliente.rede_codigo', A11: 'cliente.rede_nome', Ô0: 'cliente.email_fiscal',
	// Veículo do documento (cad_veic)
	B3: 'veiculo.placa', B4: 'veiculo.marca', B5: 'veiculo.modelo', B6: 'veiculo.ano', B7: 'veiculo.combustivel', B8: 'veiculo.quilometragem', Ê4: 'veiculo.frota',
	// Vendedor (fora da repetição [VEND], o desktop usa o vendedor do documento)
	B9: 'vendedor.codigo', C0: 'vendedor.nome', C1: 'vendedor.apelido', C2: 'vendedor.telefone', C3: 'vendedor.celular', C4: 'vendedor.email',
	L6: 'vendedor.endereco', L7: 'vendedor.bairro', L8: 'vendedor.cep', L9: 'vendedor.cidade', M0: 'vendedor.uf', CD: 'vendedor.data_ativacao',
	E5: 'documento.forma_pagamento',
	// Transportadora do documento (sem ela, "O MESMO")
	F8: 'transportadora.nome', FF1: 'transportadora.endereco', FF2: 'transportadora.numero', FF3: 'transportadora.complemento', FF4: 'transportadora.bairro',
	FF5: 'transportadora.cidade', FF6: 'transportadora.uf', FF7: 'transportadora.cep', FF8: 'transportadora.telefone', FF9: 'transportadora.celular',
	// Orçamento/pedido
	F0: 'documento.numero', P0: 'documento.id_interna', V8: 'documento.data_cadastro', V9: 'documento.hora_cadastro', F1: 'documento.data_emissao',
	I7: 'documento.hora_cadastro', I8: 'documento.previsao_entrega', Q2: 'entrega.informacoes', V5: 'contrato.inicio_vigencia', V6: 'contrato.fim_vigencia',
	F3: 'documento.contato', Z6: 'contrato.representante_nome', Z7: 'contrato.representante_cpf', Z8: 'contrato.representante_rg',
	Y5: 'contrato.testemunha1_nome', Z2: 'contrato.testemunha1_cpf', Z3: 'contrato.testemunha1_rg', Y6: 'contrato.testemunha2_nome', Z4: 'contrato.testemunha2_cpf',
	Z5: 'contrato.testemunha2_rg', F4: 'documento.observacoes', N9: 'documento.observacoes_2', F6: 'documento.validade', F7: 'documento.tipo_frete',
	L1: 'totais.ipi', À7: 'totais.icms_st', Á0: 'totais.iss', G2: 'totais.outras_despesas', G3: 'totais.frete', Á2: 'totais.seguro',
	O9: 'totais.quantidade_produtos', G4: 'totais.produtos_bruto', G5: 'totais.servicos_bruto', G6: 'totais.desconto_produtos', G8: 'totais.desconto_servicos',
	O3: 'totais.produtos', O4: 'totais.servicos', H0: 'totais.descontos', H1: 'totais.percentual_descontos', H3: 'totais.geral_bruto', H2: 'totais.geral',
	Z9: 'totais.geral_extenso',
	P7: 'documento.hora_previsao', F2: 'documento.tabela', F22: 'documento.tabela_preco_codigo', F23: 'documento.tabela_preco', V7: 'documento.dados_complementares',
	I9: 'documento.observacao_fixa', F5: 'documento.garantia', F9: 'documento.placa_veiculo', G0: 'documento.uf_veiculo', G1: 'documento.numero_veiculo',
	X9: 'documento.peso_bruto', Ê2: 'documento.peso_liquido', CC8: 'documento.caracteristica_peso', CC9: 'documento.caracteristica_volume',
	Á9: 'documento.prazo_medio', Í1: 'documento.os_solicitante', Í2: 'documento.contrato_solicitante', Í3: 'documento.empenho_produto',
	Í6: 'documento.empenho_servico', Í8: 'documento.volumes', Í9: 'documento.especie', Í10: 'documento.metros_cubicos', W10: 'documento.status_codigo',
	CX0: 'documento.tipo_pedido', Ê3: 'documento.responsavel_coleta_codigo', Y00: 'documento.colunas_grade',
	À5: 'totais.base_ipi', À6: 'totais.base_icms_st', À10: 'totais.base_icms', À11: 'totais.icms', À8: 'totais.icms_recolhido', À9: 'totais.irrf', Á1: 'totais.inss',
	Â4: 'totais.preco_tabela_unitarios', Â5: 'totais.preco_tabela', L3: 'totais.custo_medio_produtos', L4: 'totais.ultimo_custo_produtos',
	L5: 'totais.custo_medio_subprodutos', W4: 'totais.ultimo_custo_subprodutos', L0: 'totais.quantidade_menor_unidade', P30: 'totais.quantidade_produtos',
	G7: 'totais.percentual_desconto_produtos', G9: 'totais.percentual_desconto_servicos', Á7: 'totais.produtos_tributos',
	Z10: 'totais.servicos_bruto_extenso', Z11: 'totais.servicos_extenso', W0: 'totais.peso_produtos', P24: 'totais.peso_produtos',
	P25: 'totais.peso_separado', P26: 'totais.peso_movimentado', P27: 'totais.peso_faturado',
	// Empresa
	H4: 'empresa.razao_social', H5: 'empresa.nome_fantasia', H6: 'empresa.endereco', H7: 'empresa.bairro', H8: 'empresa.cep', H9: 'empresa.cidade',
	I0: 'empresa.uf', À3: 'empresa.cnpj', À4: 'empresa.inscricao_estadual', I1: 'empresa.telefone', I2: 'empresa.fax', I3: 'empresa.email', U0: 'empresa.logo',
	// Usuário e outros
	J0: 'usuario.codigo', J1: 'usuario.nome', J2: 'usuario.apelido', K0: 'usuario.email', J3: 'usuario.endereco', J4: 'usuario.bairro', J5: 'usuario.cep',
	J6: 'usuario.cidade', J7: 'usuario.uf', J8: 'usuario.telefone', J9: 'usuario.celular', I4: 'documento.data_hoje', I5: 'documento.data_hoje_extenso', W5: 'documento.hora_hoje',
};
// Só na lista LIST_OUTROS (C, DV, OC, OV, PC)
const SO_OUTROS = {
	GG2: 'documento.setor', GG1: 'documento.setor_codigo', E11: 'totais.parcelas', CX8: 'totais.parcelas_extenso', Í0: 'contrato.dias_vigencia', CX0: 'documento.tipo_pedido',
	CX1: 'contrato.valor_parcela', CX2: 'contrato.valor_parcela_extenso', CX3: 'contrato.meses_vigencia', CX4: 'contrato.meses_vigencia_extenso',
	W11: 'documento.status', CX9: 'contrato.dias_vigencia_extenso',
	// Garantia da OS (lista de outros documentos)
	Í4: 'os.data_garantia', Í5: 'os.dias_garantia',
};
// Marcadores que o desktop imprime em branco nos documentos de venda: saem do modelo com um aviso
const EM_BRANCO = {
	OUTROS: { S0: 'Código do solicitante', S1: 'Nome do solicitante' },
	OS: {},
	// Custos, previsões e valores de venda que a ordem de produção do desktop troca por um espaço
	PR: Object.fromEntries(['A6', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'F0', 'F2', 'F7', 'G0', 'G6', 'G8', 'H1', 'H2', 'H3', 'H4', 'H7', 'H8', 'H9', 'I0', 'I1', 'I3', 'I4', 'I5', 'K0', 'L2', 'L9', 'M0', 'M1', 'M2', 'M3', 'M4']
		.map((codigo) => [codigo, ROTULOS.PR[codigo]])),
	todas: { XJK: 'Número do pedido do fornecedor, só no pedido de compra' },
};
// Séries de posição fixa do desktop (ProxCampo): Q00–Q39 classificações fiscais (código, código reduzido — o mesmo —, NCM
// e descrição), V00–V47 parcelas e W15–W62 parcelas de serviço (número, valor, vencimento e tipo de recebimento)
function seriesFixas() {
	const serie = (inicio, quantidade, grupo, campos) => {
		const saida = {};
		const numero = Number(inicio.slice(1));
		for (let k = 0; k < quantidade * campos.length; k++) {
			const ordem = String(Math.floor(k / campos.length) + 1).padStart(2, '0');
			saida[inicio[0] + String(numero + k).padStart(2, '0')] = `${grupo}.p${ordem}_${campos[k % campos.length]}`;
		}
		return saida;
	};
	return {
		...serie('Q00', 10, 'classificacao_fixa', ['codigo', 'codigo', 'ncm', 'descricao']),
		...serie('V00', 12, 'parcela_fixa', ['numero', 'valor', 'vencimento', 'tipo_recebimento']),
		...serie('W15', 12, 'parcela_servico_fixa', ['numero', 'valor', 'vencimento', 'tipo_recebimento']),
	};
}
const SERIES_FIXAS = seriesFixas();

// Só na lista LIST_OS (OS, PV, LT)
const SO_OS = {
	P9: 'documento.data_aprovacao', AA0: 'documento.setor',
	// Ordem de serviço (uFuncoesImpressaoOrcamento.pas: »R0–»R9, »S0–»S2, »T1, »T2, »T10–»T16 e o técnico »ZZ/»YY/»WW)
	R0: 'os.hora_aprovacao', R1: 'os.data_inicio', R2: 'os.hora_inicio', R3: 'os.data_termino', R4: 'os.hora_termino',
	R5: 'os.tipo_codigo', R6: 'os.tipo', R7: 'os.local', R8: 'equipamento.codigo', R9: 'equipamento.descricao',
	S0: 'equipamento.serie', S1: 'os.nf_entrada', S2: 'os.pedido_compra', T1: 'equipamento.patrimonio',
	T10: 'equipamento.modelo', T11: 'equipamento.voltagem', T12: 'equipamento.cor', T13: 'equipamento.acessorio',
	T14: 'equipamento.observacao_cliente', T15: 'equipamento.observacao_oficina', T16: 'equipamento.defeito',
	ZZ: 'os.tecnico_execucao_codigo', YY: 'os.tecnico_execucao', WW: 'os.tecnico_execucao_apelido',
	// Lote do produto locado atendido na OS (no pedido o desktop imprime vazio)
	T2: 'os.lote',
};
// Na ordem de serviço os campos de observação são "Defeito" e "Solução" (mesmos dados de documento.observacoes/_2)
const SO_OS_ORDEM = { F4: 'os.defeito', N9: 'os.solucao' };

// Dentro da linha repetida (o mesmo código pode ter outro sentido fora dela)
const NA_REPETICAO = {
	itens: {
		C5: 'item.sequencia', C6: 'item.codigo', C9: 'item.descricao', W1: 'item.complemento', K2: 'item.marca', P6: 'item.ncm', O5: 'item.unidade',
		D1: 'item.quantidade', D2: 'item.unitario', O1: 'item.desconto', O2: 'item.unitario_liquido', D3: 'item.total_bruto', N2: 'item.desconto',
		N4: 'item.total', N3: 'item.percentual_desconto', X0: 'item.referencia',
		C7: 'item.codigo_barras', C8: 'item.identificacao_1', Á4: 'item.identificacao_2', Q1: 'item.ipi', N5: 'item.percentual_ipi',
		Á5: 'item.icms_st_unitario', Í7: 'item.icms_st', V3: 'item.total_tributos', D4: 'item.aprovado', Ê7: 'item.estoque',
		P8: 'item.codigo_cliente', T7: 'item.descricao_reduzida', T3: 'item.descricao_cliente', Â1: 'item.referencia_descricao', Â2: 'item.referencia_codigo',
		T8: 'item.aplicacao', T4: 'item.mensagem', P5: 'item.classificacao_codigo', D0: 'item.local', M5: 'item.local', DT1: 'item.data_prevista_entrega',
		Q3: 'item.unidade_1', Q4: 'item.unidade_2', Q5: 'item.unidade_3', Q6: 'item.descricao_unidade_1', Q7: 'item.descricao_unidade_2', Q8: 'item.descricao_unidade_3',
		V0: 'item.quantidade_1', V1: 'item.quantidade_2', V2: 'item.quantidade_3', À0: 'item.unitario_1', À1: 'item.unitario_2', À2: 'item.unitario_3',
		W3: 'item.unidade_menor', W8: 'item.descricao_unidade', W9: 'item.descricao_unidade_menor', P2: 'item.quantidade_menor', T9: 'item.unitario_menor',
		Á3: 'item.quantidade_caracteristica', P19: 'item.quantidade_divisao', K3: 'item.custo_medio', K4: 'item.ultimo_custo', Y7: 'item.preco_tabela',
		K5: 'item.custo_medio_total', K6: 'item.ultimo_custo_total', Y8: 'item.preco_tabela_total', Z0: 'item.desconto_tabela', Y9: 'item.percentual_desconto_tabela',
		Á6: 'item.percentual_icms_st', P31: 'item.base_icms', P32: 'item.icms', P33: 'item.aliquota_icms', S7: 'item.garantia_meses', S8: 'item.garantia_ate',
		Ê3: 'item.lotes', Z1: 'item.lotes_quebra', Ê5: 'item.referencias', Ê6: 'item.referencias_quebra', Ê1: 'item.peso', P21: 'item.volumes',
		P22: 'item.peso_total', P23: 'item.valor_por_peso', Ê8: 'item.estoque_real', Á8: 'item.foto', Â3: 'item.ambiente',
		P10: 'item.edicao_numero', P11: 'item.edicao_mes_ano', P12: 'item.edicao_volume', P13: 'item.edicao_status', P14: 'item.edicao_lancamento',
		P15: 'item.edicao_liberacao', P16: 'item.edicao_fechamento', P17: 'item.periodico_codigo', P18: 'item.periodico',
	},
	servicos: {
		D5: 'servico.sequencia', D6: 'servico.codigo', D7: 'servico.descricao', V4: 'servico.complemento', E1: 'servico.quantidade', E2: 'servico.unitario',
		E3: 'servico.total_bruto', N6: 'servico.desconto', N7: 'servico.percentual_desconto', N8: 'servico.total',
		D8: 'servico.grupo', E4: 'servico.aprovado', D9: 'servico.marca', E0: 'servico.modelo', Ê0: 'servico.outro_codigo', Ê9: 'servico.tipo',
		S9: 'servico.garantia_meses', T0: 'servico.garantia_ate',
	},
	parcelas: { E6: 'parcela.numero', E7: 'parcela.valor', E8: 'parcela.vencimento', E9: 'parcela.tipo_recebimento', E10: 'parcela.dias', ZU: 'parcela.dias' },
	checklists: { S3: 'checklist.codigo', S4: 'checklist.descricao', Q9: 'checklist.itens' },
	checklist_itens: { S5: 'checklist_item.codigo', S6: 'checklist_item.descricao' },
	grades: {
		M1: 'grade.sequencia', M2: 'grade.codigo', M3: 'grade.referencia', M4: 'grade.descricao', T5: 'grade.descricao_reduzida', T6: 'grade.aplicacao',
		K1: 'grade.marca', P4: 'grade.ncm', M6: 'grade.unidade', M7: 'grade.quantidade', M8: 'grade.unitario', M9: 'grade.desconto_unitario',
		N0: 'grade.unitario_liquido', N1: 'grade.total_bruto', O0: 'grade.desconto', O6: 'grade.total', O7: 'grade.percentual_desconto',
		P3: 'grade.classificacao_codigo', M5: 'grade.local', Q0: 'grade.ipi', O8: 'grade.percentual_ipi', Z00: 'grade.quantidades_itens',
		Q3: 'grade.unidade_1', Q4: 'grade.unidade_2', Q5: 'grade.unidade_3', Q6: 'grade.descricao_unidade_1', Q7: 'grade.descricao_unidade_2', Q8: 'grade.descricao_unidade_3',
		V0: 'grade.quantidade_1', V1: 'grade.quantidade_2', V2: 'grade.quantidade_3', À0: 'grade.unitario_1', À1: 'grade.unitario_2', À2: 'grade.unitario_3',
		W2: 'grade.unidade_menor', W6: 'grade.descricao_unidade', W7: 'grade.descricao_unidade_menor', P1: 'grade.quantidade_menor', U6: 'grade.unitario_menor',
	},
	contatos: {
		A20: 'contato.nome', A21: 'contato.data_nascimento', A22: 'contato.telefone', A23: 'contato.ramal', A24: 'contato.fax', A25: 'contato.celular',
		A26: 'contato.email', A27: 'contato.observacoes', A28: 'contato.endereco', A29: 'contato.numero', A30: 'contato.complemento', A31: 'contato.bairro',
		A32: 'contato.cep', A33: 'contato.cidade', A34: 'contato.uf', A35: 'contato.pais', A36: 'contato.email_endereco', A37: 'contato.cno', A38: 'contato.cni',
	},
	socios: { CX5: 'socio.nome', CX6: 'socio.cpf', CX7: 'socio.quota' },
	vendedores: {
		B9: 'vendedor_lista.codigo', C0: 'vendedor_lista.nome', C1: 'vendedor_lista.apelido', C2: 'vendedor_lista.telefone', C3: 'vendedor_lista.celular',
		C4: 'vendedor_lista.email', L6: 'vendedor_lista.endereco', L7: 'vendedor_lista.bairro', L8: 'vendedor_lista.cep', L9: 'vendedor_lista.cidade',
		M0: 'vendedor_lista.uf', CD: 'vendedor_lista.data_ativacao',
	},
	parcelas_servico: {
		E12: 'parcela_servico.numero', E13: 'parcela_servico.valor', E14: 'parcela_servico.vencimento', E15: 'parcela_servico.tipo_recebimento', E16: 'parcela_servico.dias',
	},
};
// Composição do produto (»»[COMP]) e subprodutos (»»[SUBP]) usam os mesmos códigos (o desktop grava o último custo em »L8,
// apesar do rótulo »K8)
for (const [lista, escopo] of [['composicao', 'componente'], ['subprodutos', 'subproduto']]) {
	const campos = {
		U7: 'sequencia', U8: 'codigo', U9: 'codigo_barras', X0: 'identificacao_1', X1: 'descricao', X2: 'descricao_reduzida', X3: 'aplicacao', X4: 'mensagem',
		X5: 'unidade', X6: 'quantidade', K7: 'custo_medio', K8: 'ultimo_custo', L8: 'ultimo_custo', K9: 'custo_medio_total', L2: 'ultimo_custo_total',
		X7: 'garantia_meses', X8: 'garantia_ate',
	};
	NA_REPETICAO[lista] = Object.fromEntries(Object.entries(campos).map(([codigo, campo]) => [codigo, `${escopo}.${campo}`]));
}
// Na lista LIST_OUTROS, »Ê9 dentro da linha do produto é o "Valor total dos produtos + tributos" do item
const NA_REPETICAO_OUTROS = { itens: { Ê9: 'item.total_tributos' } };
// Escopos das variáveis de lista (item., servico., grade....): fora da linha repetida ficam para revisar
const ESCOPOS_LISTA = new Set(Object.values(catalogo.LISTAS).map((l) => l.escopo));
// Variáveis de lista também valem fora da repetição? Não: fora dela o código fica para revisão.

// Ordem de produção (TIPO_DOC 'PR'): o desktop não usa LIST_OUTROS nem LIST_OS, os códigos são os do
// ImprimirProducaoConf (u_consultaOrdemProducao.pas) e valem só para ela
const SO_PR = {
	A0: 'ordem.codigo', A1: 'ordem.lote', A2: 'ordem.inicio_completo', A3: 'ordem.previsao_completo', A4: 'ordem.codigo_producao', A5: 'ordem.termino_completo',
	A7: 'ordem.quantidade', A8: 'ordem.perdido', A9: 'ordem.produzido', B0: 'ordem.tempo_previsto', B1: 'ordem.tempo_gasto', E0: 'ordem.observacoes',
	F1: 'produto.codigo', F3: 'produto.codigo_barras', F4: 'produto.referencia', F5: 'produto.descricao', F6: 'produto.descricao_reduzida', F8: 'produto.aplicacao', F9: 'produto.marca',
	G1: 'produto.mensagem', G2: 'produto.classificacao_codigo', G3: 'produto.ncm', G4: 'produto.local', G5: 'produto.unidade', G7: 'ordem.produzido', G9: 'produto.custo_medio',
	H0: 'produto.ultimo_custo', H5: 'produto.custo_medio_total', H6: 'produto.ultimo_custo_total', I2: 'produto.garantia_meses',
	R0: 'usuario.codigo', R1: 'usuario.nome', R2: 'usuario.apelido', R3: 'usuario.endereco', R4: 'usuario.bairro', R5: 'usuario.cep', R6: 'usuario.cidade', R7: 'usuario.uf',
	R8: 'usuario.telefone', S0: 'usuario.celular', S1: 'usuario.email',
};
const REPETICOES_PR = {
	COMP: 'componentes_op', OPER: 'operacoes_op', APON: 'apontamentos_op', CONT: 'pedidos_op', CARA: 'caracteristicas_op', RECU: 'recursos_op', MAQU: 'maquinas_op', TERC: 'operadores_op',
};
// [PROD] e [USUA] só avisam o desktop que a linha seguinte é do produto ou do usuário (um só em cada ordem): não repetem
const SEM_REPETICAO_PR = ['PROD', 'USUA'];
const NA_REPETICAO_PR = {
	componentes_op: {
		J0: 'material.item', J1: 'material.codigo_barras', J2: 'material.referencia', J3: 'material.descricao', J4: 'material.descricao_reduzida', J5: 'material.ultimo_custo',
		J6: 'material.mensagem', J7: 'material.classificacao_codigo', J8: 'material.setor', J9: 'material.quantidade', K1: 'material.utilizado', K2: 'material.total', K3: 'material.perdido',
		K4: 'material.devolvido', K5: 'material.substituido', K6: 'material.substituto_codigo', K7: 'material.substituto_descricao',
	},
	operacoes_op: {
		N0: 'operacao.codigo', N1: 'operacao.descricao', N2: 'operacao.tempo_previsto', N3: 'operacao.tempo_gasto', N4: 'operacao.perdido', N5: 'operacao.produzido', N6: 'operacao.sequencia',
	},
	apontamentos_op: {
		L0: 'apontamento.codigo', L1: 'apontamento.operacao', L3: 'apontamento.tempo_previsto', L4: 'apontamento.data_inicio', L5: 'apontamento.hora_inicio', L6: 'apontamento.data_termino',
		L7: 'apontamento.hora_termino', L8: 'apontamento.tempo_gasto', M5: 'apontamento.produzido', M6: 'apontamento.perdido', M7: 'apontamento.quantidade',
	},
	pedidos_op: { U0: 'pedido.numero', U1: 'pedido.cliente_razao', U2: 'pedido.data', U3: 'pedido.total' },
	caracteristicas_op: { Q0: 'caracteristica.item', Q1: 'caracteristica.codigo', Q2: 'caracteristica.descricao', Q3: 'caracteristica.valor' },
	recursos_op: { T0: 'recurso.item', T1: 'recurso.codigo', T2: 'recurso.nome', T3: 'recurso.tempo_previsto' },
	maquinas_op: { O1: 'maquina.codigo', O2: 'maquina.nome' },
	operadores_op: { P0: 'operador.codigo', P1: 'operador.nome' },
};
// Repetição em que cada código da ordem vale (fora dela o marcador fica para revisar)
const LISTA_DO_CODIGO_PR = Object.fromEntries(Object.entries(NA_REPETICAO_PR).flatMap(([lista, campos]) => Object.keys(campos).map((c) => [c, lista])));

const MARCADOR = /»([^\s[\]»<>"'&;]{1,4})\[(\d{1,3})\]/g;
const LINHA_REPETICAO = /^\s*»»\[([A-Z]+)\]\s*(.*)$/;
// Na ordem de produção o desktop procura »[PROD] em qualquer ponto da linha e não imprime o resto dela
const LINHA_REPETICAO_PR = /»\[([A-Z]{4})\]()/;

/** Tabela de tradução da lista: { codigo: variavel } (fora das repetições). */
function tabela(lista, tipoWeb) {
	if (lista === 'PR') return { ...SO_PR };
	return { ...COMUNS, ...SERIES_FIXAS, ...(lista === 'OS' ? SO_OS : SO_OUTROS), ...(tipoWeb === 'ordem_servico' ? SO_OS_ORDEM : {}) };
}

/**
 * CONFIGURACAO de config_impressao → texto. O desktop grava em latin1, mas há bancos em que o texto foi gravado em UTF-8
 * (lido como latin1, o » vira "Â»" e nenhum marcador nem repetição é reconhecido): vale o UTF-8 quando os bytes são
 * UTF-8 válido.
 */
function textoDoBanco(valor) {
	if (valor === undefined || valor === null) return '';
	const bytes = Buffer.isBuffer(valor) ? valor : (/Â[»«¤¥]/.test(String(valor)) ? Buffer.from(String(valor), 'latin1') : null);
	if (!bytes) return String(valor);
	try {
		const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		if (/[^\x00-\x7f]/.test(utf8)) return utf8;
	} catch (e) { /* não é UTF-8: latin1 */ }
	return bytes.toString('latin1');
}

/** HTML gravado pelo desktop → texto normal (¤ → ", ¥ → \). */
function decodificar(texto) {
	return String(texto || '').split('¤').join('"').split('¥').join('\\');
}

/**
 * Converte o HTML do desktop para o editor do SAX Web.
 * Devolve { conteudo, traduzidos, pendentes: [{ marcador, rotulo, vezes }], avisos: [], variaveis: [chaves usadas] }.
 */
function converter(textoDesktop, { tipoDoc, tipoWeb } = {}) {
	const lista = LISTA_DO_TIPO_DOC[tipoDoc] || 'OUTROS';
	const mapa = tabela(lista, tipoWeb);
	const ordem = lista === 'PR';
	const naRepeticao = ordem ? NA_REPETICAO_PR : NA_REPETICAO;
	const repeticoes = ordem ? REPETICOES_PR : REPETICOES;
	const linhaRepeticao = ordem ? LINHA_REPETICAO_PR : LINHA_REPETICAO;
	const rotulos = ROTULOS[lista] || {};
	const variaveis = tipoWeb ? catalogo.variaveis(tipoWeb) : null;
	const pendentes = new Map();
	const avisos = new Set();
	const usadas = new Set();
	let traduzidos = 0;

	const pendente = (marcador, codigo, motivo) => {
		const p = pendentes.get(marcador) || { marcador, rotulo: rotulos[codigo] || 'Marcador desconhecido', motivo, vezes: 0 };
		p.vezes++;
		pendentes.set(marcador, p);
	};

	const traduzirLinha = (linha, repeticao) => {
		let saida = '';
		let ultimo = 0;
		for (const m of linha.matchAll(MARCADOR)) {
			const [inteiro, codigo, largura] = m;
			const dentroDeMarca = linha.lastIndexOf('<', m.index) > linha.lastIndexOf('>', m.index);
			saida += linha.slice(ultimo, m.index);
			ultimo = m.index + inteiro.length;
			if (Number(largura) > 0) avisos.add('A largura fixa dos marcadores ([010], [040]...) não vale no MaestriaTech: o valor sai inteiro. Ajuste a largura pelas colunas da tabela.');
			let chave = (repeticao && ((lista === 'OUTROS' && (NA_REPETICAO_OUTROS[repeticao] || {})[codigo]) || naRepeticao[repeticao][codigo])) || mapa[codigo];
			let motivo = '';
			if (!chave && ordem && LISTA_DO_CODIGO_PR[codigo]) motivo = 'fora da linha repetida';
			// Variável de lista fora da linha repetida, ou que não existe no tipo do documento: revisar
			if (chave && ESCOPOS_LISTA.has(chave.split('.')[0]) && !repeticao) { motivo = 'fora da linha repetida'; chave = null; }
			if (chave && variaveis && !variaveis[chave]) { motivo = 'não existe neste tipo de documento'; chave = null; }
			if (!chave && repeticao && !motivo && !(ordem && EM_BRANCO.PR[codigo])) motivo = 'sem equivalente no MaestriaTech';
			const emBranco = !chave && !motivo && ((EM_BRANCO[lista] || {})[codigo] || EM_BRANCO.todas[codigo]);
			if (emBranco) {
				avisos.add(`»${codigo} (${emBranco}) sai em branco na impressão do desktop deste documento e foi retirado.`);
				continue;
			}
			if (chave) {
				traduzidos++;
				usadas.add(chave);
				saida += `{{${chave}}}`;
			} else {
				pendente(inteiro, codigo, motivo || 'sem equivalente no MaestriaTech');
				saida += dentroDeMarca ? '' : `<span class="doc-revisar" data-revisar="${html.escapar(inteiro)}">${html.escapar(inteiro)}</span>`;
			}
		}
		return saida + linha.slice(ultimo);
	};

	const linhas = decodificar(textoDesktop).split(/\r?\n/);
	const saida = [];
	for (let i = 0; i < linhas.length; i++) {
		const m = linhaRepeticao.exec(linhas[i]);
		if (!m) { saida.push(traduzirLinha(linhas[i], null)); continue; }
		const [, nome, resto] = m;
		if (ordem && SEM_REPETICAO_PR.includes(nome)) continue;
		const listasDoTipo = tipoWeb ? catalogo.listas(tipoWeb).map((l) => l.chave) : Object.keys(catalogo.LISTAS);
		// Repetição sem equivalente neste tipo (ex.: check-lists fora da OS) fica para revisar
		const repeticao = repeticoes[nome] && listasDoTipo.includes(repeticoes[nome]) ? repeticoes[nome] : null;
		if (resto.trim()) saida.push(traduzirLinha(resto, null));
		let seguinte = i + 1 < linhas.length ? linhas[i + 1] : '';
		i++;
		if (!repeticao) {
			const motivo = nome === 'COMP' ? 'a composição precisa vir logo abaixo da linha repetida do produto (»»[PROD])'
				: `repetição de ${NOMES_REPETICAO[nome] || nome} sem equivalente no MaestriaTech`;
			pendente(`»»[${nome}]`, nome, motivo);
			saida.push(traduzirLinha(seguinte, null));
			continue;
		}
		// Pai + filha (como o desktop lê): »»[PROD] + linha do produto + »»[COMP] + linha do item da composição, ou
		// »»[CHEC] + linha do check-list + »»[ITEN] + linha do item: o pai e, dentro dele, uma linha por item da filha
		const filhaDoPai = FILHAS[repeticao];
		const filhaDepois = filhaDoPai && i + 2 < linhas.length ? LINHA_REPETICAO.exec(linhas[i + 1]) : null;
		if (filhaDepois && filhaDepois[1] === filhaDoPai.nome && listasDoTipo.includes(filhaDoPai.lista)) {
			const pai = traduzirLinha(seguinte, repeticao);
			const filha = traduzirLinha(linhas[i + 2], filhaDoPai.lista);
			if (filhaDepois[2].trim()) saida.push(traduzirLinha(filhaDepois[2], null));
			const trPai = /<tr\b/i.test(pai);
			const trFilha = /<tr\b/i.test(filha);
			if (trPai && trFilha) saida.push(`<tbody data-repetir="${repeticao}">${pai}\n${filha.replace(/<tr\b/i, `<tr data-repetir="${filhaDoPai.lista}"`)}</tbody>`);
			else if (!trPai && !trFilha) saida.push(`<div data-repetir="${repeticao}">${pai}\n<div data-repetir="${filhaDoPai.lista}">${filha}</div></div>`);
			else {
				// Uma linha de tabela e a outra fora dela: não dá para juntar; o pai se repete e a filha fica para revisar
				const quem = filhaDoPai.nome === 'ITEN' ? 'do check-list e a dos itens' : 'do produto e a da composição';
				pendente(`»»[${filhaDoPai.nome}]`, filhaDoPai.nome, `a linha ${quem} precisam estar as duas na tabela (ou as duas fora dela)`);
				saida.push(trPai ? pai.replace(/<tr\b/i, `<tr data-repetir="${repeticao}"`) : `<div data-repetir="${repeticao}">${pai}</div>`, traduzirLinha(linhas[i + 2], null));
			}
			i += 2;
			continue;
		}
		// »»[CHEC] seguido direto de »»[ITEN]: os itens do check-list saem juntos em {{checklist.itens}}
		const iten = ordem ? null : LINHA_REPETICAO.exec(seguinte);
		if (iten && iten[1] === 'ITEN' && i + 1 < linhas.length) {
			pendente('»»[ITEN]', 'ITEN', 'os itens de cada check-list saem juntos na variável "Itens marcados" do check-list');
			seguinte = linhas[i + 1];
			i++;
		}
		seguinte = traduzirLinha(seguinte, repeticao);
		if (/<tr\b/i.test(seguinte)) seguinte = seguinte.replace(/<tr\b/i, `<tr data-repetir="${repeticao}"`);
		else seguinte = `<div data-repetir="${repeticao}">${seguinte}</div>`;
		saida.push(seguinte);
	}

	let texto = saida.join('\n');
	// Logomarca do desktop (arquivo ao lado do HTML gerado: logo.jpg, logo.bmp...) → variável da logomarca
	texto = texto.replace(/(<img\b[^>]*\bsrc\s*=\s*)(["']?)(?!data:|\{\{)[^"'\s>]*logo[^"'\s>]*\2/gi, (x, antes) => { usadas.add('empresa.logo'); return `${antes}"{{empresa.logo}}"`; });

	// Tabelas sem borda no desktop (BORDER ausente ou 0) continuam sem borda (no SAX Web a tabela tem borda por padrão)
	const raiz = html.analisar(texto);
	html.percorrer(raiz, (no) => {
		if (no.tipo !== 'elemento' || no.tag !== 'table') return;
		const borda = Number(no.attrs.border || 0);
		if (!borda && !/border/.test(no.attrs.style || '')) no.attrs.class = `${no.attrs.class ? `${no.attrs.class} ` : ''}doc-sem-borda`;
		delete no.attrs.border;
	});
	return {
		conteudo: html.serializar(raiz).replace(/\n{3,}/g, '\n\n').trim(),
		traduzidos,
		pendentes: [...pendentes.values()],
		avisos: [...avisos],
		variaveis: [...usadas],
		lista,
	};
}

module.exports = {
	converter, decodificar, textoDoBanco, tabela, LISTA_DO_TIPO_DOC, REPETICOES, FILHAS, NA_REPETICAO, NA_REPETICAO_OUTROS, COMUNS, SO_OUTROS, SO_OS, SO_OS_ORDEM,
	SERIES_FIXAS, EM_BRANCO, SO_PR, REPETICOES_PR, NA_REPETICAO_PR,
};
