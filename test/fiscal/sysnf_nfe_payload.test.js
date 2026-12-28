/*
 * Corpo de emissão da NFC-e (65) e da NF-e (55) para o SysNF (services/fiscal/sysnf/nfe_payload.js): módulo puro, sem banco e sem rede.
 * Confere os grupos de ICMS por CST/CSOSN, PIS/COFINS, IPI, desconto explícito ou embutido, pagamentos, cobrança, transporte,
 * destinatário e as conferências locais que evitam gastar um número fiscal com uma nota que a SEFAZ vai rejeitar.
 * Rodar: npx jest test/fiscal/sysnf_nfe_payload.test
 */
const p = require('../../services/fiscal/sysnf/nfe_payload');
const notas = require('../../utils/notas_debito_credito');

const CNPJ = '11222333000181';
const CPF = '52998224725';

const empresa = (extra = {}) => ({
	CNPJ, INSCRICAO: '90.781658-36', ESTADO: 'PR', COD_CIDADE_IBGE: 4113700, RAZAO_SOCIAL: 'EMPRESA TESTE LTDA', NOME_FANTASIA: 'Teste', ENDERECO: 'Rua A', NUMERO: '10',
	BAIRRO: 'Centro', CIDADE: 'Londrina', CEP: '86010-000', REGIME_TRIBUT: 'S', TIPO_DESC_TRIBUT: 'E', ...extra,
});
const produto = (extra = {}) => ({
	PRODUTO: 55, DESCRICAO: 'REFRIGERANTE COLA', NCM: '22021000', EX: '', CFOP: '5.102', UNIDADE: 'UN', QUANTIDADE: 2, FATOR_QTDE: 1, VALOR_UNITARIO: 5, VALOR_DESCONTO: 0, TOTAL: 10,
	CST: '0102', CST_PIS: '49', CST_COFINS: '49', ALIQ_ICMS: 0, NUM_FABRICANTE: '7891000100103', PRODUTO_SEM_GTIN: 'N', ...extra,
});
const dados = (extra = {}) => ({
	modelo: '65', crt: '1', serieNumero: '1', municipioEmpresa: 'Londrina', empresa: empresa(), param: { DESCRICAO_PROD: '»D6[000]' },
	nf: { NUMERO_NF: 1034, TIPO_TRANSACAO: 'V', NATUREZA: 'VENDA DE MERCADORIA', ENT_SAI_TRANSACAO: '1', PARA_CONSUMO: 'S', CLI_FOR: 'C', FRETE: 'S', OBSERVACOES: '' },
	destinatario: null, itens: [produto()], pagamentos: [{ TIPO_RECEBIMENTO: '01', VALOR: 10, PARCELA: 1 }], duplicatas: [], referencias: [], transportadora: null,
	...extra,
});

describe('CPF, CNPJ e GTIN', () => {
	test('valida o dígito verificador', () => {
		expect(p.cpfValido(CPF)).toBe(true);
		expect(p.cpfValido('529.982.247-25')).toBe(true);
		expect(p.cpfValido('11111111111')).toBe(false);
		expect(p.cpfValido('52998224724')).toBe(false);
		expect(p.cnpjValido(CNPJ)).toBe(true);
		expect(p.cnpjValido('11222333000182')).toBe(false);
		expect(p.cnpjValido('00000000000000')).toBe(false);
		expect(p.gtinValido('7891000100103')).toBe(true);
		expect(p.gtinValido('7891000100104')).toBe(false);
		expect(p.gtinValido('123')).toBe(false);
	});
	test('regime da empresa vira CRT do SysNF', () => {
		expect(p.crtDaEmpresa({ REGIME_TRIBUT: 'S' })).toBe('1');
		expect(p.crtDaEmpresa({ REGIME_TRIBUT: 'SE' })).toBe('2');
		expect(p.crtDaEmpresa({ REGIME_TRIBUT: 'N' })).toBe('3');
	});
});

describe('descrição do produto', () => {
	const it = { PRODUTO: 7, DESCRICAO: 'Cadeira Gamer Preta', NUM_FABRICANTE: '789', COMPLEMENTO: 'azul', N_MARCA: 'ACME' };
	test('modelo padrão »D6[000] usa a descrição inteira, sem acento', () => {
		expect(p.descricaoDoProduto('»D6[000]', { ...it, DESCRICAO: 'Cadeira ação' })).toBe('Cadeira acao');
	});
	test('variáveis e limite de tamanho entre colchetes', () => {
		expect(p.descricaoDoProduto('»D3 - »D6[010] »X3 »S6', it)).toBe('7 - Cadeira Ga azul ACME');
	});
	test('marcador gravado em ISO-8859-1 e lido como U+FFFD também vale', () => {
		expect(p.descricaoDoProduto('�D6[000]', it)).toBe('Cadeira Gamer Preta');
	});
	test('modelo vazio ou sem variável cai na descrição do cadastro', () => {
		expect(p.descricaoDoProduto('', it)).toBe('Cadeira Gamer Preta');
		expect(p.descricaoDoProduto('texto solto', it)).toBe('Cadeira Gamer Preta');
	});
	test('corta em 120 caracteres', () => {
		expect(p.descricaoDoProduto('»D6[000]', { ...it, DESCRICAO: 'x'.repeat(200) }).length).toBe(120);
	});
});

