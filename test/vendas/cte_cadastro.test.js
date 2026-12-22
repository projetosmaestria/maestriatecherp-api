const r = require('../../services/vendas/cte_cadastro/regras');
const imp = require('../../services/vendas/cte_cadastro/impostos');
const { lerNfe } = require('../../services/vendas/cte_cadastro/origem');
const { valores } = require('../../services/vendas/cte_cadastro/gravacao');
const payload = require('../../services/fiscal/sysnf/cte_payload');

/** Chave de NF-e/CT-e fictícia com dígito verificador. */
function chave(modelo = '55', numero = 1) {
	const base = `41261211222333000181${modelo}001${String(numero).padStart(9, '0')}112345678`;
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const resto = soma % 11;
	return base + (resto < 2 ? 0 : 11 - resto);
}

const corpo = (extra = {}) => ({
	filial: 1, transacao: 57, serie: 36, data_emissao: '2026-12-22', data_saida: '2026-12-22', vendedor: 1, cfop: '5.353',
	envio: { uf: 'PR', municipio: 4115200 }, inicio: { uf: 'PR', municipio: 4115200 }, fim: { uf: 'PR', municipio: 4113700 },
	remetente: 7, destinatario: 9, tomador: { papel: '0', contribuinte: '1' }, modalidade_frete: 'C', servicos: [{ descricao: 'Frete peso', valor: '1.000,50' }],
	documentos: [{ tipo: 'NFE', chave: chave(), numero: '1', total: 500 }], carga: { valor: 500, produto: 'Tubos', itens: [{ quantidade: 10, unidade: 'kg', tipo_medida: 'PESO BRUTO' }] },
	rntrc: '40215873', impostos: { calcular: true }, ...extra,
});

describe('normalizar', () => {
	test('corpo completo não tem problemas e converte valores e unidade', () => {
		const { dados, problemas } = r.normalizar(corpo());
		expect(problemas).toEqual([]);
		expect(dados.total).toBe(1000.5);
		expect(dados.carga.itens[0].unidade).toBe('KG');
		expect(dados.retira).toBe(true);
	});
	test('CFOP tem de combinar com as UFs', () => {
		const { problemas } = r.normalizar(corpo({ fim: { uf: 'SP', municipio: 3550308 } }));
		expect(problemas.join()).toMatch(/use um CFOP iniciado por 6/);
	});
	test('tomador "outros" exige o cliente; o código só vale nele', () => {
		expect(r.normalizar(corpo({ tomador: { papel: '4', contribuinte: '1' } })).problemas.join()).toMatch(/escolha o cliente que paga/);
		expect(r.normalizar(corpo({ tomador: { papel: '0', cliente: 33, contribuinte: '1' } })).dados.tomador.cliente).toBe(0);
		expect(r.normalizar(corpo({ tomador: { papel: '1', contribuinte: '1' } })).problemas.join()).toMatch(/escolha o expedidor/);
	});
	test('chave inválida, de outro modelo e repetida são recusadas', () => {
		const doc = (c) => ({ tipo: 'NFE', chave: c, numero: '1', total: 1 });
		expect(r.normalizar(corpo({ documentos: [doc('123')] })).problemas.join()).toMatch(/chave de acesso.*inválida/);
		expect(r.normalizar(corpo({ documentos: [doc(chave('57'))] })).problemas.join()).toMatch(/não é de NF-e/);
		expect(r.normalizar(corpo({ documentos: [doc(chave()), doc(chave())] })).problemas.join()).toMatch(/repetido/);
	});
	test('unidade sem equivalência pede a escolha do usuário', () => {
		const { problemas } = r.normalizar(corpo({ carga: { valor: 1, produto: 'x', itens: [{ quantidade: 1, unidade: 'CX' }] } }));
		expect(problemas.join()).toMatch(/"CX" não é aceita/);
	});
	test('data que não existe e corpo vazio', () => {
		expect(r.dataIso('2026-02-31')).toBe('');
		expect(r.normalizar({}).problemas.length).toBeGreaterThan(15);
		expect(r.normalizar({ servicos: 'x', documentos: [null], carga: null, tomador: null }).problemas.length).toBeGreaterThan(10);
	});
});

