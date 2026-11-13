/*
 * Testes das exceções de bloqueio de vendas (services/vendas/excecao_bloqueio), sem banco: normalização do que a tela
 * manda (aplicações, listas, condicionais, validade, valores, etapas), conflito entre exceções, prioridade e o catálogo
 * da grid/filtro avançado. O fluxo gravado (nova, conflito, alteração, ativar/inativar, exclusão, exceção em uso) foi
 * testado no banco real com exceções TESTE.
 * Rodar: npx jest test/vendas/excecao_bloqueio
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const regras = require('../../services/vendas/excecao_bloqueio/regras');
const catalogo = require('../../services/vendas/excecao_bloqueio/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'CONSUMIDOR FINAL', etapas: { orcamento_inicio: 'S', fin_pedido: 'S' }, ...extra });

describe('normalizar', () => {
	test('padrões: ativa, tudo geral, sem validade nem valores, só as etapas marcadas', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'CONSUMIDOR FINAL', ATIVO: 'S', APLIC_PED: 'G', APLIC_REG: 'G', SUBAPLIC_REG: 'C', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', APLIC_SERV: 'G',
			SUBAPLIC_SERV: 'S', DOMINIO: '*', TIPO_PROD: 'NNNNNNNNNN', DATA: 'N', DATA_INICIAL: regras.DATA_VAZIA, VALOR: 'N', VALOR_INICIAL: 0,
			ORCAMENTO_INICIO: 'S', FIN_PEDIDO: 'S', ORCAMENTO_FIM: 'N', ALT_PEDIDO: 'N',
		});
		expect(n.itens).toEqual([]);
	});

	test('descrição obrigatória e ao menos uma etapa', () => {
		expect(() => regras.normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ etapas: {} }))).toThrow('ao menos uma etapa');
	});

	test('específica: itens sem repetir, com o AUX só onde a lista usa; vazia é recusada', () => {
		const n = regras.normalizar(base({ aplicacao: {
			clientes: { tipo: 'E', lista: 'R', itens: [3, { codigo: 3 }] }, transacoes: { tipo: 'E', itens: [{ codigo: 5, aux: 2 }] }, pedidos: { tipo: 'E', itens: [120] },
		} }));
		expect(n.itens).toEqual([{ tipo: 'O', codigo: 120, aux: 0 }, { tipo: 'R', codigo: 3, aux: 0 }, { tipo: 'T', codigo: 5, aux: 2 }]);
		expect(n.colunas).toMatchObject({ APLIC_REG: 'E', SUBAPLIC_REG: 'R', APLIC_TRANS: 'E', APLIC_PED: 'E' });
		expect(() => regras.normalizar(base({ aplicacao: { vendedores: { tipo: 'E', itens: [] } } }))).toThrow('Vendedores e indicações');
	});

	test('clientes e produtos condicionais; fora delas tudo zerado', () => {
		const tipos = Array(10).fill(false);
		tipos[8] = true;
		const n = regras.normalizar(base({ aplicacao: {
			clientes: { tipo: 'C', condicional: { dominio: 'I', pessoa: 'J', consumidor_final: 'S', atividade: 'R' } },
			produtos: { tipo: 'C', condicional: { grupo: 2, marca: 7, tipos } },
		} }));
		expect(n.colunas).toMatchObject({ DOMINIO: 'I', PESSOA: 'J', CONSUM_FINAL: 'S', ATIV_EMPR: 'R', GRUPO: 2, MARCA: 7, TIPO_PROD: 'NNNNNNNNSN' });
		expect(() => regras.normalizar(base({ aplicacao: { produtos: { tipo: 'C', condicional: {} } } }))).toThrow('tipo de produto');
		expect(regras.normalizar(base({ aplicacao: { clientes: { tipo: 'G', condicional: { dominio: 'I' } } } })).colunas.DOMINIO).toBe('*');
	});

	test('validade: datas válidas, final depois da inicial; desligada grava zero', () => {
		expect(regras.normalizar(base({ condicoes: { data: 'S', data_inicial: '01/02/2026', data_final: '2026-03-31' } })).colunas)
			.toMatchObject({ DATA: 'S', DATA_INICIAL: '2026-02-01 00:00:00', DATA_FINAL: '2026-03-31 00:00:00' });
		expect(() => regras.normalizar(base({ condicoes: { data: 'S' } }))).toThrow('data inicial e/ou a final');
		expect(() => regras.normalizar(base({ condicoes: { data: 'S', data_inicial: '2026-03-01', data_final: '2026-02-01' } }))).toThrow('posterior');
		expect(regras.normalizar(base({ condicoes: { data: 'N', data_inicial: '2026-03-01' } })).colunas.DATA_INICIAL).toBe(regras.DATA_VAZIA);
	});

	test('faixa de valores', () => {
		expect(regras.normalizar(base({ condicoes: { valor: 'S', valor_inicial: '1.000,50' } })).colunas).toMatchObject({ VALOR: 'S', VALOR_INICIAL: 1000.5, VALOR_FINAL: 0 });
		expect(() => regras.normalizar(base({ condicoes: { valor: 'S' } }))).toThrow('valor inicial e/ou o final');
		expect(() => regras.normalizar(base({ condicoes: { valor: 'S', valor_inicial: 50, valor_final: 10 } }))).toThrow('maior ou igual');
	});
});

describe('conflito', () => {
	const exc = (extra = {}) => regras.normalizar(base(extra));
	const gravada = (r, colunas = {}) => ({ colunas: { ...r.colunas, VALOR_INICIAL: '0.00', VALOR_FINAL: '0.00', DATA_INICIAL: null, DATA_FINAL: null, ...colunas }, itens: r.itens });

	test('gerais iguais conflitam (o banco devolve data zerada como null e decimal como texto)', () => {
		expect(regras.conflito(exc(), gravada(exc()))).toEqual(['as mesmas condições de aplicação']);
	});

	test('inativa não conflita; etapa ou condição diferente também não', () => {
		expect(regras.conflito(exc({ ativo: 'N' }), gravada(exc()))).toEqual([]);
		expect(regras.conflito(exc(), gravada(exc(), { ATIVO: 'N' }))).toEqual([]);
		expect(regras.conflito(exc({ etapas: { orcamento_inicio: 'S' } }), gravada(exc()))).toEqual([]);
		const comValor = exc({ condicoes: { valor: 'S', valor_final: 500 } });
		expect(regras.conflito(comValor, gravada(exc()))).toEqual([]);
		expect(regras.conflito(comValor, { colunas: { ...comValor.colunas, VALOR_FINAL: '500.00' }, itens: [] })).toEqual(['as mesmas condições de aplicação']);
	});

	test('específicas: precisa haver item em comum em cada lista', () => {
		const a = exc({ aplicacao: { clientes: { tipo: 'E', lista: 'C', itens: [1, 2] }, pagamentos: { tipo: 'E', itens: [9] } } });
		const b = (cli, pg) => gravada(exc({ aplicacao: { clientes: { tipo: 'E', lista: 'C', itens: cli }, pagamentos: { tipo: 'E', itens: pg } } }));
		expect(regras.conflito(a, b([2], [9]))).toEqual(['Clientes, regiões e subregiões', 'Formas de pagamento']);
		expect(regras.conflito(a, b([3], [9]))).toEqual([]);
		expect(regras.conflito(a, b([2], [8]))).toEqual([]);
	});

	test('condicional de clientes: filtros diferentes não conflitam', () => {
		const c = (dominio) => exc({ aplicacao: { clientes: { tipo: 'C', condicional: { dominio } } } });
		expect(regras.conflito(c('I'), gravada(c('E')))).toEqual([]);
		expect(regras.conflito(c('I'), gravada(c('I')))).toEqual(['as mesmas condições de aplicação']);
	});
});

describe('prioridade e catálogo', () => {
	test('prioridade pelas cores do desktop', () => {
		expect(regras.prioridade({ APLIC_PROD: 'E', APLIC_SERV: 'G' })).toBe(1);
		expect(regras.prioridade({ APLIC_PROD: 'G', APLIC_SERV: 'E' })).toBe(1);
		expect(regras.prioridade({ APLIC_PROD: 'C', APLIC_SERV: 'G' })).toBe(2);
		expect(regras.prioridade({ APLIC_PROD: 'G', APLIC_SERV: 'G' })).toBe(3);
	});

	test('colunas padrão e as 8 etapas no filtro', () => {
		const c = catalogo.colunas();
		expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['prioridade', 'codigo', 'descricao', 'etapas', 'clientes', 'produtos', 'servicos', 'outras', 'condicoes']);
		expect(Object.keys(catalogo.campos()).filter((k) => k.startsWith('etapa_')).length).toBe(8);
	});

	test('filtro avançado: cliente na lista ou geral, validade', () => {
		const sql = (itens) => compilar({ op: 'E', itens }, catalogo.campos(), { permitido: () => true }).sql;
		expect(sql([{ campo: 'cliente', operador: 'em', valor: ['10'] }])).toContain("r.APLIC_REG <> 'E'");
		expect(sql([{ campo: 'situacao_validade', operador: 'em', valor: ['E'] }])).toContain('CURDATE()');
	});

	test('atalhos usam só campos do catálogo', () => {
		const campos = catalogo.campos();
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeDefined()));
	});
});
