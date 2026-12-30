/*
 * Testes das regras de ICMS (services/geral/regra_icms), sem banco: normalização do que a tela manda (condições,
 * listas, CST/CSOSN pelo regime, ICMS, ST, presumido, DIFAL, importação), conflito entre regras, prioridade, textos e
 * o catálogo da grid/filtro avançado. O fluxo gravado foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_icms
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/regra_icms/regras');
const tabelas = require('../../services/geral/regra_icms/tabelas');
const catalogo = require('../../services/geral/regra_icms/catalogo');
const consulta = require('../../services/geral/regra_icms/consulta');
const { paraLog } = require('../../controllers/geral/regra_icms');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'VENDA TRIBUTADA', icms: { tratamento: '00', aliquota: '12', incidencia: '100' }, ...extra });
const comIcms = (icms, extra = {}) => base({ icms: { tratamento: '00', aliquota: '12', incidencia: '100', ...icms }, ...extra });
const normalizar = (d) => regras.normalizar(d);

describe('normalizar', () => {
	test('padrões do desktop: tudo indiferente, aplicações gerais, regime normal, todas as UFs', () => {
		const n = normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'VENDA TRIBUTADA', FILIAL: 0, TIPO_TRANS: '*', UF_EMIT: '*', REGIME_EMIT: 'N', UF_DEST: '*', CONSUM_FINAL: '*', ORIGEM_CST: '*',
			APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', APLIC_ATIVIDADE: 'G', TIPO_PROD: 'NNNNNNNNNN',
			TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100, USAR_REGRA_MESAL: 0, APLIC_MVA: 'A', CTM: 'M', CREDITAR_ICMS: 'S', CREDITAR_ICMSST: 'S',
			SUBTRAI_DESCONTO_BASE_ICMS: 'S', SOMA_FRETE_BASE_ICMS: 'S', BASE_CALCULO_ALIQUOTA_ICMSST: 'UNICA', INCIDENCIA_DIFAL: 100, INVERTER_DESTINATARIO_EMITENTE: 'N',
		});
		expect(n.ufs).toEqual(['*']);
		expect(n.itens).toEqual([]);
	});

	test('CST no regime normal, CSOSN no Simples (com e sem excesso)', () => {
		expect(() => normalizar(comIcms({ tratamento: '102' }))).toThrow('não é um CST');
		expect(normalizar(comIcms({ tratamento: '102' }, { emitente: { regime: 'S' } })).colunas.TRAT_TRIBUT).toBe('102');
		expect(() => normalizar(comIcms({ tratamento: '00' }, { emitente: { regime: 'SE' } }))).toThrow('não é um CSOSN');
	});

	test('UF_DEST do cabeçalho: a UF quando é só uma, "*" quando várias', () => {
		expect(normalizar(base({ destinatario: { ufs: ['PR'] } })).colunas.UF_DEST).toBe('PR');
		const n = normalizar(base({ destinatario: { ufs: ['SC', 'PR'] } }));
		expect(n.colunas.UF_DEST).toBe('*');
		expect(n.ufs).toEqual(['PR', 'SC']);
	});

	test('conferência do desktop: incidência > 0 nos tratamentos que tributam; não nos isentos', () => {
		expect(() => normalizar(comIcms({ tratamento: '20', incidencia: '0' }))).toThrow('incidência do ICMS');
		expect(normalizar(comIcms({ tratamento: '40', incidencia: '0', aliquota: 0 })).colunas.TRAT_TRIBUT).toBe('40');
		expect(() => normalizar(comIcms({ tratamento: '10' }))).toThrow('incidência do ICMS/ST');
		expect(() => normalizar(base({ icms: { tratamento: '10', aliquota: 12, incidencia: 100 }, st: { incidencia: 100, aplicacao_mva: 'B' } }))).toThrow('M.V.A.');
	});

	test('ICMS mensal do Simples zera a alíquota; só nos tratamentos que o permitem', () => {
		const n = normalizar(comIcms({ tratamento: '101', mensal: 'S', aliquota: 3 }, { emitente: { regime: 'S' } }));
		expect(n.colunas).toMatchObject({ USAR_REGRA_MESAL: 1, ALIQ_ICMS: 0 });
		expect(normalizar(comIcms({ tratamento: '102', mensal: 'S' }, { emitente: { regime: 'S' } })).colunas.USAR_REGRA_MESAL).toBe(0);
	});

	test('desoneração só onde o tratamento a usa; importação só com emitente EX', () => {
		expect(normalizar(comIcms({ tratamento: '40', desoneracao: 'S' })).colunas.USAR_DESONERACAO).toBe('S');
		expect(normalizar(comIcms({ desoneracao: 'S' })).colunas.USAR_DESONERACAO).toBe('N');
		const fora = normalizar(comIcms({ pis_base: 'S', calculo_importacao: 'S', total_nf_base: 'S' }));
		expect(fora.colunas).toMatchObject({ SOMA_PIS_BASE_ICMS: 'N', CALCULO_IMPORTACAO_BASE_ICMS: 'N', CALCULO_IMPORTACAO_TOTAL_NF: 'N' });
		const ex = normalizar(comIcms({ pis_base: 'S', calculo_importacao: 'S', total_nf_base: 'S' }, { emitente: { uf: 'EX' } }));
		expect(ex.colunas).toMatchObject({ SOMA_PIS_BASE_ICMS: 'S', CALCULO_IMPORTACAO_BASE_ICMS: 'S', CALCULO_IMPORTACAO_TOTAL_NF: 'S' });
	});

	test('campos que o tratamento não usa ficam como vieram (o desktop grava o que há neles)', () => {
		expect(normalizar(base({ icms: { tratamento: '00', aliquota: 12, incidencia: 100 }, st: { aliquota: 18 } })).colunas.ALIQ_SUBST).toBe(18);
	});

	test('limites, monofásico com 4 casas e DIFAL sem alíquota', () => {
		expect(() => normalizar(comIcms({ aliquota: 1000 }))).toThrow('Alíquota do ICMS');
		expect(() => normalizar(comIcms({ diferimento: 120 }))).toThrow('Diferimento');
		expect(normalizar(comIcms({ tratamento: '61', monofasico: '1,2345' })).colunas.ALIQUOTA_ICMS_MONOFASICO).toBe(1.2345);
		// DIFAL pela alíquota com alíquota zero é aceito, como no desktop (26 regras reais assim)
		expect(normalizar(base({ difal: { calcular: 'S' } })).colunas.CALCULAR_ALIQUOTA_DIFAL).toBe('S');
	});

	test('listas: cidades, transações (com a empresa), produtos (todos com TIPO P e a pauta) e CNAEs', () => {
		const n = normalizar(base({
			empresa: 1,
			localidades: { tipo: 'E', itens: [{ codigo: 4211306 }, { codigo: 4211306 }] },
			transacoes: { tipo: 'E', itens: [{ codigo: 5, filial: 1 }] },
			produtos: { tipo: 'E', lista: 'N', itens: [{ codigo: 1700100 }] },
			atividades: { tipo: 'E', itens: [{ codigo: 33, ctm: '7,5' }] },
		}));
		expect(n.itens).toEqual([{ tipo: 'L', codigo: 4211306, filial: 0, pauta: 0 }, { tipo: 'T', codigo: 5, filial: 1, pauta: 0 }, { tipo: 'P', codigo: 1700100, filial: 0, pauta: 0 }]);
		expect(n.colunas.SUBAPLIC_PROD).toBe('N');
		expect(n.atividades).toEqual([{ codigo: 33, ctm: 7.5 }]);
		expect(() => normalizar(base({ empresa: 2, transacoes: { tipo: 'E', itens: [{ codigo: 5, filial: 1 }] } }))).toThrow('empresa 2');
		expect(() => normalizar(base({ transacoes: { tipo: 'E', itens: [{ codigo: 5 }] } }))).toThrow('empresa de cada transação');
		expect(() => normalizar(base({ atividades: { tipo: 'E' } }))).toThrow('ao menos um CNAE');
	});

	test('inversão deixa o consumidor final indiferente; origens viram "0;1;"', () => {
		const n = normalizar(base({ inverter: 'S', destinatario: { consumidor_final: 'S' }, origens: [1, '0'] }));
		expect(n.colunas).toMatchObject({ INVERTER_DESTINATARIO_EMITENTE: 'S', CONSUM_FINAL: '*', ORIGEM_CST: '0;1;' });
		expect(regras.origensDe('0;1;')).toEqual([0, 1]);
	});

	test('todos os problemas de uma vez', () => {
		try {
			normalizar({ descricao: '', icms: { tratamento: '99' } });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toEqual(expect.arrayContaining(['Informe a descrição.']));
			expect(e.detalhes.some((x) => x.includes('não é um CST'))).toBe(true);
		}
	});
});

describe('crédito presumido (benefício fiscal)', () => {
	const com = (codigo, percentual) => normalizar(base({ credito_presumido: { codigo, percentual } })).colunas;
	test('código com 8 ou 10 caracteres e percentual, em maiúsculas; vazio grava nulo', () => {
		expect(com(' sc850048 ', '3,5')).toMatchObject({ CODIGO_CREDITO_PRESUMIDO: 'SC850048', PERCENTUAL_CREDITO_PRESUMIDO: 3.5 });
		expect(com('SC10000066', 1).CODIGO_CREDITO_PRESUMIDO).toBe('SC10000066');
		expect(com('', '')).toMatchObject({ CODIGO_CREDITO_PRESUMIDO: null, PERCENTUAL_CREDITO_PRESUMIDO: null });
		expect(normalizar(base()).colunas).toMatchObject({ CODIGO_CREDITO_PRESUMIDO: null, PERCENTUAL_CREDITO_PRESUMIDO: null });
	});
	test('recusa código fora do formato, só um dos dois e percentual acima de 100', () => {
		expect(() => com('SC8500', 3)).toThrow('8 ou 10 letras e números');
		expect(() => com('SC8500489', 3)).toThrow('8 ou 10 letras e números');
		expect(() => com('SC850048', 0)).toThrow('informe o percentual');
		expect(() => com('', 3)).toThrow('informe o código');
		expect(() => com('SC850048', 101)).toThrow('Percentual do crédito presumido');
	});
	test('não se mistura com o ICMS presumido do ST', () => {
		expect(com('SC850048', 3)).toMatchObject({ ALIQ_SUBTR: 0, INCID_SUBTR: 0 });
	});
	test('leitura da regra gravada', () => {
		expect(consulta.creditoDaRegra({ CODIGO_CREDITO_PRESUMIDO: 'SC850048', PERCENTUAL_CREDITO_PRESUMIDO: '3.50' })).toEqual({ codigo: 'SC850048', percentual: 3.5 });
		expect(consulta.creditoDaRegra({})).toEqual({ codigo: '', percentual: 0 });
	});
	test('corpo sem o campo mantém o gravado; vazio de propósito apaga', async () => {
		const gravacao = require('../../services/geral/regra_icms/gravacao');
		const bruta = jest.spyOn(consulta, 'bruta').mockResolvedValue({ colunas: { CODIGO: 7, FILIAL: 0, APLIC_TRANS: 'G', CODIGO_CREDITO_PRESUMIDO: 'SC850048', PERCENTUAL_CREDITO_PRESUMIDO: '3.00' }, itens: [], ufs: ['*'], atividades: [] });
		try {
			expect((await gravacao.montar(7, base())).nova.colunas).toMatchObject({ CODIGO_CREDITO_PRESUMIDO: 'SC850048', PERCENTUAL_CREDITO_PRESUMIDO: 3 });
			expect((await gravacao.montar(7, base({ credito_presumido: { codigo: '', percentual: '' } }))).nova.colunas.CODIGO_CREDITO_PRESUMIDO).toBeNull();
		} finally { bruta.mockRestore(); }
	});
});

describe('conflito', () => {
	const regra = (extra = {}) => normalizar(base(extra));
	const copia = (n) => ({ ...n, colunas: { ...n.colunas } });

	test('mesmas condições e UFs: conflita; o crédito do ICMS não muda a escolha da regra', () => {
		expect(regras.conflito(regra(), copia(regra()))).toEqual(['todas as UFs']);
		expect(regras.conflito(regra({ icms: { tratamento: '00', aliquota: 7, incidencia: 100, creditar: 'N' } }), copia(regra()))).toEqual(['todas as UFs']);
	});

	test('UF da lista desempata contra "várias UFs" (UF_DEST do cabeçalho); sem UF em comum não conflita', () => {
		expect(regras.conflito(regra({ destinatario: { ufs: ['PR'] } }), copia(regra()))).toEqual([]);
		expect(regras.conflito(regra({ destinatario: { ufs: ['PR', 'SC'] } }), copia(regra({ destinatario: { ufs: ['SC', 'RS'] } })))).toEqual(['UF SC']);
		expect(regras.conflito(regra({ destinatario: { ufs: ['PR', 'SC'] } }), copia(regra({ destinatario: { ufs: ['RS', 'SP'] } })))).toEqual([]);
	});

	test('listas específicas só conflitam com item em comum; transação pela empresa também', () => {
		const a = regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 1 }, { codigo: 2 }] } });
		expect(regras.conflito(a, copia(regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 3 }] } })))).toEqual([]);
		expect(regras.conflito(a, copia(regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 2 }] } })))).toEqual(['todas as UFs', 'produtos']);
		const t1 = regra({ transacoes: { tipo: 'E', itens: [{ codigo: 5, filial: 1 }] } });
		expect(regras.conflito(t1, copia(regra({ transacoes: { tipo: 'E', itens: [{ codigo: 5, filial: 2 }] } })))).toEqual([]);
	});
});

describe('textos, prioridade e catálogo', () => {
	test('prioridade pelos produtos', () => {
		expect(regras.prioridade({ APLIC_PROD: 'E' })).toBe(1);
		expect(regras.prioridade({ APLIC_PROD: 'C' })).toBe(2);
		expect(regras.prioridade({ APLIC_PROD: 'G' })).toBe(3);
	});

	test('textos da grid', () => {
		const c = normalizar(base({ tipo_transacao: 'V', icms: { tratamento: '10', aliquota: 12, incidencia: 100 }, st: { aliquota: 18, incidencia: 100, mva: 40 }, difal: { calcular: 'S', aliquota: 6 } })).colunas;
		const tx = consulta.textos(c, { ufs: ['PR'] });
		expect(tx.operacao).toBe('Venda');
		expect(tx.icms).toMatchObject({ tratamento: '10', texto: '12,00%', st: 'ST 18,00% · MVA 40,00%', difal: 'DIFAL 6,00%' });
		expect(tx.destino).toEqual({ tipo: 'E', texto: 'PR' });
	});

	test('tratamentos: 12 CSTs e 10 CSOSNs com o que cada um usa', () => {
		expect(tabelas.CSTS.map((x) => x.codigo)).toEqual(['00', '10', '20', '30', '40', '41', '50', '51', '60', '61', '70', '90']);
		expect(tabelas.CSOSNS.map((x) => x.codigo)).toEqual(['101', '102', '103', '201', '202', '203', '300', '400', '500', '900']);
		expect(tabelas.tratamento('N', '61').campos).toContain('monofasico');
	});

	test('colunas padrão e filtros prontos compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['prioridade', 'codigo', 'descricao', 'operacao', 'icms', 'produtos', 'transacoes', 'destino']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
	});

	test('log: uma linha por parte', () => {
		const r = {
			descricao: 'X', origens: [], localidades: { tipo: 'G', itens: [] }, transacoes: { tipo: 'G', itens: [] }, atividades: { tipo: 'G', itens: [] },
			produtos: { tipo: 'G', itens: [] }, icms: { tratamento: '00', aliquota: 12, incidencia: 100, recolhido: 0, diferimento: 0, creditar: 'S', desoneracao: 'N', mensal: 'N', subtrai_desconto: 'S', frete_base: 'S', pis_base: 'N', cofins_base: 'N', ii_base: 'N', calculo_importacao: 'N', total_nf_base: 'N', monofasico: 0, justificativa: '' },
			st: { aliquota: 0, incidencia: 0, mva: 0, aplicacao_mva: 'A', calculo: 'M', base: 'UNICA', soma_ipi: 'N', soma_fcp: 'N', creditar: 'S', justificativa: '' },
			presumido: { aliquota: 0, incidencia: 0 }, credito_presumido: { codigo: 'SC850048', percentual: 3 }, difal: { calcular: 'N' }, dados_adicionais: '',
			textos: { operacao: 'Todas', empresa: 'Todas', emitente: 'Indiferente', destinatario: 'Indiferente', destino: 'Todas as UFs', transacoes: 'Todas', produtos: 'Todos', atividades: 'Todas' },
		};
		const l = paraLog(r);
		expect(l.icms).toContain('00 - Tributada integralmente; alíquota 12,00%');
		expect(l.credito_presumido).toBe('SC850048, 3,00%');
		expect(paraLog({ ...r, credito_presumido: { codigo: '', percentual: 0 } }).credito_presumido).toBe('Não informado');
		expect(l.difal).toBe('Não calcula pela alíquota da regra');
	});
});