describe('parcelas e bloqueio', () => {
	const d = { data_emissao: '2026-12-22', total: 100 };
	test('soma e vencimentos', () => {
		expect(r.conferirParcelas({ ...d, parcelas: [{ parcela: 1, valor: 100, vencimento: '2027-01-21', tipo: 1 }] })).toEqual([]);
		expect(r.conferirParcelas({ ...d, parcelas: [{ parcela: 1, valor: 90, vencimento: '2026-12-01', tipo: 0 }] })).toHaveLength(3);
		expect(r.conferirParcelas({ ...d, parcelas: [] })).toHaveLength(1);
		expect(r.prazoMedio('2026-12-22', [{ vencimento: '2027-01-21' }, { vencimento: '2027-02-20' }])).toBe(45);
	});
	const cte = { SITUACAO_CTE: 'N', CANCELADA: 'N', TIPO_CTE: '0', TIPO_SERV: '0', TIPO_MODAL: '1' };
	test('qualquer parcela recebida ou com boleto bloqueia, não só a primeira', () => {
		expect(r.motivoBloqueio(cte, [{ impede: '' }])).toBe('');
		expect(r.motivoBloqueio(cte, [{ impede: '', parcela: 1 }, { impede: 'tem boleto registrado no banco', parcela: 2, codigo: 9 }])).toMatch(/título 9 \(parcela 2\) tem boleto/);
	});
	test('situação e tipo', () => {
		expect(r.motivoBloqueio({ ...cte, SITUACAO_CTE: 'R' })).toBe('');
		for (const s of ['A', 'P', 'T', 'D', 'C']) expect(r.motivoBloqueio({ ...cte, SITUACAO_CTE: s })).not.toBe('');
		expect(r.motivoBloqueio({ ...cte, TIPO_CTE: '1' })).toMatch(/MaestriaTech desktop/);
	});
});

describe('frete, contribuinte e carga', () => {
	test('tomador pelo frete da nota e do XML', () => {
		expect(['C', 'R', 'D', 'F', 'S', 'T'].map(r.tomadorDoFrete)).toEqual(['0', '0', '3', '3', '3', '4']);
		expect(r.freteDoXml('1')).toEqual({ tomador: '3', frete: 'F' });
	});
	test('contribuinte sugerido', () => {
		expect(r.contribuinteSugerido({ contrib: 'S', ie: 'ISENTO' })).toBe('1');
		expect(r.contribuinteSugerido({ contrib: 'N', ie: 'Isento' })).toBe('2');
		expect(r.contribuinteSugerido({ contrib: 'N', ie: '' })).toBe('9');
	});
	test('soma as siglas equivalentes e deixa a desconhecida para o usuário', () => {
		expect(r.agruparCarga([{ quantidade: 2, unidade: 'PC' }, { quantidade: 3, unidade: 'UN' }, { quantidade: 1, unidade: 'CX' }])).toEqual([
			{ quantidade: 5, unidade: 'UNIDADE', unidade_original: 'PC', tipo_medida: 'QUANTIDADE' }, { quantidade: 1, unidade: '', unidade_original: 'CX', tipo_medida: 'QUANTIDADE' }]);
	});
});