describe('valores do item', () => {
	test('desconto explícito (E): total bruto e desconto separado', () => {
		const v = p.valoresDoItem({ QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 48.38644, VALOR_DESCONTO: 1.32, TOTAL: 48.39 }, 'E');
		expect(v).toEqual({ qtd: 1, unit: 48.38644, total: 48.39, desc: 1.32 });
	});
	test('desconto embutido: o valor unitário já sai líquido e não há desconto', () => {
		const v = p.valoresDoItem({ QUANTIDADE: 4, FATOR_QTDE: 1, VALOR_UNITARIO: 58.31186, VALOR_DESCONTO: 6.37, TOTAL: 233.25 }, 'I');
		expect(v.desc).toBe(0);
		expect(v.unit).toBeCloseTo(58.31186 - 6.37 / 4, 6);
		expect(v.total).toBeCloseTo(233.25 - 6.37, 2);
	});
	test('unidade com fator: quantidade dividida e valor unitário recalculado pelo total', () => {
		const v = p.valoresDoItem({ QUANTIDADE: 24, FATOR_QTDE: 12, VALOR_UNITARIO: 1, VALOR_DESCONTO: 0, TOTAL: 60 }, 'E');
		expect(v.qtd).toBe(2);
		expect(v.unit).toBe(30);
	});
});

describe('ICMS por CST e CSOSN', () => {
	const ctx = { interestadual: false, ufEmpresa: 'PR' };
	test('Simples sem crédito (0102): csosn 102 e origem', () => {
		expect(p.montarIcms(produto({ CST: '0102' }), ctx)).toEqual({ csosn: '102', orig: '0' });
		expect(p.montarIcms(produto({ CST: '1500' }), ctx)).toEqual({ csosn: '500', orig: '1', vBCSTRet: 0, vICMSSTRet: 0 });
	});
	test('Simples com crédito (101)', () => {
		const r = p.montarIcms(produto({ CST: '0101', T_ALIQ_CREDICMS: 1.25, T_VALOR_CREDICMS: 1.25 }), ctx);
		expect(r).toMatchObject({ csosn: '101', pCredSN: 1.25, vCredICMSSN: 1.25 });
	});
	test('regime normal tributado (000)', () => {
		const r = p.montarIcms(produto({ CST: '000', ALIQ_ICMS: 18, T_BASE_ICMS: 100, T_VALOR_ICMS: 18 }), ctx);
		expect(r).toEqual({ cst: '00', orig: '0', modBC: '3', vBC: 100, pICMS: 18, vICMS: 18 });
	});
	test('redução de base (020): pRedBC = 100 - incidência', () => {
		const r = p.montarIcms(produto({ CST: '020', ALIQ_ICMS: 18, INCI_ICMS: 60, T_BASE_ICMS: 60, T_VALOR_ICMS: 10.8 }), ctx);
		expect(r).toMatchObject({ cst: '20', pRedBC: 40, vBC: 60, vICMS: 10.8 });
	});
	test('isenta/não tributada (040, 041): sem valores', () => {
		expect(p.montarIcms(produto({ CST: '040' }), ctx)).toEqual({ cst: '40', orig: '0' });
		expect(p.montarIcms(produto({ CST: '241' }), ctx)).toEqual({ cst: '41', orig: '2' });
	});
	test('com ST (010): próprio mais ST, MVA e redução', () => {
		const r = p.montarIcms(produto({ CST: '010', ALIQ_ICMS: 12, T_BASE_ICMS: 100, T_VALOR_ICMS: 12, MARG_SUBST: 40, INCID_SUBST: 100, ALIQ_SUBST: 18, T_BASE_SUBST: 140, T_VALOR_SUBST: 13.2, APLIC_MVA: 'B' }), ctx);
		expect(r).toMatchObject({ cst: '10', vBC: 100, vICMS: 12, modBCST: '4', pMVAST: 40, vBCST: 140, pICMSST: 18, vICMSST: 13.2 });
		expect(r.pRedBCST).toBeUndefined();
	});
	test('ST retida (060): base e valor retidos', () => {
		const r = p.montarIcms(produto({ CST: '060', ALIQ_SUBST: 18, T_BASE_SUBST: 100, T_VALOR_SUBST: 18 }), ctx);
		expect(r).toEqual({ cst: '60', orig: '0', vBCSTRet: 100, pST: 18, vICMSSTRet: 18 });
	});
	test('ST bruto desconta o ICMS próprio (VALOR_SUBTR); ST líquido fica como está', () => {
		const base = { CST: '010', ALIQ_SUBST: 18, T_BASE_SUBST: 100, T_VALOR_SUBTR: 5, MARG_SUBST: 0, INCID_SUBST: 100, T_BASE_ICMS: 50, T_VALOR_ICMS: 5, ALIQ_ICMS: 10 };
		expect(p.montarIcms(produto({ ...base, T_VALOR_SUBST: 18 }), ctx).vICMSST).toBe(13);
		expect(p.montarIcms(produto({ ...base, T_VALOR_SUBST: 13 }), ctx).vICMSST).toBe(13);
	});
	test('FCP-ST só entra na operação interestadual e fora das UFs dispensadas', () => {
		const it = produto({ CST: '010', T_BASE_SUBST: 100, T_VALOR_SUBST: 18, ALIQ_SUBST: 18, INCID_SUBST: 100, T_BASE_FCP: 100, T_VALOR_FCP: 2, ALIQ_FCP: 2 });
		expect(p.montarIcms(it, { interestadual: true, ufEmpresa: 'PR' })).toMatchObject({ vBCFCPST: 100, pFCPST: 2, vFCPST: 2 });
		expect(p.montarIcms(it, { interestadual: false, ufEmpresa: 'PR' }).vFCPST).toBeUndefined();
		expect(p.montarIcms(it, { interestadual: true, ufEmpresa: 'SC' }).vFCPST).toBeUndefined();
	});
	test('diferimento (051)', () => {
		const r = p.montarIcms(produto({ CST: '051', ALIQ_ICMS: 18, DIFER: 50, T_BASE_ICMS: 100, T_VALOR_ICMS: 9, T_VALOR_DIFER: 9 }), ctx);
		expect(r).toMatchObject({ cst: '51', vICMS: 9, vICMSOp: 18, pDif: 50, vICMSDif: 9 });
	});
	test('CSOSN 900 com ST e crédito', () => {
		const r = p.montarIcms(produto({ CST: '0900', ALIQ_ICMS: 12, T_BASE_ICMS: 100, T_VALOR_ICMS: 12, T_BASE_SUBST: 140, T_VALOR_SUBST: 13, ALIQ_SUBST: 18, INCID_SUBST: 100, T_ALIQ_CREDICMS: 2, T_VALOR_CREDICMS: 2 }), ctx);
		expect(r).toMatchObject({ csosn: '900', vBC: 100, vICMS: 12, vBCST: 140, vICMSST: 13, pCredSN: 2, vCredICMSSN: 2 });
	});
});

