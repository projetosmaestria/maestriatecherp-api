/*
 * Testes das regras de CFOP (services/geral/regra_cfop), sem banco: normalização do que a tela manda (CFOP, sentido,
 * condições, produtos geral/condicional/específica, serviços), CFOPs gerados, regra repetida, prioridades, busca pelo
 * CFOP de 4 dígitos, textos, catálogo da grid/filtro avançado e o log. O fluxo gravado foi testado no banco real com
 * regras TESTE.
 * Rodar: npx jest test/geral/regra_cfop
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/regra_cfop/regras');
const catalogo = require('../../services/geral/regra_cfop/catalogo');
const consulta = require('../../services/geral/regra_cfop/consulta');
const { paraLog } = require('../../controllers/geral/regra_cfop');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ cfop: '102', descricao: 'VENDA DE MERCADORIA', ent_sai: 'S', ...extra });
const normalizar = (d) => regras.normalizar(d);

describe('normalizar', () => {
	test('padrões do desktop: tudo indiferente, produtos gerais, serviços não, ativa e no inventário', () => {
		const n = normalizar(base());
		expect(n.colunas).toEqual({
			CFOP: '102', DESCRICAO: 'VENDA DE MERCADORIA', APLICACAO: null, ENT_SAI: 'S', SUBST_TRIBUT: '*', DOMINIO: '*', ATIV_EMIT: '*', ATIV_DEST: '*',
			CONTRIB: '*', SUFR_DEST: '*', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0,
			TIPO_PROD: 'NNNNNNNNNN', APLIC_SERV: 'N', SUBAPLIC_SERV: 'S', CONSID_INVENT: 'S', ATIVO: 'S',
		});
		expect(n.itens).toEqual([]);
	});

	test('CFOP: 3 dígitos, aceita o de 4 ("5.102") e recusa vazio, zero ou longo', () => {
		expect(normalizar(base({ cfop: '5.102' })).colunas.CFOP).toBe('102');
		expect(normalizar(base({ cfop: 949 })).colunas.CFOP).toBe('949');
		expect(normalizar(base({ cfop: '1' })).colunas.CFOP).toBe('001');
		expect(() => normalizar(base({ cfop: '' }))).toThrow('Informe o CFOP');
		expect(() => normalizar(base({ cfop: '000' }))).toThrow('Informe o CFOP');
		expect(() => normalizar(base({ cfop: '51020' }))).toThrow('Informe o CFOP');
	});

	test('descrição e sentido obrigatórios; valores fora dos domínios recusados', () => {
		expect(() => normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => normalizar(base({ ent_sai: '' }))).toThrow('entrada ou de saída');
		expect(() => normalizar(base({ operacao: { dominio: 'X' } }))).toThrow('Domínio: valor inválido');
		expect(() => normalizar(base({ emitente: { atividade: 'Z' } }))).toThrow('Tipo de empresa do emitente');
		expect(normalizar(base({ destinatario: { atividade: 'r', contribuinte: 'S', suframa: 'N' } })).colunas).toMatchObject({ ATIV_DEST: 'R', CONTRIB: 'S', SUFR_DEST: 'N' });
	});

	test('produtos condicional: filtros, tipos e o fornecedor; zera tudo fora da condicional', () => {
		const tipos = [false, true, false, false, false, false, false, false, true, false];
		const c = normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 3, subgrupo: 2, marca: 7, classificacao_fiscal: 9, fornecedor: 11, tipos } } })).colunas;
		expect(c).toMatchObject({ APLIC_PROD: 'C', GRUPO: 3, SUBGRUPO: 2, MARCA: 7, CLASS_FISCAL: 9, FORNECEDOR: 11, TIPO_PROD: 'NSNNNNNNSN' });
		const g = normalizar(base({ produtos: { tipo: 'G', condicional: { grupo: 3, tipos } } })).colunas;
		expect(g).toMatchObject({ GRUPO: 0, FORNECEDOR: 0, TIPO_PROD: 'NNNNNNNNNN' });
		expect(() => normalizar(base({ produtos: { tipo: 'C', condicional: {} } }))).toThrow('ao menos um tipo de produto');
		expect(() => normalizar(base({ produtos: { tipo: 'C', condicional: { subgrupo: 2, tipos } } }))).toThrow('grupo do subgrupo');
	});

	test('listas específicas: itens sem repetir; fora da específica a lista volta para Produtos/Serviços', () => {
		const n = normalizar(base({
			produtos: { tipo: 'E', lista: 'C', itens: [{ codigo: 5 }, { codigo: 5 }, 8, { codigo: 0 }] },
			servicos: { tipo: 'E', lista: 'G', itens: [{ codigo: 2 }] },
		}));
		expect(n.colunas).toMatchObject({ APLIC_PROD: 'E', SUBAPLIC_PROD: 'C', APLIC_SERV: 'E', SUBAPLIC_SERV: 'G' });
		expect(n.itens).toEqual([{ tipo: 'P', codigo: 5 }, { tipo: 'P', codigo: 8 }, { tipo: 'S', codigo: 2 }]);
		const fora = normalizar(base({ produtos: { tipo: 'N', lista: 'C', itens: [{ codigo: 5 }] }, servicos: { tipo: 'G', lista: 'G' } }));
		expect(fora.colunas).toMatchObject({ APLIC_PROD: 'N', SUBAPLIC_PROD: 'P', APLIC_SERV: 'G', SUBAPLIC_SERV: 'S' });
		expect(fora.itens).toEqual([]);
		expect(() => normalizar(base({ produtos: { tipo: 'E', lista: 'P' } }))).toThrow('Produtos: inclua ao menos um item em produtos');
		expect(() => normalizar(base({ servicos: { tipo: 'E', lista: 'G' } }))).toThrow('grupos de serviços');
	});

	test('inativa, fora do inventário e o texto da aplicação', () => {
		const c = normalizar(base({ ativo: 'N', inventario: 'N', aplicacao: '  Classifica-se neste código...  ' })).colunas;
		expect(c).toMatchObject({ ATIVO: 'N', CONSID_INVENT: 'N', APLICACAO: 'Classifica-se neste código...' });
	});
});

describe('CFOP, repetição e prioridades', () => {
	test('CFOPs gerados pelo sentido e pelo domínio', () => {
		expect(regras.cfopsGerados('S', '*', '102').map((x) => x.cfop)).toEqual(['5.102', '6.102', '7.102']);
		expect(regras.cfopsGerados('E', 'I', '202').map((x) => x.cfop)).toEqual(['2.202']);
		expect(regras.cfopsGerados('X', '*', '102')).toEqual([]);
	});

	test('repetida: mesmo CFOP no mesmo sentido (as condições não importam, como no desktop)', () => {
		expect(regras.mesmoCfop({ CFOP: '102', ENT_SAI: 'S' }, { CFOP: '102 ', ENT_SAI: 'S' })).toBe(true);
		expect(regras.mesmoCfop({ CFOP: '102', ENT_SAI: 'S' }, { CFOP: '102', ENT_SAI: 'E' })).toBe(false);
	});

	test('prioridades da grid do desktop', () => {
		expect(['E', 'C', 'G', 'N'].map((a) => regras.prioridadeProduto({ APLIC_PROD: a }))).toEqual([1, 2, 3, 4]);
		expect(['E', 'G', 'N'].map((a) => regras.prioridadeServico({ APLIC_SERV: a }))).toEqual([1, 2, 3]);
	});

	test('busca: "5102"/"5.102" acha a regra de saída 102 estadual ou indiferente; número também no código', () => {
		const c = consulta.condicoes({ texto: '5.102' });
		expect(c.where).toContain("r.DOMINIO IN ('*', :cd0)");
		expect(c.repl).toMatchObject({ cs0: '102', ce0: 'S', cd0: 'E' });
		expect(c.repl).not.toHaveProperty('n0');
		expect(consulta.condicoes({ texto: '2949' }).repl).toMatchObject({ cs0: '949', ce0: 'E', cd0: 'I', n0: 2949 });
		expect(consulta.condicoes({ texto: '4102' }).repl.cs0).toBeUndefined();
		expect(consulta.condicoes({ ent_sai: 's' }).repl.entSai).toBe('S');
	});
});

describe('textos, catálogo e log', () => {
	test('textos da grid', () => {
		const c = normalizar(base({ operacao: { dominio: 'I', substituicao: 'S' }, destinatario: { contribuinte: 'N' }, produtos: { tipo: 'E', lista: 'G', itens: [1, 2] } })).colunas;
		const tx = consulta.textos(c, { prod: 2, trans: 1 });
		expect(tx.cfop).toEqual({ sufixo: '102', ent_sai: 'S', rotulo: 'Saída', gerados: ['6.102'] });
		expect(tx.condicoes).toBe('interestadual · com ST · não contribuinte');
		expect(tx.produtos).toEqual({ tipo: 'E', texto: '2 itens em grupos de produtos' });
		expect(tx.servicos).toEqual({ tipo: 'N', texto: 'Não se aplica' });
		expect(tx.transacoes).toEqual({ tipo: 'E', texto: '1 transação' });
	});

	test('colunas padrão e filtros prontos compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['prioridade', 'codigo', 'cfop', 'descricao', 'condicoes', 'produtos', 'servicos', 'transacoes']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
		const lista = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'grupo', operador: 'em', valor: ['4'] }] }), catalogo.campos(), { permitido: () => true });
		expect(lista.sql).toContain("i.PROD_SERV = 'P'");
	});

	test('log: uma linha por parte', () => {
		const c = normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 3, tipos: [true] } } })).colunas;
		const r = {
			codigo: 9, cfop: '102', descricao: 'VENDA', aplicacao: '', ent_sai: 'S', ativo: 'S', inventario: 'S',
			produtos: { tipo: 'C', lista: 'P', itens: [], condicional: { grupo: 3, subgrupo: 0, marca: 0, classificacao_fiscal: 0, fornecedor: 0, tipos: [true], nomes: { grupo: 'FERRAGENS' } } },
			servicos: { tipo: 'N', lista: 'S', itens: [] }, textos: consulta.textos(c),
		};
		const l = paraLog(r);
		expect(l.cfop).toBe('Saída 102 (5.102, 6.102, 7.102)');
		expect(l.produtos).toBe('Condicional: grupo 3 - FERRAGENS; tipos: Consumível');
		expect(l.servicos).toBe('Não se aplica');
		expect(l.situacao).toBe('Ativa; considerada no inventário');
	});
});
