/*
 * Testes das regras de Cofins, PIS/Pasep e CSLL (services/geral/regra_cofins), sem banco: normalização do que a tela
 * manda (transação, emitente/destinatário, UFs, produtos, serviços, CFOP, transações, PIS, Cofins, CSLL), conflito
 * entre regras, prioridade, o log e o catálogo da grid/filtro avançado. O fluxo gravado (nova, conflito, alteração,
 * conferência das listas, exclusão, regra em uso) foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_cofins
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/geral/regra_cofins/regras');
const catalogo = require('../../services/geral/regra_cofins/catalogo');
const tabelas = require('../../services/geral/regra_cofins/tabelas');
const { paraLog } = require('../../controllers/geral/regra_cofins');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'VENDA TRIBUTADA', tipo_trans: 'V', pis: { cst: '01', aliquota: '1,65' }, cofins: { cst: '01', aliquota: '7,6' }, ...extra });
const regra = (extra) => ({ ...regras.normalizar(base(extra)) });

describe('normalizar', () => {
	test('padrões: tudo indiferente, produtos e CFOP/transações gerais, sem serviços, todas as UFs, ICMS/IPI/II/outras na base', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'VENDA TRIBUTADA', TIPO_TRANS: 'V', ORIGEM: '*', REGIME_EMIT: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*', CONSUM_FINAL: '*',
			SUFR_DEST: '*', ATIV_DEST: '*', REGIME_TRIBUT: '*', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', APLIC_SERV: 'N', SUBAPLIC_SERV: 'S', APLIC_CFOP: 'G',
			APLIC_TRANS: 'G', TIPO_PROD: 'NNNNNNNNNN', GRUPO: 0, FORNECEDOR: 0, ALIQ_PIS: 1.65, CST_PIS: '01', ALIQ_COFINS: 7.6, CST_COFINS: '01', ALIQ_CSLL: 0,
			INCIDENCIA_PIS: 0, INCIDENCIA_COFINS: 0, INCIDENCIA_IPI_PIS: 'S', INCIDENCIA_II_COFINS: 'S', INCIDENCIA_OUTRAS_PIS: 'S', SUBTRAIR_ICMSST_BASE_PIS: 'N',
			SOMAR_COFINS_TOTAL_NOTA_FISCAL: 'N', FRETE_BASE: 'S', RETER_VALOR: 'N', VALOR_MINIMO_RETENCAO: 0, TOTALIZA_EM_CSLL: 'N',
		});
		expect(n.ufs).toEqual(['*']);
		expect(n.itens).toEqual([]);
	});

	test('ICMS fora da base grava a posição "Não" (1) do desktop', () => {
		const n = regras.normalizar(base({ pis: { cst: '01', icms_na_base: 'N' }, cofins: { cst: '01', icms_na_base: 'S', ipi_na_base: 'N', subtrair_st: 'S' } }));
		expect(n.colunas).toMatchObject({ INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 0, INCIDENCIA_IPI_COFINS: 'N', SUBTRAIR_ICMSST_BASE_COFINS: 'S' });
	});

	test('descrição, CST, alíquotas e "vale para produtos e/ou serviços" são conferidos', () => {
		expect(() => regras.normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ pis: { cst: '10' } }))).toThrow('CST do PIS/Pasep');
		expect(() => regras.normalizar(base({ cofins: { cst: '01', aliquota: '101' } }))).toThrow('alíquota da Cofins vai de 0 a 100%');
		expect(() => regras.normalizar(base({ produtos: { tipo: 'N' } }))).toThrow('produtos e/ou serviços');
		expect(regras.normalizar(base({ pis: { cst: '1' } })).colunas.CST_PIS).toBe('01');
	});

	test('pessoa física é sempre consumidor final', () => {
		expect(regras.normalizar(base({ destinatario: { pessoa: 'F', consumidor_final: 'N' } })).colunas.CONSUM_FINAL).toBe('S');
		expect(regras.normalizar(base({ destinatario: { pessoa: 'J', consumidor_final: 'N' } })).colunas.CONSUM_FINAL).toBe('N');
	});

	test('UFs: lista ordenada sem repetir; vazia = todas; UF inválida é recusada', () => {
		expect(regras.normalizar(base({ destinatario: { ufs: ['sp', 'PR', 'SP', 'EX'] } })).ufs).toEqual(['EX', 'PR', 'SP']);
		expect(regras.normalizar(base({ destinatario: { ufs: [] } })).ufs).toEqual(['*']);
		expect(() => regras.normalizar(base({ destinatario: { ufs: ['XX'] } }))).toThrow('UF do destinatário inválida: XX');
	});

	test('listas específicas: produtos (padronizados), serviços (grupos), CFOP e transações com a empresa', () => {
		const n = regras.normalizar(base({
			produtos: { tipo: 'E', lista: 'Z', itens: [{ codigo: 5 }, { codigo: 5 }, { codigo: 'x' }] },
			servicos: { tipo: 'E', lista: 'G', itens: [3] },
			cfop: { tipo: 'E', itens: [{ codigo: 12 }] },
			transacoes: { tipo: 'E', itens: [{ codigo: 4, filial: 1 }, { codigo: 4, filial: 2 }] },
		}));
		expect(n.colunas).toMatchObject({ APLIC_PROD: 'E', SUBAPLIC_PROD: 'Z', APLIC_SERV: 'E', SUBAPLIC_SERV: 'G', APLIC_CFOP: 'E', APLIC_TRANS: 'E' });
		expect(n.itens).toEqual([
			{ tipo: 'P', codigo: 5, filial: 0 }, { tipo: 'S', codigo: 3, filial: 0 }, { tipo: 'C', codigo: 12, filial: 0 },
			{ tipo: 'T', codigo: 4, filial: 1 }, { tipo: 'T', codigo: 4, filial: 2 },
		]);
		expect(() => regras.normalizar(base({ produtos: { tipo: 'E', lista: 'C' } }))).toThrow('classificações fiscais');
		expect(() => regras.normalizar(base({ transacoes: { tipo: 'E', itens: [{ codigo: 4 }] } }))).toThrow('empresa de cada transação');
	});

	test('condicional: filtros, fornecedor e tipos; fora da condicional tudo zerado', () => {
		const cond = { grupo: '3', subgrupo: '2', marca: 7, classificacao_fiscal: 9, fornecedor: 11, tipos: [true, false, true] };
		expect(regras.normalizar(base({ produtos: { tipo: 'C', condicional: cond } })).colunas).toMatchObject({ GRUPO: 3, SUBGRUPO: 2, MARCA: 7, CLASS_FISCAL: 9, FORNECEDOR: 11, TIPO_PROD: 'SNSNNNNNNN' });
		expect(regras.normalizar(base({ produtos: { tipo: 'G', condicional: cond } })).colunas).toMatchObject({ GRUPO: 0, FORNECEDOR: 0, TIPO_PROD: 'NNNNNNNNNN' });
		expect(() => regras.normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 3 } } }))).toThrow('ao menos um tipo de produto');
		expect(() => regras.normalizar(base({ produtos: { tipo: 'C', condicional: { subgrupo: 2, tipos: [true] } } }))).toThrow('grupo do subgrupo');
	});

	test('retenção: só com serviços (sem serviços o valor fica zero)', () => {
		expect(regras.normalizar(base({ reter: 'S', valor_minimo_retencao: '5.000,00' })).colunas).toMatchObject({ RETER_VALOR: 'S', VALOR_MINIMO_RETENCAO: 0 });
		expect(regras.normalizar(base({ servicos: { tipo: 'G' }, reter: 'S', valor_minimo_retencao: '5.000,00' })).colunas.VALOR_MINIMO_RETENCAO).toBe(5000);
		expect(() => regras.normalizar(base({ servicos: { tipo: 'G' }, valor_minimo_retencao: '-1' }))).toThrow('valor mínimo de retenção');
	});
});

describe('conflito', () => {
	test('mesmas condições e UF em comum conflitam; UFs diferentes não', () => {
		expect(regras.conflito(regra(), regra())).toEqual(['todas as UFs', 'todos os produtos']);
		const sp = regra({ destinatario: { ufs: ['SP'] } });
		expect(regras.conflito(sp, regra({ destinatario: { ufs: ['PR'] } }))).toEqual([]);
		expect(regras.conflito(sp, regra())).toEqual(['UF SP', 'todos os produtos']);
	});

	test('as opções de base e as alíquotas não separam as regras (não entram na escolha da regra)', () => {
		expect(regras.conflito(regra({ pis: { cst: '06', aliquota: 0, icms_na_base: 'N' } }), regra()).length).toBeGreaterThan(0);
	});

	test('específicas só conflitam com um item em comum', () => {
		const p = (itens) => regra({ produtos: { tipo: 'E', lista: 'P', itens } });
		expect(regras.conflito(p([1, 2]), p([3]))).toEqual([]);
		expect(regras.conflito(p([1, 2]), p([2]))).toEqual(['todas as UFs', 'produtos']);
		const t = (itens) => regra({ transacoes: { tipo: 'E', itens } });
		expect(regras.conflito(t([{ codigo: 4, filial: 1 }]), t([{ codigo: 4, filial: 2 }]))).toEqual([]);
	});

	test('produtos e serviços: basta uma das partes em comum', () => {
		const a = regra({ produtos: { tipo: 'E', lista: 'P', itens: [1] }, servicos: { tipo: 'G' } });
		const b = regra({ produtos: { tipo: 'E', lista: 'P', itens: [2] }, servicos: { tipo: 'G' } });
		expect(regras.conflito(a, b)).toEqual(['todas as UFs', 'todos os serviços']);
		// No cálculo de um produto a aplicação nos serviços não conta: mesmo produto conflita mesmo sem serviços numa delas
		const semServicos = regra({ produtos: { tipo: 'E', lista: 'P', itens: [1] } });
		expect(regras.conflito(semServicos, a)).toEqual(['todas as UFs', 'produtos']);
		expect(regras.conflito(regra({ produtos: { tipo: 'N' }, servicos: { tipo: 'G' } }), regra())).toEqual([]);
	});

	test('condicional: filtros iguais e um tipo de produto em comum', () => {
		const c = (tipos, grupo = 1) => regra({ produtos: { tipo: 'C', condicional: { grupo, tipos } } });
		expect(regras.conflito(c([true, false]), c([false, true]))).toEqual([]);
		expect(regras.conflito(c([true]), c([true], 2))).toEqual([]);
		expect(regras.conflito(c([true, true]), c([false, true]))).toEqual(['todas as UFs', 'as mesmas condições de produto']);
	});
});

test('prioridade pelos produtos (4 = só serviços)', () => {
	expect([{ APLIC_PROD: 'E' }, { APLIC_PROD: 'C' }, { APLIC_PROD: 'G' }, { APLIC_PROD: 'N' }].map(regras.prioridade)).toEqual([1, 2, 3, 4]);
});

test('o SUBAPLIC_PROD da lista segue o ENUM do banco e cada CST tem nome', () => {
	expect(Object.keys(tabelas.LISTAS_PRODUTO).sort()).toEqual(['C', 'G', 'P', 'Z']);
	expect(tabelas.CSTS).toHaveLength(33);
	expect(tabelas.NOME_CST['99']).toBe('Outras operações');
});

test('log: uma linha por parte, com as opções de base', () => {
	const r = {
		descricao: 'X', textos: { operacao: 'Venda', emitente: 'Indiferente', destinatario: 'Indiferente', destino: 'Todas as UFs', produtos: 'Todos', servicos: 'Não aplicável', cfop: 'Todas', transacoes: 'Todas' },
		produtos: { tipo: 'G' }, servicos: { tipo: 'N' }, cfop: { tipo: 'G' }, transacoes: { tipo: 'E', itens: [{ codigo: 4, filial: 1, nome: 'VENDA' }] },
		pis: { aliquota: 1.65, cst: '01', icms_na_base: 'N', ipi_na_base: 'S', ii_na_base: 'S', outras_na_base: 'S', subtrair_st: 'N', somar_total: 'N', justificativa: '' },
		cofins: { aliquota: 7.6, cst: '01', icms_na_base: 'S', ipi_na_base: 'S', ii_na_base: 'S', outras_na_base: 'S', subtrair_st: 'N', somar_total: 'N', justificativa: 'Lei' },
		csll: { aliquota: 0, justificativa: '' }, totaliza_csll: 'N', frete_base: 'S', reter: 'S', valor_minimo_retencao: 5000,
	};
	const log = paraLog(r);
	expect(log.pis).toMatch(/^1,65%; CST 01; ICMS na base não/);
	expect(log.cofins).toMatch(/justificativa: Lei$/);
	expect(log.transacoes).toBe('Específica: 4/1 - VENDA');
	expect(log.outros).toBe('frete, seguro e outras despesas na base sim; retém sim acima de R$ 5.000,00');
});

test('catálogo: colunas e campos do filtro compilam', () => {
	const campos = catalogo.campos();
	for (const k of ['aplic_prod', 'uf', 'produto', 'icms_na_base', 'reter']) expect(campos[k]).toBeDefined();
	for (const a of catalogo.ATALHOS) expect(() => compilar(JSON.stringify(a.definicao), campos, { permitido: () => true })).not.toThrow();
	expect(Object.values(catalogo.colunas()).filter((c) => c.padrao).length).toBeGreaterThan(5);
});