describe('impostos', () => {
	const ctx = { filial: 1, ufInicio: 'PR', ufFim: 'SP', contribuinte: 'S', regimeEmitente: 'N', atividadeEmitente: 'I' };
	const icms = (x) => ({ EMPRESA_ID: 0, DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE', origem: ['PR'], destino: ['SP'], CST: '00', ALIQUOTA_ICMS: '12.00', INCIDENCIA_ICMS: '100', REDUCAO_BASE_ICMS: '0', ...x });
	const digitados = (x = {}) => ({ calcular: true, icms: { cst: 90, base: 10, aliquota: 5, reducao: 0, beneficio: '' }, pis_cofins: { base: 0, aliq_pis: 0, aliq_cofins: 0 }, ...x });

	test('regra da empresa vem antes da geral, e a específica antes da indiferente', () => {
		expect(imp.escolherIcms([icms({ ID: 1 }), icms({ ID: 2, EMPRESA_ID: 1 })], ctx).ID).toBe(2);
		expect(imp.escolherIcms([icms({ ID: 1 }), icms({ ID: 3, DESTINATARIO_CONTRIBUINTE: 'S' })], ctx).ID).toBe(3);
		expect(imp.escolherIcms([icms({ ID: 1, destino: ['PR'] }), icms({ ID: 2, EMPRESA_ID: 5 })], ctx)).toBeNull();
	});
	test('PIS/COFINS pelo regime e IBS/CBS pelas UFs', () => {
		const pc = (x) => ({ EMPRESA_EMITENTE_ID: 0, destino: ['SP'], ...x });
		expect(imp.escolherPisCofins([pc({ ID: 1 }), pc({ ID: 2, REGIME_TRIBUTARIO_EMITENTE: 'NORMAL' }), pc({ ID: 3, REGIME_TRIBUTARIO_EMITENTE: 'SIMPLES_NACIONAL' })], ctx).ID).toBe(2);
		expect(imp.escolherIbsCbs([{ ID: 1, EMPRESA_ID: 0, CONTRIBUINTE: '*', origem: ['PR'], destino: ['SP'] }, { ID: 2, EMPRESA_ID: 0, CONTRIBUINTE: 'N', origem: ['PR'], destino: ['SP'] }], ctx).ID).toBe(1);
	});
	test('CST 20 grava a redução; a regra antiga trazia a redução na incidência', () => {
		expect(imp.calcular({ total: 1000, digitados: digitados(), regras: { icms: icms({ ID: 1, CST: '20', REDUCAO_BASE_ICMS: '20' }) } }).icms).toMatchObject({ base: 800, reducao: 20, valor: 96 });
		expect(imp.calcular({ total: 1000, digitados: digitados(), regras: { icms: icms({ ID: 1, CST: '20', INCIDENCIA_ICMS: '80' }) } }).icms).toMatchObject({ base: 800, reducao: 20, incidencia: 100, valor: 96 });
	});
	test('isento e Simples ficam zerados; CST fora do CT-e é erro', () => {
		expect(imp.calcular({ total: 1000, digitados: digitados(), regras: { icms: icms({ ID: 1, CST: 'SIMPLES NACIONAL' }) } }).icms).toMatchObject({ cst: 99, base: 0, valor: 0 });
		expect(imp.calcular({ total: 1000, digitados: digitados(), regras: { icms: icms({ ID: 1, CST: '60' }) } }).erros.join()).toMatch(/CST 60/);
	});
	test('soma IBS e CBS na base do ICMS quando a regra manda', () => {
		const ibscbs = { regraId: 1, situacaoTributaria: '000', classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9 };
		const x = imp.calcular({ total: 1000, digitados: digitados(), regras: { icms: icms({ ID: 1, SOMA_IBSCBS_BASE_ICMS: 'S' }), ibscbs } });
		expect(x.icms).toMatchObject({ base: 1010, valor: 121.2 });
		expect(x.ibscbs.cbs.valor).toBe(9);
	});
	test('sem regra ou sem cálculo vale o digitado', () => {
		expect(imp.calcular({ total: 1000, digitados: digitados() }).icms).toMatchObject({ regra: 0, cst: 90, base: 10, valor: 0.5 });
		expect(imp.calcular({ total: 1000, digitados: digitados({ calcular: false }), regras: { icms: icms({ ID: 1 }) } }).icms.regra).toBe(0);
		expect(imp.calcular({ total: 1000, digitados: digitados({ icms: { cst: null, base: 0, aliquota: 0, reducao: 0, beneficio: '' } }) }).erros).toHaveLength(1);
	});
});

test('o XML sai com vBC × pICMS = vICMS quando a regra tem incidência parcial', () => {
	const { ICMS00 } = payload.montarIcms({ COD_CST: 0, VALOR_BC_ICMS: 1000, ALIQ_ICMS: 12, VALOR_ICMS: 96, ALIQUOTA_INCIDENCIA_ICMS: 80 });
	expect(ICMS00).toEqual({ CST: '00', vBC: 800, pICMS: 12, vICMS: 96 });
	expect(payload.montarIcms({ COD_CST: 0, VALOR_BC_ICMS: 1000, ALIQ_ICMS: 12, VALOR_ICMS: 120, ALIQUOTA_INCIDENCIA_ICMS: 0 }).ICMS00.vBC).toBe(1000);
});

test('colunas gravadas: tipo normal explícito, código do tomador e competência da emissão', () => {
	const { dados } = r.normalizar(corpo({ impostos: { calcular: false, icms: { cst: 40 } } }));
	const v = valores({ ...dados, parcelas: [] }, { numero: 10, tomador: 7, emitente: 49, plano: 3, impostos: imp.calcular({ total: 1000.5, digitados: { calcular: false, icms: { cst: 40, base: 9, aliquota: 9, reducao: 0, beneficio: '' }, pis_cofins: { base: 0, aliq_pis: 0, aliq_cofins: 0 } } }) });
	expect(v).toMatchObject({ TIPO_CTE: '0', TIPO_MODAL: '1', CFOP: '5.353', LIG_ID_TOMADOR: 7, COMPETENCIA: '12/2026', COD_CST: 40, VALOR_BC_ICMS: 0, REGRA_ICMS_CTE_ID: null, TRIBUTOS: 'N', QTDE_PARCELAS: 0 });
});

describe('XML da NF-e', () => {
	const xml = (transp = '<modFrete>0</modFrete>') => `<nfeProc><NFe><infNFe Id="NFe${chave()}"><ide><nNF>1</nNF><dhEmi>2026-12-20T10:00:00-03:00</dhEmi></ide>
		<emit><CNPJ>11222333000181</CNPJ><xNome>Comercial &amp; Exemplo</xNome><enderEmit><cMun>4115200</cMun><xMun>Maringa</xMun><UF>PR</UF></enderEmit><IE>123</IE></emit>
		<dest><CPF>29333733434</CPF><xNome>Fulana</xNome><enderDest><cMun>3550308</cMun><xMun>Sao Paulo</xMun><UF>SP</UF></enderDest></dest>
		<det nItem="1"><prod><xProd>Tubo</xProd><uCom>PC</uCom><qCom>5.0000</qCom><vProd>50.00</vProd></prod></det><det nItem="2"><prod><xProd>Caixa</xProd><uCom>UN</uCom><qCom>1</qCom><vProd>90.00</vProd></prod></det>
		<total><ICMSTot><vProd>140.00</vProd><vNF>150.00</vNF></ICMSTot></total><transp>${transp}</transp></infNFe></NFe></nfeProc>`;
	test('lê partes, carga e frete', () => {
		const x = lerNfe(xml());
		expect(x).toMatchObject({ tomador: '0', frete: 'C', carga: { valor: 140, produto: 'Caixa', itens: [{ quantidade: 6, unidade: 'UNIDADE' }] }, destinatario: { documento: '29333733434', municipio: 3550308, uf: 'SP' } });
		expect(x.documento).toMatchObject({ chave: chave(), numero: '1', data_emissao: '2026-12-20', total: 150, emissor: { nome: 'Comercial & Exemplo', uf: 'PR' } });
	});
	test('peso e volumes do transporte vêm antes das unidades de venda', () => {
		expect(lerNfe(xml('<modFrete>1</modFrete><vol><qVol>3</qVol><pesoB>120.5</pesoB></vol>')).carga.itens).toMatchObject([{ quantidade: 120.5, unidade: 'KG', tipo_medida: 'PESO BRUTO' }, { quantidade: 3, tipo_medida: 'VOLUMES' }]);
	});
	test('arquivo que não é NF-e', () => {
		expect(() => lerNfe('<cteProc><CTe/></cteProc>')).toThrow(/não é de uma NF-e/);
		expect(() => lerNfe('texto')).toThrow();
	});
});

describe('tomador expedidor ou recebedor (fornecedor que paga o frete)', () => {
	const b = require('../../services/financeiro/baixa/banco');
	const { resolverTomador } = require('../../services/vendas/cte_cadastro/consulta');
	const comBanco = (cliente) => jest.spyOn(b, 'consultar').mockImplementation(async (sql) => {
		if (/cad_forn/.test(sql)) return [{ codigo: 8, nome: 'Pisoforte', documento: '11.222.333/0001-81', ie: '1', uf: 'PR', municipio: 0 }];
		if (/cad_clie/.test(sql)) return cliente ? [{ codigo: cliente }] : [];
		return [];
	});
	beforeEach(() => { ['PRI', 'PUB', 'FIN'].forEach((f) => jest.spyOn(b, f).mockReturnValue(`dp_${f}`)); });
	afterEach(() => jest.restoreAllMocks());
	const d = { tomador: { papel: '1' }, expedidor: 8 };
	test('usa o cliente com o mesmo CNPJ', async () => {
		comBanco(9021);
		expect(await resolverTomador(d)).toBe(9021);
	});
	test('sem cadastro como cliente é recusado com a orientação', async () => {
		comBanco(0);
		await expect(resolverTomador(d)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não está cadastrado como cliente/) });
	});
});
