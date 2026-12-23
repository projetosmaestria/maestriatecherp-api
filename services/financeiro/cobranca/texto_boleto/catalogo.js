/*
 * Variáveis do texto do boleto (Tipos de recebimento > Configuração de impressão de cobrança), as mesmas da janela do SAX
 * desktop (ConfigBoleto.dfm). São duas listas, conforme a origem dos dados:
 *
 *   RECEBIMENTO   código solto no texto (A1), que ocupa a largura da variável: o desktop apaga essa quantidade de caracteres
 *                 a partir do código e escreve o valor no lugar. A janela insere o código já com os espaços da largura.
 *   FATURAMENTO   código com » e tamanho entre colchetes (»A1[000] = tamanho do valor; »A1[030] = 30 caracteres).
 *                 »PROD[1], »SERV[1] e »PARC[1] repetem as n linhas seguintes para cada produto, serviço ou parcela.
 *
 * web: false = variável que só o SAX desktop preenche (no boleto do SAX Web fica em branco e a janela avisa).
 */

const v = (codigo, rotulo, tamanho = 0, extra = {}) => ({ codigo, rotulo, tamanho, ...extra });
const soDesktop = { web: false };
const direita = { alinhar: 'D' };

const RECEBIMENTO = [
	{ grupo: 'Dados do recebimento', variaveis: [
		v('A0', 'Parcela', 5), v('A1', 'Vencimento', 10), v('A2', 'Data de emissão', 10), v('A3', 'Documento', 20), v('A4', 'Valor', 12, direita),
		v('A5', 'Juros por dia após o vencimento', 50), v('A6', 'Multa após o vencimento', 50),
		v('B5', 'Valor por extenso (1ª parte)', 50), v('B6', 'Valor por extenso (2ª parte)', 50), v('B7', 'Valor por extenso (3ª parte)', 50),
		v('B8', 'Valor da fatura', 12, direita), v('B9', 'Número da fatura', 10),
		v('C0', 'Dia da emissão', 2), v('C1', 'Mês da emissão (por extenso)', 9), v('C2', 'Ano da emissão (2 dígitos)', 2), v('C3', 'Ano da emissão (4 dígitos)', 4),
		v('D0', 'Histórico (1ª parte)', 100), v('D1', 'Histórico (2ª parte)', 100), v('D2', 'Histórico (3ª parte)', 100), v('D6', 'Histórico de cobrança', 50),
		v('C4', 'Número do agrupamento de faturas', 10, soDesktop), v('C5', 'Parcela do agrupamento de faturas', 20, soDesktop), v('C7', 'Acréscimo', 12, soDesktop),
		v('D3', 'Banco (fornecedor)', 10, soDesktop), v('D4', 'Agência (fornecedor)', 10, soDesktop), v('D5', 'Conta corrente (fornecedor)', 15, soDesktop),
	] },
	{ grupo: 'Dados do cliente', variaveis: [
		v('A7', 'Razão social / nome', 50), v('C6', 'Telefone', 14), v('A8', 'Endereço', 50), v('A9', 'Bairro', 30), v('B0', 'CEP', 9),
		v('B1', 'Cidade', 30), v('B2', 'Estado', 2), v('B3', 'CNPJ / CPF', 20), v('B4', 'Inscrição estadual / RG', 20),
	] },
	{ grupo: 'Dados da empresa', variaveis: [
		v('L7', 'Razão social', 30), v('L8', 'Nome fantasia', 30), v('L9', 'Endereço', 30), v('M0', 'Bairro', 30), v('M1', 'CEP', 9), v('M2', 'Cidade', 30), v('M3', 'Estado', 2),
		// O desktop corta estas cinco em 2 caracteres; no SAX Web saem inteiras
		...[['M4', 'CNPJ'], ['M5', 'Inscrição estadual'], ['M6', 'Telefone'], ['M7', 'Fax'], ['M8', 'E-mail']].map(([c, r]) => v(c, r, 2, { inteira: true })),
	] },
];