describe('PIS, COFINS e IPI', () => {
	test('alíquota (01) com base e valor', () => {
		expect(p.montarPisCofins(produto({ CST_PIS: '01', ALIQ_PIS: 1.65, T_BASE_PIS: 100, T_VALOR_PIS: 1.65 }), 'PIS')).toEqual({ cst: '01', vBC: 100, pPIS: 1.65, vPIS: 1.65 });
	});
	test('base antiga (BASE_PIS_COFINS) quando BASE_COFINS não existe', () => {
		expect(p.montarPisCofins(produto({ CST_COFINS: '01', ALIQ_COFINS: 7.6, T_BASE_PIS_COFINS: 100, T_VALOR_COFINS: 7.6 }), 'COFINS')).toMatchObject({ vBC: 100, pCOFINS: 7.6, vCOFINS: 7.6 });
	});
	test('por quantidade (03) e não tributado (07)', () => {
		expect(p.montarPisCofins(produto({ CST_PIS: '03', UNIT_PIS: 0.5, T_VALOR_PIS: 1, QUANTIDADE: 2 }), 'PIS')).toEqual({ cst: '03', qBCProd: 2, vAliqProd: 0.5, vPIS: 1 });
		expect(p.montarPisCofins(produto({ CST_PIS: '07' }), 'PIS')).toEqual({ cst: '07' });
	});
	test('outras operações (49/99) levam base, alíquota e valor mesmo zerados', () => {
		expect(p.montarPisCofins(produto({ CST_PIS: '99' }), 'PIS')).toEqual({ cst: '99', vBC: 0, pPIS: 0, vPIS: 0 });
	});
	test('IPI tributado por alíquota, por valor e não tributado; sem CST não tem grupo', () => {
		expect(p.montarIpi(produto({ CST_IPI: '50', ALIQ_VAL_IPI: 5, TIPO_TRIBUT_IPI: 'A', T_BASE_IPI: 100, T_VALOR_IPI: 5, ENQUADRAMENTO_LEGAL_IPI: '999' }))).toEqual({ cst: '50', cEnq: '999', vBC: 100, pIPI: 5, vIPI: 5 });
		expect(p.montarIpi(produto({ CST_IPI: '99', ALIQ_VAL_IPI: 0.5, TIPO_TRIBUT_IPI: 'V', T_VALOR_IPI: 1, QUANTIDADE: 2 }))).toMatchObject({ qUnid: 2, vUnid: 0.5, vIPI: 1 });
		expect(p.montarIpi(produto({ CST_IPI: '53' }))).toEqual({ cst: '53', cEnq: '999' });
		expect(p.montarIpi(produto({ CST_IPI: '' }))).toBeNull();
	});
});

describe('NFC-e', () => {
	test('corpo mínimo: emitente, item do Simples e pagamento em dinheiro', () => {
		const { corpo, totais } = p.montarCorpo(dados());
		expect(corpo).toMatchObject({
			uf: 'PR', numero: '1034', serie: '1', crt: '1', empresa_cnpj: CNPJ, empresa_ie: '9078165836', empresa_nome: 'EMPRESA TESTE LTDA', empresa_fantasia: 'Teste',
			endereco_municipio: 'Londrina', endereco_municipio_codigo: '4113700', endereco_uf: 'PR', endereco_cep: '86010000', indFinal: '1', indPres: '1', tpEmis: '1',
			pagamentos: [{ tipo: '01', valor: 10 }],
		});
		expect(corpo.destinatario).toBeUndefined();
		expect(corpo.itens).toHaveLength(1);
		expect(corpo.itens[0]).toMatchObject({ codigo: '55', ean: '7891000100103', descricao: 'REFRIGERANTE COLA', ncm: '22021000', cfop: '5102', unidade: 'UN', quantidade: 2, valor_unitario: 5, valor_total: 10 });
		expect(corpo.itens[0].tributos.icms).toEqual({ csosn: '102', orig: '0' });
		expect(corpo.itens[0].tributos.ipi).toBeUndefined();
		expect(totais).toEqual({ produtos: 10, desconto: 0, total: 10, ibsCbs: 0, totalNota: 10 });
		expect(corpo.modelo).toBeUndefined();
		expect(corpo.natureza_operacao).toBeUndefined();
	});
	test('GTIN: inválido ou produto sem GTIN vai como SEM GTIN', () => {
		expect(p.montarCorpo(dados({ itens: [produto({ NUM_FABRICANTE: '12345' })] })).corpo.itens[0].ean).toBe('SEM GTIN');
		expect(p.montarCorpo(dados({ itens: [produto({ PRODUTO_SEM_GTIN: 'S' })] })).corpo.itens[0].ean).toBe('SEM GTIN');
	});
	test('consumidor identificado entra só com CPF e nome', () => {
		const d = dados({ destinatario: { documento: '529.982.247-25', nome: 'João da Silva', endereco: 'Rua B', uf: 'PR' } });
		expect(p.montarCorpo(d).corpo.destinatario).toEqual({ cpf: CPF, nome: 'Joao da Silva' });
	});
	test('pagamentos em cartão levam tipo_integracao 2; vários títulos viram vários pagamentos', () => {
		const d = dados({ itens: [produto({ TOTAL: 150, QUANTIDADE: 3, VALOR_UNITARIO: 50 })], pagamentos: [{ TIPO_RECEBIMENTO: '04', VALOR: 100 }, { TIPO_RECEBIMENTO: '<', VALOR: 50 }] });
		expect(p.montarCorpo(d).corpo.pagamentos).toEqual([{ tipo: '04', valor: 100, tipo_integracao: '2' }, { tipo: '01', valor: 50 }]);
	});
	test('sem título, a NFC-e é paga em dinheiro pelo total', () => {
		expect(p.montarCorpo(dados({ pagamentos: [] })).corpo.pagamentos).toEqual([{ tipo: '01', valor: 10 }]);
	});
	test('indicador de presença do faturamento (4 = entrega em domicílio) é respeitado', () => {
		const d = dados(); d.nf.INDICADOR_PRESENCA = '4';
		expect(p.montarCorpo(d).corpo.indPres).toBe('4');
	});
	test('conferências: CFOP interestadual, CSOSN em regime normal e item sem NCM', () => {
		const e = p.conferirDados(dados({ crt: '3', itens: [produto({ CFOP: '6102', NCM: '' })] }));
		expect(e.join(' ')).toMatch(/NCM/);
		expect(e.join(' ')).toMatch(/CFOP 6102 não é aceito na NFC-e/);
		expect(e.join(' ')).toMatch(/CSOSN 0102 \(Simples Nacional\) em empresa de Regime Normal/);
	});
	test('dados corretos não geram problema', () => {
		expect(p.conferirDados(dados())).toEqual([]);
	});
	test('CPF inválido do consumidor é recusado antes de enviar', () => {
		expect(p.conferirDados(dados({ destinatario: { documento: '11111111111', nome: 'X' } })).join(' ')).toMatch(/CPF\/CNPJ do consumidor/);
	});
});

