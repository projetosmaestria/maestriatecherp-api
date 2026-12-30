/*
 * Corpo de emissão do CT-e para o SysNF (services/fiscal/sysnf/cte_payload.js): funções puras, sem banco.
 * Rodar: npx jest test/fiscal/sysnf_cte_payload.test
 */
const p = require('../../services/fiscal/sysnf/cte_payload');

const CHAVE_NFE = '41261207266363000112550010000000101000000102';
const CHAVE_CTE_ANT = '41261211222333000181570010000000051000000051';
const AGORA = new Date('2026-12-22T13:30:00Z');

function cliente(extra = {}) {
	return {
		documento: '11.222.333/0001-81', inscricao: '9012345678', nome: 'Remetente Ltda', endereco: 'Rua B', numero: '5', complemento: '', bairro: 'Centro',
		municipio_ibge: 4113700, municipio: 'Londrina', uf: 'PR', cep: '86010-000', telefone: '(43) 3333-3333', email: 'fiscal@exemplo.com.br', ...extra,
	};
}

function dados(extra = {}) {
	const cte = {
		ID_CTE: 321, NUMERO_CTE: 15, SERIE_NUM: '1', MODELO_SERIE: '57', ORIGEM_SERIE: 'P', EMISSAO_SERIE: 1, CFOP: '5.353', NATUREZA: 'Prestação de serviço de transporte',
		TIPO_DACTE: 1, TIPO_CTE: '0', TIPO_MODAL: '1', TIPO_SERV: '0', COD_MUN_ENVIO: 4113700, NOME_MUN_ENVIO: 'Londrina', UF_ENVIO: 'PR',
		COD_MUN_INI: 4113700, NOME_MUN_INI: 'Londrina', UF_INI: 'PR', COD_MUN_FIM: 3550308, NOME_MUN_FIM: 'São Paulo', UF_FIM: 'SP',
		RETIRA: 'N', IND_IE_TOMADOR: '1', TOMADOR_RESPONSAVEL: '0', TOTAL_PRESTACAO_SERVICO: 1500, TOTAL_CARGA: 25000, COD_CST: 0,
		VALOR_BC_ICMS: 1500, ALIQ_ICMS: 12, VALOR_ICMS: 180, PERC_REDUCAO_BC: 0, PRODUTO_PREDOMINANTE: 'Peças', OUTRAS_CARAC_CARGA: '', OBSERVACOES: 'Observação do CT-e',
		DATA_PREVISAO_ENTREGA: '2026-12-23', CODIGO_BENEFICIO_FISCAL: '',
		...(extra.cte || {}),
	};
	return {
		cte,
		empresa: { CNPJ: '07.266.363/0001-12', INSCRICAO: '901.234.567-8', RAZAO_SOCIAL: 'Transportadora Exemplo Ltda', NOME_FANTASIA: 'Exemplo', ENDERECO: 'Rua A', NUMERO: '100',
			COMPLEMENTO: '', BAIRRO: 'Centro', COD_CIDADE_IBGE: 4113700, CEP: '86010-000', ESTADO: 'PR', TELEFONE: '(43) 3333-3333', REGIME_TRIBUT: 'N' },
		ambiente: 'homologacao', municipioEmpresa: 'Londrina',
		partes: { rem: cliente(), dest: cliente({ documento: '40.058.301/0001-90', nome: 'Destinatário Ltda', municipio_ibge: 3550308, municipio: 'São Paulo', uf: 'SP' }), exped: null, receb: null, toma: null, ...(extra.partes || {}) },
		composicao: extra.composicao || [{ VALOR: 1500, DESCRICAO: 'Frete peso e valor' }],
		carga: extra.carga || [{ QUANTIDADE: 1200, UNIDADE: 'KG', TIPO_MEDIDA: 'PESO BRUTO' }],
		documentos: extra.documentos || [{ TIPO_DOC: 'NFE', CHAVE: CHAVE_NFE, NUMERO: 10, DATA_EMISSAO: '2026-12-20', TOTAL: 25000 }],
		complementado: extra.complementado || '', ibscbs: extra.ibscbs || null, rntrc: extra.rntrc === undefined ? '12345678' : extra.rntrc, agora: AGORA,
	};
}