const FATURAMENTO = [
	{ grupo: 'Cliente ou fornecedor', variaveis: [
		v('A0', 'Código', 0, direita), v('A1', 'Razão social / nome'), v('A2', 'Nome fantasia / apelido'), v('A3', 'Endereço'), v('A4', 'Bairro'), v('A5', 'CEP'),
		v('A6', 'Cidade'), v('A7', 'Estado'), v('A8', 'CPF / CNPJ'), v('A9', 'RG / inscrição estadual'), v('B0', 'Telefone comercial'), v('B1', 'Telefone residencial / fax'),
		v('B2', 'Celular'), v('B3', 'E-mail'), v('B4', 'Contato'),
		v('Q9', 'Endereço de entrega'), v('R9', 'Bairro de entrega'), v('T7', 'CEP de entrega'), v('T8', 'Cidade de entrega'), v('T9', 'Estado de entrega'),
		v('N1', '% de acréscimo', 0, { ...direita, ...soDesktop }), v('N2', '% de desconto', 0, { ...direita, ...soDesktop }),
		v('A10', 'Código da rede / grupo', 0, soDesktop), v('A11', 'Nome da rede / grupo', 0, soDesktop),
	] },
	{ grupo: 'Faturamento', variaveis: [
		v('H9', 'Número do faturamento', 0, direita), v('I2', 'Data de emissão'), v('I3', 'Hora de saída / entrada'), v('I4', 'Data de saída / entrada'), v('I10', 'Competência'),
		v('I0', 'Natureza da operação'), v('I1', 'CFOP'), v('H7', 'Entrada (X)'), v('H8', 'Saída (X)'), v('G0', 'Forma de pagamento'), v('Q8', 'Centro de custo'),
		v('I5', 'Quantidade de volumes', 0, direita), v('I6', 'Espécie'), v('I7', 'Peso bruto', 0, direita), v('I8', 'Peso líquido', 0, direita),
		v('I9', 'Dados adicionais (1)'), v('J0', 'Dados adicionais (2)'), v('J1', 'Dados adicionais (3)'), v('J2', 'Dados adicionais (4)'), v('J3', 'Dados adicionais (5)'),
		v('N5', 'Observações'), v('J4', 'Frete (1 emitente, 2 destinatário)'), v('Z3', 'Histórico de cobrança'),
		v('J5', 'Justificativa do ICMS (1)'), v('N3', 'Justificativa do ICMS (2)'), v('N4', 'Justificativa do ICMS (3)'),
		v('X0', 'Lei de inclusão digital (1)'), v('X1', 'Lei de inclusão digital (2)'), v('X2', 'Lei de inclusão digital (3)'),
		v('O5', 'Descrição do CFOP', 0, soDesktop), v('Q2', 'Número do box', 0, soDesktop),
	] },
	{ grupo: 'Totais', variaveis: [
		...[['L5', 'Total do faturamento'], ['L6', 'Total sem os descontos'], ['S7', 'Crédito utilizado'], ['S8', 'Total menos o crédito'], ['S9', 'Total sem os descontos menos o crédito'],
			['K5', 'Produtos sem desconto'], ['K6', 'Produtos com desconto'], ['K7', 'Desconto dos produtos'], ['K8', '% de desconto dos produtos'],
			['K9', 'Serviços sem desconto'], ['L0', 'Serviços com desconto'], ['L1', 'Desconto dos serviços'], ['L2', '% de desconto dos serviços'],
			['L3', 'Total dos descontos'], ['L4', '% total de desconto'], ['K3', 'Frete'], ['K4', 'Seguro'], ['K2', 'Outras despesas'],
			['J6', 'Base do ICMS'], ['J7', 'Valor do ICMS'], ['J8', 'Base do ICMS-ST'], ['J9', 'Valor do ICMS-ST'], ['K0', 'Valor do IPI'], ['K1', 'Valor do ISSQN'],
			['Y4', 'Valor do INSS'], ['Y5', 'Valor do IRRF'], ['Y6', 'Valor da CSLL'], ['Y7', 'Valor da COFINS'], ['Y8', 'Valor do PIS'],
			['Z1', 'Crédito presumido de ICMS'], ['Z2', 'ICMS recolhido']].map(([c, r]) => v(c, r, 0, direita)),
		...[['S1', 'Coeficiente dos produtos'], ['S2', 'Coeficiente dos serviços'], ['O9', 'Redução da base do ICMS'], ['O8', 'ICMS sem diferimento'], ['Z0', 'ICMS sem redução'],
			['S0', 'ICMS diferido'], ['Y9', 'ICMS reduzido'], ['O7', 'Base do ICMS subtraído'], ['Y0', 'Valor do ICMS subtraído']].map(([c, r]) => v(c, r, 0, { ...direita, ...soDesktop })),
	] },
	{ grupo: 'Produtos', bloco: 'PROD', variaveis: [
		v('D2', 'Sequência', 0, direita), v('D3', 'Código', 0, direita), v('D4', 'Código de barras / nº do fabricante'), v('D5', 'Identificação 1 / nº original'), v('Á4', 'Identificação 2 / outro código'),
		v('D6', 'Descrição'), v('N6', 'Descrição reduzida'), v('S4', 'Aplicação'), v('X3', 'Complemento'), v('X5', 'Observações (primeira linha)'), v('W6', 'Mensagem do produto'), v('S6', 'Marca'),
		v('D7', 'Código reduzido do NCM', 0, direita), v('O4', 'NCM'), v('D8', 'CST / CSOSN'), v('Q0', 'CFOP'), v('D9', 'Unidade'),
		v('E0', 'Quantidade', 0, direita), v('E1', 'Valor unitário sem desconto', 0, direita), v('X8', 'Desconto unitário', 0, direita), v('X4', 'Valor unitário com desconto', 0, direita),
		v('E2', 'Total sem desconto', 0, direita), v('E3', 'Desconto', 0, direita), v('E4', '% de desconto', 0, direita), v('E5', 'Total com desconto', 0, direita),
		v('E6', '% de ICMS', 0, direita), v('W8', 'Justificativa do ICMS'),
		...[['W4', 'Código do produto no cliente'], ['W5', 'Descrição do produto no cliente'], ['Â1', 'Descrição da referência'], ['Â2', 'Código da referência'], ['W7', 'Séries / lotes'],
			['X9', 'Unidade de menor fator'], ['X6', 'Quantidade na unidade de menor fator'], ['X7', 'Valor unitário na unidade de menor fator'],
			['P0', 'Unidade 1'], ['P1', 'Unidade 2'], ['P2', 'Unidade 3'], ['P3', 'Quantidade na unidade 1'], ['P4', 'Quantidade na unidade 2'], ['P5', 'Quantidade na unidade 3'],
			['P6', 'Valor na unidade 1'], ['P7', 'Valor na unidade 2'], ['P8', 'Valor na unidade 3'], ['S5', 'Valor do IPI'], ['E7', '% de IPI'], ['W9', 'Lei de inclusão digital'],
			['Á1', 'Valor do ICMS-ST'], ['Á2', '% de ICMS-ST']].map(([c, r]) => v(c, r, 0, soDesktop)),
	] },
	{ grupo: 'Serviços', bloco: 'SERV', variaveis: [
		v('E8', 'Sequência', 0, direita), v('E9', 'Código', 0, direita), v('F0', 'Aplicação'), v('O6', 'Complemento (ou aplicação)'), v('F1', 'Grupo'), v('F2', 'Marca'), v('F3', 'Modelo'), v('Q1', 'CFOP'),
		v('F4', 'Quantidade', 0, direita), v('F5', 'Valor unitário', 0, direita), v('F6', 'Total sem desconto', 0, direita), v('F7', 'Desconto', 0, direita), v('F8', '% de desconto', 0, direita),
		v('F9', 'Total com desconto', 0, direita), v('Ê0', 'Outro código', 0, direita),
	] },
	{ grupo: 'Parcelas', bloco: 'PARC', variaveis: [
		v('G1', 'Número da parcela', 0, direita), v('N0', 'Número do documento'), v('G2', 'Valor', 0, direita), v('G3', 'Vencimento'), v('G4', 'Tipo de recebimento'),
	] },
	{ grupo: 'Vendedor', variaveis: [
		v('C1', 'Código', 0, direita), v('C2', 'Nome'), v('C3', 'Apelido'), v('C4', 'Endereço'), v('C5', 'Bairro'), v('C6', 'CEP'), v('C7', 'Cidade'), v('C8', 'Estado'), v('C9', 'Telefone'), v('D0', 'Celular'), v('D1', 'E-mail'),
		...[['N7', 'Base da comissão de produtos'], ['N8', '% de comissão de produtos'], ['N9', 'Comissão de produtos'], ['O0', 'Base da comissão de serviços'],
			['O1', '% de comissão de serviços'], ['O2', 'Comissão de serviços'], ['O3', 'Total de comissão']].map(([c, r]) => v(c, r, 0, { ...direita, ...soDesktop })),
	] },
	{ grupo: 'Transportadora', variaveis: [
		v('G5', 'Razão social'), v('G6', 'Endereço'), v('G7', 'Bairro'), v('G8', 'CEP'), v('G9', 'Cidade'), v('H0', 'Estado'), v('H1', 'CNPJ'), v('H2', 'Inscrição estadual'),
		v('H3', 'Placa do veículo'), v('H4', 'Estado do veículo'), v('H5', 'Número dos volumes'), v('H6', 'Marca dos volumes'),
	] },
	{ grupo: 'Empresa', variaveis: [
		v('L7', 'Razão social'), v('L8', 'Nome fantasia'), v('L9', 'Endereço'), v('M0', 'Bairro'), v('M1', 'CEP'), v('M2', 'Cidade'), v('M3', 'Estado'), v('M4', 'CNPJ'), v('M5', 'Inscrição estadual'),
		v('M6', 'Telefone'), v('M7', 'Fax'), v('M8', 'E-mail'), v('Y1', 'CAD/ICMS', 0, soDesktop), v('M9', 'Logomarca', 0, soDesktop),
	] },
	{ grupo: 'Veículo', variaveis: [['B5', 'Placa'], ['B6', 'Marca'], ['B7', 'Modelo'], ['B8', 'Ano'], ['B9', 'Combustível'], ['C0', 'Quilometragem']].map(([c, r]) => v(c, r, 0, soDesktop)) },
	{ grupo: 'Pedido ou ordem de serviço', variaveis: [
		['U0', 'Código'], ['U1', 'Identificação interna'], ['U2', 'Data de cadastro'], ['U3', 'Hora de cadastro'], ['U4', 'Previsão de entrega'], ['U5', 'Horário previsto'], ['P9', 'Informações da entrega'],
		['U6', 'Data de aprovação'], ['U7', 'Hora de aprovação'], ['U8', 'Data de início'], ['U9', 'Hora de início'], ['V0', 'Data de término'], ['V1', 'Hora de término'], ['V2', 'Tabela'], ['V3', 'Contato'],
		['V4', 'Código do tipo de OS'], ['V5', 'Tipo de OS'], ['V6', 'Externa / interna'], ['V7', 'Código do produto do cliente'], ['V8', 'Produto do cliente'], ['V9', 'Série do produto'],
		['W2', 'Patrimônio do produto'], ['W3', 'Lote do produto'], ['W0', 'NF de entrada do produto'], ['W1', 'Pedido de compra do produto'],
	].map(([c, r]) => v(c, r, 0, soDesktop)) },
	{ grupo: 'Faturamentos referenciados', bloco: 'FATU', variaveis: [
		['F10', 'Sequência'], ['F11', 'Código'], ['F12', 'Série'], ['F13', 'Número'], ['F14', 'Emissão'], ['F15', 'Total'],
	].map(([c, r]) => v(c, r, 0, soDesktop)) },
];

const LISTAS = { RECEBIMENTO, FATURAMENTO };
const porCodigo = Object.fromEntries(Object.entries(LISTAS).map(([origem, grupos]) => [origem,
	new Map(grupos.flatMap((g) => g.variaveis.map((x) => [x.codigo, { ...x, grupo: g.grupo, bloco: g.bloco || null }])))]));

/** Lista para a janela: grupos com o que inserir no texto (código com a largura ou com o tamanho). */
function paraTela(origem) {
	return LISTAS[origem].map((g) => ({
		grupo: g.grupo,
		bloco: g.bloco ? `»${g.bloco}[1]` : null,
		variaveis: g.variaveis.map((x) => ({
			codigo: x.codigo, rotulo: x.rotulo, web: x.web !== false, largura: x.tamanho || null,
			inserir: origem === 'RECEBIMENTO' ? x.codigo.padEnd(x.tamanho) : `»${x.codigo}[${x.codigo.length > 2 ? '00' : '000'}]`,
		})),
	}));
}

module.exports = { LISTAS, porCodigo, paraTela };