describe('CEST', () => {
	const cestDoCorpo = (cest) => {
		const d = dados({ itens: [produto({ CST: '0102', CEST: cest })], crt: '1', empresa: empresa({ REGIME_TRIBUT: 'S' }) });
		return p.montarCorpo(d).corpo.itens[0].tributos.cest;
	};

	test('CEST 0 (produto sem CEST) e vazio não vão no corpo', () => {
		expect(cestDoCorpo('0')).toBeUndefined();
		expect(cestDoCorpo('')).toBeUndefined();
		expect(cestDoCorpo(null)).toBeUndefined();
	});

	test('CEST de 7 dígitos vai, com ou sem pontuação', () => {
		expect(cestDoCorpo('0300100')).toBe('0300100');
		expect(cestDoCorpo('03.001.00')).toBe('0300100');
	});

	test('CEST malformado é recusado na conferência; zerado não', () => {
		const erros = (cest) => p.conferirDados(dados({ itens: [produto({ CST: '0102', CEST: cest })], crt: '1', empresa: empresa({ REGIME_TRIBUT: 'S' }) })).join(' ');
		expect(erros('123')).toMatch(/CEST 123 inválido/);
		expect(erros('0')).not.toMatch(/CEST/);
		expect(erros('0300100')).not.toMatch(/CEST/);
	});
});

