/*
 * Testes das regras de IPI e II (services/geral/regra_ipi), sem banco: normalização do que a tela manda (operação,
 * emitente/destinatário, UFs, listas, IPI, II), conflito entre regras, prioridade e o catálogo da grid/filtro
 * avançado. O fluxo gravado (nova, conflito, alteração, conferência das listas, exclusão, regra em uso) foi testado no
 * banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_ipi
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '' }));

const regras = require('../../services/geral/regra_ipi/regras');
const catalogo = require('../../services/geral/regra_ipi/catalogo');
const tabelas = require('../../services/geral/regra_ipi/tabelas');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'SAÍDA TRIBUTADA', ent_sai: 'S', ipi: { cst: '50', aliquota: '10' }, ...extra });
const comIpi = (ipi, extra = {}) => base({ ipi: { cst: '50', aliquota: '10', ...ipi }, ...extra });

describe('normalizar', () => {
	test('padrões do desktop: tudo indiferente, aplicações gerais, todas as UFs', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'SAÍDA TRIBUTADA', FILIAL: 0, ENT_SAI: 'S', DOMINIO: '*', TIPO_TRANS: '*', REGIME_EMIT: '*', CONSUM_FINAL: '*', APLIC_LOCAL: 'G',
			APLIC_TRANS: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', TIPO_PROD: 'NNNNNNNNNN', ORIGEM_CST: -1, CST_IPI: '50', TIPO_TRIBUT_IPI: 'A',
			ALIQ_VAL_IPI: 10, ENQ_LEGAL: '999', LIVRO_FISC_IPI: 'T', CREDITAR_IPI: 'S', TEC: 0, II_INCIDE_TOTAL_PRODUTOS: 'S',
		});
		expect(n.ufs).toEqual(['*']);
		expect(n.itens).toEqual([]);
	});

	test('o CST tem de ser do tipo da operação', () => {
		expect(() => regras.normalizar(base({ ent_sai: 'E' }))).toThrow('CST do IPI de entrada');
		expect(regras.normalizar(base({ ent_sai: 'E', ipi: { cst: '0', aliquota: '5' } })).colunas.CST_IPI).toBe('00');
	});

	test('CST 00/50 exigem o valor; CST sem valor zera o modo e o valor', () => {
		expect(() => regras.normalizar(comIpi({ aliquota: '0' }))).toThrow('informe a alíquota');
		expect(regras.normalizar(comIpi({ cst: '53', aliquota: '7', tipo_tributacao: 'V' })).colunas).toMatchObject({ TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 0 });
		expect(regras.normalizar(comIpi({ cst: '99', aliquota: '' })).colunas.ALIQ_VAL_IPI).toBe(0);
	});

	test('valor por unidade com 4 casas e sem frete na base', () => {
		expect(regras.normalizar(comIpi({ tipo_tributacao: 'V', aliquota: '1,23456', frete_base: 'S' })).colunas).toMatchObject({ TIPO_TRIBUT_IPI: 'V', ALIQ_VAL_IPI: 1.2346, FRETE_BASE: 'N' });
		expect(regras.normalizar(comIpi({ frete_base: 'S' })).colunas.FRETE_BASE).toBe('S');
	});

	test('crédito só com o livro tributado ou outros', () => {
		expect(regras.normalizar(comIpi({ livro_fiscal: 'I', creditar: 'S' })).colunas).toMatchObject({ LIVRO_FISC_IPI: 'I', CREDITAR_IPI: 'N' });
		expect(regras.normalizar(comIpi({ livro_fiscal: 'O', creditar: 'N' })).colunas.CREDITAR_IPI).toBe('N');
	});

	test('TEC só fora das operações nacionais', () => {
		expect(regras.normalizar(base({ dominio: 'N', ii: { tec: '12' } })).colunas.TEC).toBe(0);
		expect(regras.normalizar(base({ dominio: 'I', ii: { tec: '12,5' } })).colunas.TEC).toBe(12.5);
		expect(() => regras.normalizar(base({ dominio: 'I', ii: { tec: '1000' } }))).toThrow('TEC');
	});

	test('selo, quantidade de selos e enquadramento da lista do desktop', () => {
		expect(regras.normalizar(comIpi({ selo: 0, qtde_selos: 5 })).colunas.QTDE_SELOS).toBe(0);
		expect(regras.normalizar(comIpi({ selo: 971001, qtde_selos: 2, enquadramento: '103' })).colunas).toMatchObject({ SELO: 971001, QTDE_SELOS: 2, ENQ_LEGAL: '103' });
		expect(() => regras.normalizar(comIpi({ selo: 123 }))).toThrow('Selo');
		expect(() => regras.normalizar(comIpi({ enquadramento: '000' }))).toThrow('Enquadramento');
	});

	test('UFs: vazia = todas; inválida é recusada; ordem da lista', () => {
		expect(regras.normalizar(base({ destinatario: { ufs: ['SP', 'pr'] } })).ufs).toEqual(['PR', 'SP']);
		expect(regras.normalizar(base({ destinatario: { ufs: ['*', 'PR'] } })).ufs).toEqual(['*']);
		expect(() => regras.normalizar(base({ destinatario: { ufs: ['XX'] } }))).toThrow('UF do destinatário');
	});

	test('emitente e destinatário com os códigos do banco', () => {
		const n = regras.normalizar(base({ emitente: { regime: 'SE', atividade: 'I' }, destinatario: { consumidor_final: 'S', suframa: 'N', atividade: 'R' } }));
		expect(n.colunas).toMatchObject({ REGIME_EMIT: 'SE', ATIV_EMIT: 'I', CONSUM_FINAL: 'S', SUFR_DEST: 'N', ATIV_DEST: 'R' });
		expect(() => regras.normalizar(base({ emitente: { regime: 'X' } }))).toThrow('Regime do emitente');
	});

	test('listas específicas: cidades, transações (com a empresa) e produtos', () => {
		const n = regras.normalizar(base({
			localidades: { tipo: 'E', itens: [4113700, 4113700] }, transacoes: { tipo: 'E', itens: [{ codigo: 2, filial: 1 }, { codigo: 2, filial: 3 }] },
			produtos: { tipo: 'E', lista: 'C', itens: [{ codigo: 9 }] },
		}));
		expect(n.itens).toEqual([{ tipo: 'L', codigo: 4113700, filial: 0 }, { tipo: 'T', codigo: 2, filial: 1 }, { tipo: 'T', codigo: 2, filial: 3 }, { tipo: 'P', codigo: 9, filial: 0 }]);
		expect(n.colunas).toMatchObject({ APLIC_LOCAL: 'E', APLIC_TRANS: 'E', APLIC_PROD: 'E', SUBAPLIC_PROD: 'C' });
	});

	test('transações de outra empresa e listas vazias são recusadas', () => {
		expect(() => regras.normalizar(base({ filial: 1, transacoes: { tipo: 'E', itens: [{ codigo: 2, filial: 3 }] } }))).toThrow('precisam ser dela');
		expect(() => regras.normalizar(base({ transacoes: { tipo: 'E', itens: [{ codigo: 2 }] } }))).toThrow('empresa de cada transação');
		expect(() => regras.normalizar(base({ localidades: { tipo: 'E', itens: [] } }))).toThrow('ao menos uma cidade');
		expect(() => regras.normalizar(base({ produtos: { tipo: 'E', lista: 'G', itens: [] } }))).toThrow('grupos de produtos');
	});

	test('origem: o código 0 vale na lista; vai até 8', () => {
		expect(regras.normalizar(base({ produtos: { tipo: 'E', lista: 'O', itens: [0, 2] } })).itens).toEqual([{ tipo: 'O', codigo: 0, filial: 0 }, { tipo: 'O', codigo: 2, filial: 0 }]);
		expect(() => regras.normalizar(base({ produtos: { tipo: 'E', lista: 'O', itens: [9] } }))).toThrow('de 0 a 8');
	});

	test('condicional: filtros, origem e tipos; fora dela tudo zerado', () => {
		const tipos = Array(10).fill(false);
		tipos[7] = true;
		expect(regras.normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 3, marca: 4, origem: '1', tipos } } })).colunas)
			.toMatchObject({ APLIC_PROD: 'C', GRUPO: 3, MARCA: 4, ORIGEM_CST: 1, TIPO_PROD: 'NNNNNNNSNN' });
		expect(() => regras.normalizar(base({ produtos: { tipo: 'C', condicional: { tipos: [] } } }))).toThrow('tipo de produto');
		expect(regras.normalizar(base({ produtos: { tipo: 'G', condicional: { grupo: 3, origem: 1, tipos } } })).colunas).toMatchObject({ GRUPO: 0, ORIGEM_CST: -1, TIPO_PROD: 'NNNNNNNNNN' });
	});

	test('junta todos os problemas', () => {
		try {
			regras.normalizar({ descricao: '', ipi: { cst: '50' }, localidades: { tipo: 'E' } });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes.length).toBe(3);
		}
	});
});

describe('conflito', () => {
	const regra = (extra = {}) => regras.normalizar(base(extra));
	const gravada = (r) => ({ colunas: { ...r.colunas, FILIAL: String(r.colunas.FILIAL) }, itens: r.itens, ufs: r.ufs });

	test('mesmas condições e todas as UFs conflitam (o banco devolve número como texto)', () => {
		expect(regras.conflito(regra(), gravada(regra()))).toEqual(['todas as UFs']);
	});

	test('o livro fiscal e o valor do IPI não separam as regras', () => {
		expect(regras.conflito(regra({ ipi: { cst: '50', aliquota: '5', livro_fiscal: 'O' } }), gravada(regra()))).toEqual(['todas as UFs']);
	});

	test('condição diferente não conflita', () => {
		expect(regras.conflito(regra({ dominio: 'I' }), gravada(regra()))).toEqual([]);
		expect(regras.conflito(regra({ filial: 2 }), gravada(regra()))).toEqual([]);
	});

	test('UFs: "*" cruza com todas; listas sem UF em comum não conflitam', () => {
		const pr = regra({ destinatario: { ufs: ['PR', 'SC'] } });
		expect(regras.conflito(pr, gravada(regra()))).toEqual(['UF PR, SC']);
		expect(regras.conflito(regra(), gravada(pr))).toEqual(['UF PR, SC']);
		expect(regras.conflito(pr, gravada(regra({ destinatario: { ufs: ['SP'] } })))).toEqual([]);
		expect(regras.conflito(pr, gravada(regra({ destinatario: { ufs: ['SC', 'SP'] } })))).toEqual(['UF SC']);
	});

	test('específicas: precisa haver item em comum em cada lista', () => {
		const a = regra({ produtos: { tipo: 'E', lista: 'P', itens: [1, 2] }, transacoes: { tipo: 'E', itens: [{ codigo: 5, filial: 1 }] } });
		const b = (prod, trans) => gravada(regra({ produtos: { tipo: 'E', lista: 'P', itens: prod }, transacoes: { tipo: 'E', itens: trans } }));
		expect(regras.conflito(a, b([2], [{ codigo: 5, filial: 1 }]))).toEqual(['todas as UFs', 'transações', 'produtos']);
		expect(regras.conflito(a, b([3], [{ codigo: 5, filial: 1 }]))).toEqual([]);
		expect(regras.conflito(a, b([2], [{ codigo: 5, filial: 2 }]))).toEqual([]);
	});

	test('condicionais: mesmos filtros e algum tipo em comum', () => {
		const tipos = (...i) => Array.from({ length: 10 }, (_, k) => i.includes(k));
		const c = (cond) => regra({ produtos: { tipo: 'C', condicional: cond } });
		expect(regras.conflito(c({ grupo: 1, tipos: tipos(0, 8) }), gravada(c({ grupo: 1, tipos: tipos(8) })))).toEqual(['todas as UFs', 'as mesmas condições de produto']);
		expect(regras.conflito(c({ grupo: 1, tipos: tipos(0) }), gravada(c({ grupo: 1, tipos: tipos(8) })))).toEqual([]);
		expect(regras.conflito(c({ grupo: 1, origem: 1, tipos: tipos(8) }), gravada(c({ grupo: 1, tipos: tipos(8) })))).toEqual([]);
	});
});

describe('prioridade, tabelas e catálogo', () => {
	test('prioridade pelos produtos', () => {
		expect(['E', 'C', 'G'].map((a) => regras.prioridade({ APLIC_PROD: a }))).toEqual([1, 2, 3]);
	});

	test('CSTs na ordem do desktop e listas do .dfm', () => {
		expect(tabelas.CSTS.E.map(([c]) => c)).toEqual(['00', '01', '02', '03', '04', '05', '49']);
		expect(tabelas.ENQUADRAMENTOS.length).toBe(132);
		expect(tabelas.SELOS[0]).toEqual([0, '(Outros)']);
		expect(tabelas.ORIGENS.map(([c]) => c)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
	});

	test('colunas padrão', () => {
		const c = catalogo.colunas();
		expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['prioridade', 'codigo', 'descricao', 'operacao', 'ipi', 'produtos', 'transacoes', 'destino']);
	});

	test('filtro avançado: UF, empresa e produto na lista', () => {
		const sql = (itens) => compilar({ op: 'E', itens }, catalogo.campos(), { permitido: () => true }).sql;
		expect(sql([{ campo: 'uf', operador: 'em', valor: ['PR'] }])).toContain("u.UF = '*'");
		expect(sql([{ campo: 'filial', operador: 'em', valor: ['2'] }])).toContain('r.FILIAL = 0');
		expect(sql([{ campo: 'produto', operador: 'em', valor: ['10'] }])).toContain("SUBAPLIC_PROD = 'P'");
	});

	test('atalhos usam só campos do catálogo', () => {
		const campos = catalogo.campos();
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeDefined()));
	});
});