describe('montarCorpo', () => {
	test('CT-e normal: tags do XML, números como número, retira e toma3 como o leiaute', () => {
		const d = dados();
		expect(p.conferirDados(d)).toEqual([]);
		const { corpo } = p.montarCorpo(d);
		expect(corpo).toMatchObject({
			empresa_cnpj: '07266363000112', ambiente: 'homologacao', numero: '15', serie: '1', codigo_numerico: '00000321', data_emissao: '2026-12-22T10:30:00-03:00',
			ide: { CFOP: '5353', tpImp: '1', tpCTe: '0', modal: '01', tpServ: '0', retira: '1', indIEToma: '1', toma3: { toma: '0' }, UFFim: 'SP', xMunFim: 'Sao Paulo' },
			compl: { xObs: 'Observacao do CT-e' },
			emit: { IE: '9012345678', CRT: '3', enderEmit: { cMun: '4113700', CEP: '86010000', fone: '4333333333' } },
			rem: { CNPJ: '11222333000181', IE: '9012345678', enderReme: { xMun: 'Londrina', UF: 'PR' }, email: 'fiscal@exemplo.com.br' },
			dest: { CNPJ: '40058301000190', enderDest: { cMun: '3550308' } },
			vPrest: { vTPrest: 1500, vRec: 1500, Comp: [{ xNome: 'Frete peso e va', vComp: 1500 }] },
			imp: { ICMS: { ICMS00: { CST: '00', vBC: 1500, pICMS: 12, vICMS: 180 } } },
			infCTeNorm: {
				infCarga: { vCarga: 25000, proPred: 'Pecas', infQ: [{ cUnid: '01', tpMed: 'PESO BRUTO', qCarga: 1200 }] },
				infDoc: { infNFe: [{ chave: CHAVE_NFE, dPrev: '2026-12-23' }] },
				infModal: { rodo: { RNTRC: '12345678' } },
			},
		});
		// vazios não vão; vTotDFe vai sempre (NT 2026.004); o SysNF preenche cUF, nCT, tpAmb...
		expect(corpo.exped).toBeUndefined();
		expect(corpo.rem.xCpl).toBeUndefined();
		expect(corpo.imp.vTotDFe).toBe(1500);
		expect(corpo.ide.cUF).toBeUndefined();
	});

	test('retira S vira 0; cCT igual ao número é deixado para o SysNF sortear', () => {
		const { corpo } = p.montarCorpo(dados({ cte: { RETIRA: 'S', ID_CTE: 15 } }));
		expect(corpo.ide.retira).toBe('0');
		expect(corpo.codigo_numerico).toBeUndefined();
	});

	test('pessoa física não leva IE; tomador outros vai em toma4 com o endereço em enderToma', () => {
		const toma = cliente({ documento: '529.982.247-25', nome: 'Fulano', inscricao: '12.345.678-9' });
		const { corpo } = p.montarCorpo(dados({ cte: { TOMADOR_RESPONSAVEL: '4', IND_IE_TOMADOR: '9' }, partes: { toma } }));
		expect(corpo.ide.toma3).toBeUndefined();
		expect(corpo.ide.toma4).toMatchObject({ toma: '4', CPF: '52998224725', xNome: 'Fulano', enderToma: { cMun: '4113700' } });
		expect(corpo.ide.toma4.IE).toBeUndefined();
	});

	test('ICMS: 20 com pRedBC, 40/41/51 no ICMS45, 90 e Simples Nacional (99)', () => {
		expect(p.montarIcms({ COD_CST: 20, PERC_REDUCAO_BC: 33.33, VALOR_BC_ICMS: 1000, ALIQ_ICMS: 12, VALOR_ICMS: 120 })).toEqual({ ICMS20: { CST: '20', pRedBC: 33.33, vBC: 1000, pICMS: 12, vICMS: 120 } });
		expect(p.montarIcms({ COD_CST: 51, CODIGO_BENEFICIO_FISCAL: 'PR800001' })).toEqual({ ICMS45: { CST: '51', vICMSDeson: 0, cBenef: 'PR800001' } });
		expect(p.montarIcms({ COD_CST: 90, VALOR_BC_ICMS: 10, ALIQ_ICMS: 7, VALOR_ICMS: 0.7 }).ICMS90).toMatchObject({ CST: '90', vBC: 10, pICMS: 7, vICMS: 0.7 });
		expect(p.montarIcms({ COD_CST: 99 })).toEqual({ ICMSSN: { CST: '90', indSN: '1' } });
		expect(p.montarIcms({ COD_CST: 45 })).toBeNull();
	});

	test('IBS/CBS com redução, diferimento e tributação regular; vTotDFe = vTPrest', () => {
		const ibscbs = {
			SITUACAO_TRIBUTARIA_IBSCBS: '200', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '200001', VALOR_BASE_CALCULO: 1500, ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_IBS_MUNICIPAL: 0,
			ALIQUOTA_CBS: 0.9, VALOR_IBS_ESTADUAL: 1.5, VALOR_IBS_MUNICIPAL: 0, VALOR_CBS: 13.5, REDUCAO_ALIQUOTA_CBS: 60, ALIQUOTA_EFETIVA_CBS: 0.36,
			DIFERIMENTO_IBS_ESTADUAL: 10, VALOR_DIFERIMENTO_IBS_ESTADUAL: 0.15, DEVOLUCAO_CBS: 'N', EXIGE_REGULAR: 1,
			SITUACAO_TRIBUTARIA_REGULAR_ID: '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: '000001', ALIQUOTA_CBS_REGULAR: 0.9, VALOR_CBS_REGULAR: 13.5,
		};
		const { corpo } = p.montarCorpo(dados({ ibscbs }));
		expect(corpo.imp.vTotDFe).toBe(1500);
		expect(corpo.imp.IBSCBS).toMatchObject({
			CST: '200', cClassTrib: '200001',
			gIBSCBS: {
				vBC: 1500, vIBS: 1.5,
				gIBSUF: { pIBSUF: 0.1, gDif: { pDif: 10, vDif: 0.15 }, vIBSUF: 1.5 },
				gIBSMun: { pIBSMun: 0, vIBSMun: 0 },
				gCBS: { pCBS: 0.9, gRed: { pRedAliq: 60, pAliqEfet: 0.36 }, vCBS: 13.5 },
				gTribRegular: { CSTReg: '000', cClassTribReg: '000001', pAliqEfetRegCBS: 0.9, vTribRegCBS: 13.5 },
			},
		});
		expect(corpo.imp.IBSCBS.gIBSCBS.gCBS.gDevTrib).toBeUndefined();
	});

	test('IBS/CBS de CST sem valores vai só com CST e classificação', () => {
		const { corpo } = p.montarCorpo(dados({ ibscbs: { SITUACAO_TRIBUTARIA_IBSCBS: '410', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '410001' } }));
		expect(corpo.imp.IBSCBS).toEqual({ CST: '410', cClassTrib: '410001' });
	});

	test('subcontratação: CT-e anterior em docAnt (eletrônico) e outros documentos em infOutros', () => {
		const documentos = [
			{ TIPO_DOC: 'CTE', CHAVE: CHAVE_CTE_ANT, DOCUMENTO_EMISSOR: '11222333000181', IE_EMISSOR: '123', NOME_EMISSOR: 'Transportadora Anterior', UF_EMISSOR: 'PR' },
			{ TIPO_DOC: 'OUT', NUMERO: '77', DATA_EMISSAO: '2026-12-20', TOTAL: 300 },
		];
		const d = dados({ cte: { TIPO_SERV: '1' }, documentos });
		expect(p.conferirDados(d)).toEqual([]);
		const { corpo } = p.montarCorpo(d);
		expect(corpo.infCTeNorm.docAnt).toEqual({ emiDocAnt: [{ CNPJ: '11222333000181', IE: '123', xNome: 'Transportadora Anterior', UF: 'PR', idDocAnt: [{ idDocAntEle: [{ chCTe: CHAVE_CTE_ANT }] }] }] });
		expect(corpo.infCTeNorm.infDoc).toEqual({ infOutros: [{ tpDoc: '99', descOutros: 'OUT', nDoc: '77', dEmi: '2026-12-20', vDocFisc: 300, dPrev: '2026-12-23' }] });
	});

	test('só com o CT-e anterior, ele também vai em infOutros (693); no redespacho intermediário não há infDoc (694); no serviço normal não há docAnt (747)', () => {
		const documentos = [{ TIPO_DOC: 'CTE', CHAVE: CHAVE_CTE_ANT, NUMERO: '5', DATA_EMISSAO: '2026-12-20', TOTAL: 900, DOCUMENTO_EMISSOR: '11222333000181', NOME_EMISSOR: 'Transportadora Anterior' }];
		const norm = (TIPO_SERV, docs = documentos) => p.montarCorpo(dados({ cte: { TIPO_SERV }, documentos: docs })).corpo.infCTeNorm;
		expect(norm('1').infDoc.infOutros).toEqual([{ tpDoc: '99', descOutros: 'CTE', nDoc: '5', dEmi: '2026-12-20', vDocFisc: 900, dPrev: '2026-12-23' }]);
		expect(norm('2').docAnt.emiDocAnt).toHaveLength(1);
		expect(norm('2', [...documentos, ...dados().documentos]).infDoc).toEqual({ infNFe: [{ chave: CHAVE_NFE, dPrev: '2026-12-23' }] });
		expect(norm('3', [...documentos, ...dados().documentos]).infDoc).toBeUndefined();
		expect(norm('0')).toMatchObject({ infDoc: { infOutros: [{ nDoc: '5' }] } });
		expect(norm('0').docAnt).toBeUndefined();
	});

	test('vTotDFe soma IBS e CBS a partir de 01/03/2027 (NT 2027.001), no horário de Brasília', () => {
		const ibscbs = { SITUACAO_TRIBUTARIA_IBSCBS: '000', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', VALOR_BASE_CALCULO: 1500, VALOR_IBS_ESTADUAL: 1.5, VALOR_IBS_MUNICIPAL: 0, VALOR_CBS: 13.5 };
		const total = (agora) => p.montarCorpo({ ...dados({ ibscbs }), agora: new Date(agora) }).corpo.imp.vTotDFe;
		expect(total('2027-01-01T03:00:00Z')).toBe(1500);
		expect(total('2027-03-01T02:59:00Z')).toBe(1500);
		expect(total('2027-03-01T03:00:00Z')).toBe(1515);
	});

	test('substituto: observação da substituição e indAlteraToma só quando o tomador muda', () => {
		const documentos = [...dados().documentos, { TIPO_DOC: 'SUB', CHAVE: CHAVE_CTE_ANT }];
		const corpo = (original) => p.montarCorpo({ ...dados({ cte: { TIPO_CTE: '3', OBS_SUBSTITUICAO: 'Este documento substitui o CT-e 5' }, documentos }), substituido: original }).corpo;
		expect(corpo({ TOMADOR_RESPONSAVEL: '0' }).infCTeNorm.infCteSub).toEqual({ chCte: CHAVE_CTE_ANT });
		expect(corpo({ TOMADOR_RESPONSAVEL: '3' }).infCTeNorm.infCteSub.indAlteraToma).toBe('1');
		expect(corpo(null).compl.xObs).toBe('Este documento substitui o CT-e 5 Observacao do CT-e');
	});

	test('complemento: infCteComp com a chave do complementado e sem infCTeNorm', () => {
		const d = dados({ cte: { TIPO_CTE: '1' }, complementado: CHAVE_CTE_ANT });
		expect(p.conferirDados(d)).toEqual([]);
		const { corpo } = p.montarCorpo(d);
		expect(corpo.infCteComp).toEqual([{ chCTe: CHAVE_CTE_ANT }]);
		expect(corpo.infCTeNorm).toBeUndefined();
	});

	test('substituto: infCteSub.chCte com o documento SUB', () => {
		const d = dados({ cte: { TIPO_CTE: '3' }, documentos: [...dados().documentos, { TIPO_DOC: 'SUB', CHAVE: CHAVE_CTE_ANT }] });
		const { corpo } = p.montarCorpo(d);
		expect(corpo.infCTeNorm.infCteSub).toEqual({ chCte: CHAVE_CTE_ANT });
		expect(corpo.infCTeNorm.infDoc.infOutros).toBeUndefined();
	});
});

describe('conferirDados', () => {
	test('lista todas as pendências de uma vez', () => {
		const d = dados({
			cte: { TIPO_MODAL: '2', COD_CST: 45, CFOP: '', TOMADOR_RESPONSAVEL: '1', PRODUTO_PREDOMINANTE: '', EMISSAO_SERIE: 4 },
			composicao: [{ VALOR: 1000, DESCRICAO: 'Frete' }], carga: [{ QUANTIDADE: 1, UNIDADE: 'CX', TIPO_MEDIDA: 'X' }], documentos: [], rntrc: '',
		});
		const erros = p.conferirDados(d);
		expect(erros).toEqual(expect.arrayContaining([
			'A série deste CT-e não está configurada para transmissão em modo normal.',
			'Só o modal rodoviário é emitido pelo MaestriaTech.',
			'Informe o CFOP do CT-e.',
			'O tomador é o expedidor, mas ele não foi informado no CT-e.',
			expect.stringMatching(/CST 45 não existe/),
			expect.stringMatching(/soma dos componentes da prestação \(1000\.00\) é diferente do total da prestação \(1500\.00\)/),
			'Informe o produto predominante da carga.',
			expect.stringMatching(/Unidade da carga "CX"/),
			'Informe o RNTRC (8 dígitos) da empresa ou do CT-e.',
			'Informe ao menos um documento transportado (NF-e ou outro documento).',
		]));
	});

	test('unidade da carga sem equivalência: uma pendência por sigla, com o que fazer', () => {
		const erros = p.conferirDados(dados({ carga: ['MTR', 'MTR', 'M2', '', 'PC'].map((UNIDADE) => ({ QUANTIDADE: 1, UNIDADE, TIPO_MEDIDA: 'X' })) }));
		expect(erros).toHaveLength(3);
		expect(erros[0]).toMatch(/Unidade da carga "MTR" não aceita no CT-e: altere o CT-e/);
		expect(erros[1]).toMatch(/"M2"/);
		expect(erros[2]).toMatch(/^Informe a unidade da carga/);
	});

	test('anulação (tpCTe 2) e redespacho sem CT-e anterior são recusados', () => {
		expect(p.conferirDados(dados({ cte: { TIPO_CTE: '2' } }))).toEqual(expect.arrayContaining([expect.stringMatching(/anulação não existe mais/)]));
		expect(p.conferirDados(dados({ cte: { TIPO_SERV: '2' } }))).toEqual(expect.arrayContaining([expect.stringMatching(/informe os CT-e anteriores/)]));
	});

	test('parte com CPF/CNPJ inválido e série de terceiros', () => {
		const erros = p.conferirDados(dados({ cte: { ORIGEM_SERIE: 'T' }, partes: { rem: cliente({ documento: '111', nome: 'Sem documento' }) } }));
		expect(erros).toEqual(expect.arrayContaining(['Este CT-e não é de emissão própria (série de terceiros).', 'O CPF/CNPJ do remetente (Sem documento) é inválido.']));
	});
});

describe('unidadeDaCarga', () => {
	test.each([
		['KG', 'KG'], ['kg.', 'KG'], ['Kilo', 'KG'], ['M3', 'M3'], ['MMBTU', 'MMBTU'], ['TON', 'TON'], ['TO', 'TON'], ['t', 'TON'], ['TONE', 'TON'], ['2-TON', 'TON'],
		['UN', 'UNIDADE'], [' und ', 'UNIDADE'], ['PC', 'UNIDADE'], ['PC.', 'UNIDADE'], ['Peça', 'UNIDADE'], ['BR', 'UNIDADE'], ['RL', 'UNIDADE'], ['LT', 'LITROS'], ['Litros', 'LITROS'],
	])('%s → %s', (sigla, unidade) => expect(p.unidadeDaCarga(sigla)).toBe(unidade));

	test.each(['MTR', 'M', 'M2', 'CX', 'ST', 'UN100', '18LT', '', null, 'constructor'])('%s não é convertida', (sigla) => expect(p.unidadeDaCarga(sigla)).toBeNull());

	test('no corpo vai o código da unidade equivalente, com a quantidade e o tipo de medida gravados', () => {
		const d = dados({ carga: [{ QUANTIDADE: 40, UNIDADE: 'PC', TIPO_MEDIDA: 'PESO BRUTO' }, { QUANTIDADE: 2.5, UNIDADE: 'TO', TIPO_MEDIDA: '' }] });
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.montarCorpo(d).corpo.infCTeNorm.infCarga.infQ).toEqual([{ cUnid: '03', tpMed: 'PESO BRUTO', qCarga: 40 }, { cUnid: '02', tpMed: 'QUANTIDADE', qCarga: 2.5 }]);
	});
});