describe('NF-e', () => {
	const dest = { documento: '11.222.333/0001-81', nome: 'CLIENTE LTDA', inscricao: '9012345678', contribuinte: 'S', endereco: 'Rua B', numero: '5', bairro: 'Centro', municipio_ibge: 4113700, municipio: 'Londrina', uf: 'PR', cep: '86010-000', pais: 1058, telefone: '(43) 3333-4444', email: 'compras@cliente.com.br; outro@x.com' };
	const normal = (extra = {}) => dados({
		modelo: '55', crt: '3', empresa: empresa({ REGIME_TRIBUT: 'N' }), destinatario: dest,
		itens: [produto({ CST: '000', ALIQ_ICMS: 18, T_BASE_ICMS: 10, T_VALOR_ICMS: 1.8, CST_PIS: '01', ALIQ_PIS: 1.65, T_BASE_PIS: 10, T_VALOR_PIS: 0.17, CST_COFINS: '01', ALIQ_COFINS: 7.6, T_BASE_COFINS: 10, T_VALOR_COFINS: 0.76, CST_IPI: '50', ALIQ_VAL_IPI: 10, TIPO_TRIBUT_IPI: 'A', T_BASE_IPI: 10, T_VALOR_IPI: 1, CEST: '0300100' })],
		pagamentos: [{ TIPO_RECEBIMENTO: '15', VALOR: 11, PARCELA: 1, DOCUMENTO: 'NE-000001034/01-02', VENCIMENTO: '2026-12-30', AGRUP_ORIGEM: 0 }],
		duplicatas: [{ DOCUMENTO: 'NE-000001034/01-02', VENCIMENTO: '2026-12-30', VALOR: 11, PARCELA: 1 }],
		...extra,
	});

	test('duplicatas saem numeradas 001, 002... (a SEFAZ rejeita o número do documento, cStat 852)', () => {
		const d = normal({ duplicatas: [{ DOCUMENTO: 'NE-000001034/01-01', VENCIMENTO: '2026-12-30', VALOR: 5, PARCELA: 1 }, { DOCUMENTO: 'NE-000001034/01-02', VENCIMENTO: '2027-01-30', VALOR: 6, PARCELA: 2 }] });
		expect(p.montarCorpo(d).corpo.cobranca.duplicatas.map((x) => x.numero)).toEqual(['001', '002']);
	});

	describe('cobrança só em pagamento a prazo (cStat 853), como o desktop (NFe.pas, VISTA_PRAZO e pagamentoAVista)', () => {
		const nf = (extra) => ({ ...normal().nf, GERA_FINANCEIRO_TRANSACAO: 'S', ...extra });
		test('prazo médio da nota 0 (à vista) não leva duplicatas, mesmo com título em boleto', () => {
			expect(p.montarCorpo(normal({ nf: nf({ PRAZO_MEDIO: '0.00' }) })).corpo.cobranca).toBeUndefined();
		});
		test('prazo médio maior que 0 leva as duplicatas', () => {
			expect(p.montarCorpo(normal({ nf: nf({ PRAZO_MEDIO: '30.00' }) })).corpo.cobranca.duplicatas).toHaveLength(1);
		});
		test('um único título em dinheiro ou PIX é à vista mesmo com prazo médio maior que 0', () => {
			for (const tipo of ['01', '17', '20', '<']) {
				const d = normal({ nf: nf({ PRAZO_MEDIO: '30.00' }), pagamentos: [{ TIPO_RECEBIMENTO: tipo, VALOR: 11, PARCELA: 1, VENCIMENTO: '2026-12-30', AGRUP_ORIGEM: 0 }] });
				expect(p.montarCorpo(d).corpo.cobranca).toBeUndefined();
			}
		});
		test('dois títulos em PIX ou dinheiro continuam a prazo', () => {
			const t = (n) => ({ TIPO_RECEBIMENTO: '17', VALOR: 5.5, PARCELA: n, VENCIMENTO: '2026-12-30', AGRUP_ORIGEM: 0 });
			const d = normal({ nf: nf({ PRAZO_MEDIO: '30.00' }), pagamentos: [t(1), t(2)], duplicatas: [{ VENCIMENTO: '2026-12-30', VALOR: 5.5 }, { VENCIMENTO: '2027-01-30', VALOR: 5.5 }] });
			expect(p.montarCorpo(d).corpo.cobranca.duplicatas).toHaveLength(2);
		});
		test('transação que não gera financeiro não corta pelo prazo médio', () => {
			expect(p.montarCorpo(normal({ nf: nf({ GERA_FINANCEIRO_TRANSACAO: 'N', PRAZO_MEDIO: '0.00' }) })).corpo.cobranca.duplicatas).toHaveLength(1);
		});
	});

	test('corpo completo: natureza, finalidade, destinatário contribuinte, IPI e cobrança', () => {
		const { corpo, totais } = p.montarCorpo(normal());
		expect(corpo).toMatchObject({ natureza_operacao: 'VENDA DE MERCADORIA', finalidade: 1, tipo_operacao: 1, indFinal: 1, indPres: 1, empresa_cnpj: CNPJ, crt: '3' });
		expect(corpo.destinatario).toMatchObject({ cnpj: '11222333000181', nome: 'CLIENTE LTDA', ind_ie_dest: '1', ie: '9012345678', email: 'compras@cliente.com.br', telefone: '4333334444' });
		expect(corpo.destinatario.endereco).toEqual({ logradouro: 'Rua B', numero: '5', bairro: 'Centro', municipio_ibge: '4113700', municipio: 'Londrina', uf: 'PR', cep: '86010000' });
		expect(corpo.itens[0].tributos).toMatchObject({ icms: { cst: '00', vICMS: 1.8 }, pis: { cst: '01', vPIS: 0.17 }, cofins: { cst: '01', vCOFINS: 0.76 }, ipi: { cst: '50', vIPI: 1 }, cest: '0300100' });
		expect(corpo.itens[0].tributos.total_tributos).toBe(3.73);
		expect(totais.total).toBe(11); // 10 de produtos + 1 de IPI
		expect(corpo.pagamentos).toEqual([{ tipo: '15', valor: 11 }]);
		expect(corpo.cobranca).toEqual({ fatura: { numero: 'NE-000001034', valor_original: 11, valor_liquido: 11 }, duplicatas: [{ numero: '001', vencimento: '2026-12-30', valor: 11 }] });
		expect(p.conferirDados(normal())).toEqual([]);
		expect(p.conferirPagamentos(corpo, '55')).toEqual([]);
	});
	test('indicador da IE como no desktop: não contribuinte = 9 (também com CNPJ); contribuinte isento = 2; com IE = 1', () => {
		const dst = (extra) => p.montarCorpo(normal({ destinatario: { ...dest, ...extra } })).corpo.destinatario;
		expect(dst({ inscricao: 'ISENTO', contribuinte: 'N' })).toMatchObject({ ind_ie_dest: '9' });
		expect(dst({ inscricao: 'ISENTO', contribuinte: 'N' }).ie).toBeUndefined();
		expect(dst({ inscricao: 'ISENTO', contribuinte: 'S' })).toMatchObject({ ind_ie_dest: '2' });
		expect(dst({ inscricao: '', contribuinte: 'S' }).ie).toBeUndefined();
		expect(dst({ inscricao: '9012345678', contribuinte: 'S' })).toMatchObject({ ind_ie_dest: '1', ie: '9012345678' });
		expect(dst({ inscricao: '9012345678', contribuinte: 'N' })).toMatchObject({ ind_ie_dest: '9', ie: '9012345678' });
		const pf = p.montarCorpo(normal({ destinatario: { ...dest, documento: CPF, contribuinte: 'N' } })).corpo;
		expect(pf.destinatario).toMatchObject({ cpf: CPF, ind_ie_dest: '9' });
		expect(pf.indFinal).toBe(1);
	});
	test('IE "ISENTO" não vai como contribuinte', () => {
		expect(p.montarCorpo(normal({ destinatario: { ...dest, inscricao: 'ISENTO' } })).corpo.destinatario.ind_ie_dest).toBe('2');
	});
	test('transporte: modalidade do frete, transportadora, veículo e volumes', () => {
		const d = normal({ transportadora: { CNPJ: '11.222.333/0001-81', RAZAO_SOCIAL: 'TRANSP RAPIDA', CONTRIB: 'S', INSCRICAO: '123.456', ENDERECO_COMPLETO: 'Av X, 1, Centro', MUNICIPIO: 'Maringa', ESTADO: 'pr' } });
		d.nf = { ...d.nf, FRETE: 'T', PLACA_VEICULO: 'abc-1234', ESTADO_VEICULO: 'PR', RNTC_VEICULO: '99', QUANTIDADE: 3, ESPECIE: 'CAIXA', MARCA: 'ACME', NUMERO: '1-3', PESO_LIQUIDO: 4.5, PESO_BRUTO: 5 };
		expect(p.montarCorpo(d).corpo.transporte).toEqual({
			modalidade: '2',
			transportadora: { cnpj: '11222333000181', nome: 'TRANSP RAPIDA', ie: '123456', endereco: 'Av X, 1, Centro', municipio: 'Maringa', uf: 'PR' },
			veiculo: { placa: 'ABC1234', uf: 'PR', rntc: '99' },
			volumes: [{ quantidade: 3, especie: 'CAIXA', marca: 'ACME', numeracao: '1-3', peso_liquido: 4.5, peso_bruto: 5 }],
		});
		const cif = normal(); cif.nf.FRETE = 'C';
		expect(p.montarCorpo(cif).corpo.transporte.modalidade).toBe('0');
		const sem = normal(); sem.nf.FRETE = 'S';
		expect(p.montarCorpo(sem).corpo.transporte).toEqual({ modalidade: '9' });
	});
	test('devolução: finalidade 4, chave referenciada e pagamento 90 sem valor', () => {
		const chave = '4'.repeat(44);
		const d = normal({ referencias: [chave] }); d.nf.TIPO_TRANSACAO = 'D';
		const { corpo } = p.montarCorpo(d);
		expect(corpo).toMatchObject({ finalidade: 4, indPres: 1, referencias: [{ chave }], pagamentos: [{ tipo: '90', valor: 0 }] });
		expect(corpo.cobranca).toBeUndefined();
		expect(p.conferirPagamentos(corpo, '55')).toEqual([]);
	});
	test('devolução e complementar sem nota referenciada são recusadas', () => {
		const d = normal(); d.nf.TIPO_TRANSACAO = 'D';
		expect(p.conferirDados(d).join(' ')).toMatch(/Devolução exige a nota referenciada/);
		d.nf.TIPO_TRANSACAO = 'L';
		expect(p.conferirDados(d).join(' ')).toMatch(/complementar exige a nota referenciada/);
		expect(p.montarCorpo({ ...d, referencias: ['5'.repeat(44)] }).corpo).toMatchObject({ finalidade: 2, indPres: 0 });
	});
	test('conferências do destinatário: sem documento válido, sem endereço, exterior', () => {
		expect(p.conferirDados(normal({ destinatario: null })).join(' ')).toMatch(/CPF ou CNPJ válido/);
		expect(p.conferirDados(normal({ destinatario: { ...dest, documento: '' } })).join(' ')).toMatch(/CPF ou CNPJ válido/);
		expect(p.conferirDados(normal({ destinatario: { ...dest, endereco: '', cep: '' } })).join(' ')).toMatch(/não tem endereço[\s\S]*não tem CEP/);
		expect(p.conferirDados(normal({ destinatario: { ...dest, pais: 249 } })).join(' ')).toMatch(/exterior/);
	});
	test('natureza da operação é obrigatória e a NF-e aceita CFOP interestadual', () => {
		const d = normal({ itens: [produto({ CST: '000', CFOP: '6102', ALIQ_ICMS: 12, T_BASE_ICMS: 10, T_VALOR_ICMS: 1.2 })] }); d.nf.NATUREZA = '';
		const e = p.conferirDados(d).join(' ');
		expect(e).toMatch(/natureza da operação/);
		expect(e).not.toMatch(/não é aceito na NFC-e/);
	});
	test('pagamentos diferentes do total dos itens são apontados com os dois valores', () => {
		const { corpo } = p.montarCorpo(normal({ pagamentos: [{ TIPO_RECEBIMENTO: '15', VALOR: 12 }] }));
		expect(p.conferirPagamentos(corpo, '55')[0]).toMatch(/pagamentos \(R\$ 12\.00\) diferem do total da nota calculado pelos itens \(R\$ 11\.00\)/);
	});
	test('NF-e sem título é "sem pagamento" (90)', () => {
		expect(p.montarCorpo(normal({ pagamentos: [], duplicatas: [] })).corpo.pagamentos).toEqual([{ tipo: '90', valor: 0 }]);
	});
	test('informações complementares: observações e dados adicionais, sem repetição nem acento', () => {
		const d = normal(); d.nf = { ...d.nf, OBSERVACOES: 'Pedido 123\nentrega às 10h', DADOS1: 'Pedido 123\nentrega às 10h', DADOS2: 'Garantia 90 dias' };
		expect(p.montarCorpo(d).corpo.informacoes_complementares).toBe('Pedido 123 entrega as 10h | Garantia 90 dias | Valor aproximado total dos tributos R$3,73 (33,91%) Total PIS R$0,17 Total COFINS R$0,76');
	});
	test('desconto embutido: os itens vão líquidos e sem campo de desconto', () => {
		const d = normal({ empresa: empresa({ REGIME_TRIBUT: 'N', TIPO_DESC_TRIBUT: 'I' }), itens: [produto({ CST: '040', QUANTIDADE: 2, VALOR_UNITARIO: 5, VALOR_DESCONTO: 1, TOTAL: 10, CST_PIS: '07', CST_COFINS: '07' })], pagamentos: [{ TIPO_RECEBIMENTO: '01', VALOR: 9 }], duplicatas: [] });
		const { corpo, totais } = p.montarCorpo(d);
		expect(corpo.itens[0]).toMatchObject({ valor_unitario: 4.5, valor_total: 9 });
		expect(corpo.itens[0].desconto).toBeUndefined();
		expect(totais.total).toBe(9);
	});
	test('desconto explícito: o item leva o desconto e o total desconta', () => {
		const d = normal({ itens: [produto({ CST: '040', QUANTIDADE: 2, VALOR_UNITARIO: 5, VALOR_DESCONTO: 1, TOTAL: 10, CST_PIS: '07', CST_COFINS: '07' })], pagamentos: [{ TIPO_RECEBIMENTO: '01', VALOR: 9 }], duplicatas: [] });
		const { corpo, totais } = p.montarCorpo(d);
		expect(corpo.itens[0]).toMatchObject({ valor_total: 10, desconto: 1 });
		expect(totais).toEqual({ produtos: 10, desconto: 1, total: 9, ibsCbs: 0, totalNota: 9 });
	});
});

describe('reforma tributária: IBS/CBS, nota de débito e pagamentos antecipados (chamado 52508)', () => {
	const dest = { documento: '11.222.333/0001-81', nome: 'CLIENTE LTDA', inscricao: '9012345678', contribuinte: 'S', endereco: 'Rua B', numero: '5', bairro: 'Centro', municipio_ibge: 4113700, municipio: 'Londrina', uf: 'PR', cep: '86010-000', pais: 1058 };
	const ib = (extra = {}) => ({
		IB_CST: '000', IB_CLASSIFICACAO: '000001', IB_BASE: 10, IB_ALIQ_UF: 0.1, IB_VALOR_UF: 0.01, IB_ALIQ_MUN: 0, IB_VALOR_MUN: 0, IB_ALIQ_CBS: 0.9, IB_VALOR_CBS: 0.09,
		IB_RED_UF: 0, IB_RED_MUN: 0, IB_RED_CBS: 0, IB_DIF_UF: 0, IB_DIF_MUN: 0, IB_DIF_CBS: 0, IB_DEV_UF: 'N', IB_DEV_MUN: 'N', IB_DEV_CBS: 'N', IB_EXIGE_REGULAR: 0, ...extra,
	});
	const item = (extra = {}) => produto({ CST: '000', ALIQ_ICMS: 18, T_BASE_ICMS: 10, T_VALOR_ICMS: 1.8, CST_PIS: '01', ALIQ_PIS: 1.65, T_BASE_PIS: 10, T_VALOR_PIS: 0.17, CST_COFINS: '01', ALIQ_COFINS: 7.6, T_BASE_COFINS: 10, T_VALOR_COFINS: 0.76, ...ib(), ...extra });
	const venda = (extra = {}) => dados({
		modelo: '55', crt: '3', empresa: empresa({ REGIME_TRIBUT: 'N' }), destinatario: dest, itens: [item()],
		pagamentos: [{ TIPO_RECEBIMENTO: '01', VALOR: 10, PARCELA: 1, AGRUP_ORIGEM: 0 }], duplicatas: [], ...extra,
	});
	const CHAVE = '41261211222333000181550010000000131234567890';

	test('IBS/CBS do item vai como o desktop grava (UF, município e CBS)', () => {
		expect(p.montarCorpo(venda()).corpo.itens[0].tributos.ibs_cbs).toEqual({
			cst: '000', classificacao_tributaria: '000001', base: 10,
			ibs_uf: { aliquota: 0.1, valor: 0.01 }, ibs_municipio: { aliquota: 0, valor: 0 }, cbs: { aliquota: 0.9, valor: 0.09 },
		});
	});
	test('sem CST ou classificação não vai (desktop); CST 410 vai só com CST e classificação; NFC-e não leva', () => {
		expect(p.montarIbsCbs(ib({ IB_CLASSIFICACAO: '' }))).toBeNull();
		expect(p.montarIbsCbs({})).toBeNull();
		expect(p.montarIbsCbs(ib({ IB_CST: '410', IB_CLASSIFICACAO: '410999' }))).toEqual({ cst: '410', classificacao_tributaria: '410999' });
		expect(p.montarCorpo(dados({ itens: [produto(ib())] })).corpo.itens[0].tributos.ibs_cbs).toBeUndefined();
	});
	test('redução, diferimento, devolução e tributação regular exigida pela classificação', () => {
		const r = p.montarIbsCbs(ib({
			IB_CST: '550', IB_RED_CBS: 60, IB_EFET_CBS: 0.36, IB_DIF_UF: 100, IB_VDIF_UF: 0.01, IB_DEV_MUN: 'S', IB_VDEV_MUN: 0.02,
			IB_EXIGE_REGULAR: 1, IB_REG_CST: '000', IB_REG_CLASSIFICACAO: '000001', IB_REG_ALIQ_UF: 0.1, IB_REG_VALOR_UF: 0.01, IB_REG_ALIQ_CBS: 0.9, IB_REG_VALOR_CBS: 0.09,
		}));
		expect(r.cbs).toEqual({ aliquota: 0.9, valor: 0.09, reducao: 60, aliquota_efetiva: 0.36 });
		expect(r.ibs_uf).toEqual({ aliquota: 0.1, valor: 0.01, diferimento: 100, valor_diferido: 0.01 });
		expect(r.ibs_municipio).toEqual({ aliquota: 0, valor: 0, valor_devolvido: 0.02 });
		expect(r.regular).toEqual({ cst: '000', classificacao_tributaria: '000001', ibs_uf: { aliquota: 0.1, valor: 0.01 }, ibs_municipio: { aliquota: 0, valor: 0 }, cbs: { aliquota: 0.9, valor: 0.09 } });
	});
	test('nota de débito de pagamento antecipado: finalidade 6, tipo 06, sem pagamento e sem cobrança', () => {
		const d = venda({ nf: { ...venda().nf, TIPO_NOTA_DEBITO: 'PAGAMENTO_ANTECIPADO', NATUREZA: 'Pagamento antecipado' } });
		const { corpo } = p.montarCorpo(d);
		expect(corpo.finalidade).toBe(6);
		expect(corpo.tipo_nota_debito).toBe('06');
		expect(corpo.pagamentos).toEqual([{ tipo: '90', valor: 0 }]);
		expect(corpo.cobranca).toBeUndefined();
		expect(p.conferirDados(d)).toEqual([]);
		const semIbs = { ...d, itens: [item(), item({ IB_CST: '' })] };
		expect(p.conferirDados(semIbs).join(' ')).toMatch(/exige o IBS\/CBS calculado em todos os itens \(falta no item 2\)/);
	});
	test('todos os tipos de débito e de crédito: finalidade, código e pagamento (só o débito de multa e juros cobra)', () => {
		const titulo = { TIPO_RECEBIMENTO: '15', VALOR: 10, PARCELA: 1, AGRUP_ORIGEM: 0, DOCUMENTO: '10/1', VENCIMENTO: '2027-02-10' };
		const conferir = (coluna, tipos, finalidade, campo, outro) => Object.keys(tipos).forEach((tipo, i) => {
			const d = venda({ nf: { ...venda().nf, [coluna]: tipo }, pagamentos: [titulo], duplicatas: [titulo] });
			const { corpo } = p.montarCorpo(d);
			expect(corpo.finalidade).toBe(finalidade);
			expect(corpo[campo]).toBe(String(i + 1).padStart(2, '0'));
			expect(corpo[outro]).toBeUndefined();
			const cobra = coluna === 'TIPO_NOTA_DEBITO' && tipo === 'MULTA_JUROS';
			expect(corpo.pagamentos).toEqual([cobra ? { tipo: '15', valor: 10 } : { tipo: '90', valor: 0 }]);
			expect(!!corpo.cobranca).toBe(cobra);
			expect(p.conferirDados(d)).toEqual([]);
		});
		expect(Object.keys(notas.TIPOS_NOTA_DEBITO)).toHaveLength(9);
		expect(Object.keys(notas.TIPOS_NOTA_CREDITO)).toHaveLength(6);
		conferir('TIPO_NOTA_DEBITO', notas.TIPOS_NOTA_DEBITO, 6, 'tipo_nota_debito', 'tipo_nota_credito');
		conferir('TIPO_NOTA_CREDITO', notas.TIPOS_NOTA_CREDITO, 5, 'tipo_nota_credito', 'tipo_nota_debito');
	});
	test('nota de crédito sem IBS/CBS, tipo desconhecido e NFC-e são recusados (nunca saem como nota comum)', () => {
		const com = (nf, extra = {}) => venda({ nf: { ...venda().nf, ...nf }, ...extra });
		expect(p.conferirDados(com({ TIPO_NOTA_CREDITO: 'RETORNO' }, { itens: [item({ IB_CST: '' })] })).join(' ')).toMatch(/nota de crédito exige o IBS\/CBS/);
		expect(p.conferirDados(com({ TIPO_NOTA_DEBITO: 'TIPO_NOVO' })).join(' ')).toMatch(/não conhece \(TIPO_NOVO\)/);
		expect(p.conferirDados(com({ TIPO_NOTA_DEBITO: 'PERDA_ESTOQUE' }, { modelo: '65' })).join(' ')).toMatch(/só existe na NF-e/);
	});
	test('venda que abate notas de débito leva as chaves em pagamentos_antecipados; débito sem chave bloqueia', () => {
		const d = venda({ pagamentosAntecipados: [{ nota: 13, chave: CHAVE, pedido: 166, valor: 120 }] });
		expect(p.montarCorpo(d).corpo.pagamentos_antecipados).toEqual([CHAVE]);
		expect(p.conferirDados(d)).toEqual([]);
		const pendente = venda({ pagamentosAntecipados: [{ nota: 14, chave: '', pedido: 166, valor: 120 }] });
		expect(p.conferirDados(pendente).join(' ')).toMatch(/nota de débito de pagamento antecipado 14 .* ainda não foi autorizada/);
		expect(p.montarCorpo(pendente).corpo.pagamentos_antecipados).toBeUndefined();
	});
	test('total da nota (vNFTot): IBS e CBS entram nos pagamentos só a partir da cobrança (01/03/2027)', () => {
		const itens = p.montarCorpo(venda()).corpo.itens;
		['2026-12-31', '2027-01-01', '2027-02-28'].forEach((d) => expect(p.totais(itens, '55', d)).toMatchObject({ total: 10, ibsCbs: 0.1, totalNota: 10 }));
		expect(p.totais(itens, '55', '2027-03-01')).toMatchObject({ total: 10, ibsCbs: 0.1, totalNota: 10.1 });
		expect(p.ibsCbsNoTotal(new Date(2027, 1, 28, 23, 59))).toBe(false);
		expect(p.ibsCbsNoTotal(new Date(2027, 2, 1))).toBe(true);
	});
});

describe('rastreabilidade do item (grupo rastro)', () => {
	const lotes = [{ lote: 'SL-2612', quantidade: 2, fabricacao: '2026-05-03', validade: '2028-05-03' }];
	test('vai no item da NFC-e e da NF-e; sem lotes o campo não aparece', () => {
		for (const modelo of ['65', '55']) {
			const ctx = { modelo, ufEmpresa: 'PR', descontoExplicito: true, modeloDescricao: '' };
			expect(p.montarItem(produto({ RASTREABILIDADE: lotes }), ctx).rastreabilidade).toEqual(lotes);
			expect(p.montarItem(produto({ RASTREABILIDADE: [] }), ctx)).not.toHaveProperty('rastreabilidade');
			expect(p.montarItem(produto(), ctx)).not.toHaveProperty('rastreabilidade');
		}
	});
	test('datas que a SEFAZ recusa barram antes de transmitir', () => {
		const com = (x) => p.conferirDados(dados({ hoje: '2026-12-25', itens: [produto({ RASTREABILIDADE: [{ ...lotes[0], ...x }] })] }));
		expect(com({})).toEqual([]);
		expect(com({ validade: '2026-05-02' })).toEqual([expect.stringMatching(/Item 1 \(produto 55\): a validade do lote SL-2612/)]);
		expect(com({ fabricacao: '2026-12-26' })).toEqual([expect.stringMatching(/futura/)]);
	});
});
