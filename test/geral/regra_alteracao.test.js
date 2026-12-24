/*
 * Alteração segura das regras de imposto (services/geral/regra_alteracao), sem banco: vigência, comprovante da
 * simulação, aprovação, aviso e comparação das notas. O fluxo gravado (programar, aplicar, conflito com o desktop,
 * aprovar, recusar, cancelar) foi testado no banco demo.
 * Rodar: npx jest test/geral/regra_alteracao
 */
const regras = require('../../services/geral/regra_alteracao/regras');

beforeAll(() => { process.env.SECRET = 'segredo'; });

describe('vigência', () => {
	const dia = '2026-12-24';
	test('vazia ou de hoje vale na hora; futura fica programada', () => {
		for (const v of ['', null, undefined, dia]) expect(regras.vigencia(v, dia)).toEqual({ inicio: dia, futura: false });
		expect(regras.vigencia('2027-01-01', dia)).toEqual({ inicio: '2027-01-01', futura: true });
	});
	test.each([['2026-12-23', /passada/], ['2026-02-30', /válida/], ['01/01/2027', /válida/], ['2029-01-01', /dois anos/]])('%s é recusada', (v, msg) => expect(regras.vigencia(v, dia).erro).toMatch(msg));
	test('hoje segue o horário de Brasília', () => {
		expect(regras.hoje(new Date('2027-01-01T02:59:00Z'))).toBe('2026-12-31');
		expect(regras.hoje(new Date('2027-01-01T03:01:00Z'))).toBe('2027-01-01');
	});
});

describe('comprovante da simulação', () => {
	const base = { usuario: 18, banco: 'demo', imposto: 'PIS_COFINS', codigo: 14, dados: { colunas: { ALIQ_PIS: 1.65, DESCRICAO: 'x' }, ufs: ['*'] } };
	const agora = 1798000000000;
	test('vale para a mesma regra, em qualquer ordem dos campos, por duas horas', () => {
		const c = regras.comprovante(base, agora);
		expect(regras.comprovanteValido(c, { ...base, dados: { ufs: ['*'], colunas: { DESCRICAO: 'x', ALIQ_PIS: 1.65 } } }, agora + 7199000)).toBe(true);
		expect(regras.comprovanteValido(c, base, agora + 7201000)).toBe(false);
	});
	test.each([
		['outro usuário', { usuario: 19 }], ['outra empresa', { banco: 'outra' }], ['outro imposto', { imposto: 'ICMS' }], ['outra regra', { codigo: 15 }],
		['regra nova', { codigo: 0 }], ['outro valor', { dados: { colunas: { ALIQ_PIS: 1.66, DESCRICAO: 'x' }, ufs: ['*'] } }],
	])('não vale para %s', (_, muda) => expect(regras.comprovanteValido(regras.comprovante(base, agora), { ...base, ...muda }, agora)).toBe(false));
	test('validade trocada, texto qualquer ou vazio não passam', () => {
		const c = regras.comprovante(base, agora);
		expect(regras.comprovanteValido(c.replace(/^\d+/, String(agora + 9e9)), base, agora)).toBe(false);
		for (const t of ['', null, 'x', {}, `${agora}.abc`]) expect(regras.comprovanteValido(t, base, agora)).toBe(false);
	});
	test('sem SECRET não assina', () => {
		delete process.env.SECRET;
		expect(() => regras.comprovante(base, agora)).toThrow('SECRET');
		process.env.SECRET = 'segredo';
	});
});

describe('quem altera, aprovação e aviso', () => {
	test('perfil: o contador nunca é supervisor', () => {
		expect(regras.perfil({ contador: true, supervisor: 'S', restrito: true })).toBe('CONTADOR');
		expect(regras.perfil({ supervisor: 'S' })).toBe('SUPERVISOR');
		expect(regras.perfil({ restrito: true, supervisor: 'N' })).toBe('SUPERVISOR');
		expect(regras.perfil({ supervisor: 'N' })).toBe('INTERNO');
	});
	test.each([
		['NAO_EXIGIR', [false, false, false]], ['CONTADOR', [false, true, false]], ['TODOS', [false, true, true]], [undefined, [false, false, false]],
	])('aprovação %s', (p, esperado) => expect(['SUPERVISOR', 'CONTADOR', 'INTERNO'].map((q) => regras.exigeAprovacao(p, q))).toEqual(esperado));
	test.each([
		['CONTADOR', [false, true, false]], ['TODOS', [true, true, true]], ['NENHUM', [false, false, false]], [undefined, [false, true, false]],
	])('aviso %s', (p, esperado) => expect(['SUPERVISOR', 'CONTADOR', 'INTERNO'].map((q) => regras.deveAvisar(p, q))).toEqual(esperado));
});

test('mesma regra: ignora a data da gravação e o sincronismo, e só eles', () => {
	const r = (c, itens = []) => ({ colunas: { ALIQ_PIS: '1.65', DATA_REGRA: 'a', SINCRONIZADO: 'S', ...c }, itens });
	expect(regras.mesmaRegra(r(), r({ DATA_REGRA: 'b', DATA_RECADASTRO: 'c', SINCRONIZADO: 'N' }))).toBe(true);
	expect(regras.mesmaRegra(r(), r({ ALIQ_PIS: '1.66' }))).toBe(false);
	expect(regras.mesmaRegra(r(), r({}, [{ COD_ITEM: 1 }]))).toBe(false);
	expect(regras.mesmaRegra(null, r())).toBe(false);
});

describe('comparação das notas', () => {
	const calculo = (pis, cst = '01', regra = 1) => ({
		resultado: { produtos: { totais: { icms: 18, pis: { valor: pis }, cofins: 7.6 } }, servicos: { totais: { iss: 2, pis: 0.1 } }, total: { total: 100 } },
		previsto: { produtos: [{ item: 1, colunas: { CST_PIS: cst, REGRA_COFINS: regra }, tributos: {} }], servicos: [] },
	});
	test('soma produtos e serviços e mostra só o que mudou', () => {
		const r = regras.compararNota(calculo(1.65), calculo(2.65));
		expect(r).toMatchObject({ mudou: true, so_dados: false, diferencas: { pis: 1 } });
		expect(r.antes).toMatchObject({ icms: 18, pis: 1.75, cofins: 7.6, iss: 2, total: 100 });
	});
	test('só o CST mudou: conta como mudança de dados', () => expect(regras.compararNota(calculo(1.65), calculo(1.65, '06'))).toMatchObject({ mudou: true, so_dados: true, diferencas: {} }));
	test('só o código da regra mudou: nada muda para o usuário', () => expect(regras.compararNota(calculo(1.65), calculo(1.65, '01', 9)).mudou).toBe(false));
	test('regra de CFOP: mostra as trocas de CFOP dos itens, sem repetir, mesmo com o CFOP gravado na nota', () => {
		const comCfop = (...lista) => {
			const c = calculo(1.65);
			c.resultado.produtos.itens = lista.map((cfopFormatado) => ({ regras: { cfop: { cfopFormatado } } }));
			return c;
		};
		const r = regras.compararNota(comCfop('5.102', '5.102', '5.405', ''), comCfop('5.108', '5.108', '5.405', '5.108'));
		expect(r).toMatchObject({ mudou: true, so_dados: true, diferencas: {}, cfops: [{ antes: '5.102', depois: '5.108' }, { antes: '', depois: '5.108' }] });
		expect(regras.compararNota(comCfop('5.102'), comCfop('5.102'))).toMatchObject({ mudou: false, cfops: [] });
	});
	test('totais: só os impostos com valor, com a diferença arredondada', () => {
		const n = regras.compararNota(calculo(0.1), calculo(0.3));
		const t = regras.totalizar([n, n]);
		expect(t.map((x) => x.imposto)).toEqual(['icms', 'pis', 'cofins', 'iss', 'total']);
		expect(t.find((x) => x.imposto === 'pis')).toEqual({ imposto: 'pis', rotulo: 'PIS', antes: 0.4, depois: 0.8, diferenca: 0.4 });
	});
});

describe('regras de imposto ligadas ao fluxo', () => {
	const { DEFINICOES, definicao } = require('../../services/geral/regra_alteracao/impostos');
	test.each(Object.keys(DEFINICOES))('%s tem tudo o que o fluxo usa', (imposto) => {
		const d = definicao(imposto);
		for (const f of ['normalizar', 'bruta', 'gravar', 'paraLog', ...(d.porEmpresa ? ['visivel'] : [])]) expect(typeof d[f]).toBe('function');
		expect(d.log).toMatchObject({ tabela: (d.tabelas.publico || d.tabelas.principal)[0], rotulos: expect.any(Object) });
		expect(d.alcance).toBeTruthy();
		expect(d.paraLog(null)).toBeNull();
	});
	// Regra vazia é recusada antes de ir ao banco, como erro de negócio (a de IBS/CBS lê o banco: regra_alteracao_empresas.test.js)
	test.each(Object.keys(DEFINICOES).filter((x) => x !== 'IBS_CBS'))('%s recusa a regra vazia com 422', async (imposto) => {
		await expect((async () => definicao(imposto).normalizar({}, { codigo: 0, filiais: null }))()).rejects.toMatchObject({ status: 422 });
	});
	test('imposto desconhecido não existe', () => { for (const x of ['', 'constructor', 'XYZ', null]) expect(definicao(x)).toBeNull(); });
});

describe('texto da regra de ISS (log, avisos e alterações programadas)', () => {
	const { paraLog } = require('../../services/geral/regra_alteracao/impostos').definicao('ISS');
	test('códigos viram texto, e o tipo de aplicação só aparece na específica', () => {
		const regra = { codigo: 1, descricao: 'ISS SC', tipo_trans: 'V', uf_emit: '*', regime_emit: 'N', sufr_emit: '*', ativ_emit: 'P', uf_dest: 'SC', consum_final: 'S', contrib: '*', sufr_dest: '*', ativ_dest: '*',
			aplic_serv: 'G', subaplic_serv: 'S', aplicacao_cidade: 'GERAL', aliq_issqn: '3.00', reter_issqn: 'S', resp_retencao_iss: 'T', situacao_iss_londrina: 'TP', item_lista_servico: 0, itens: [], cidades: [] };
		expect(paraLog(regra)).toMatchObject({ tipo_trans: 'Venda', uf_emit: '(Indiferente)', regime_emit: 'Normal', ativ_emit: 'Prestadora de serviços', uf_dest: 'SC', consum_final: 'Sim',
			aplic_serv: 'Geral', subaplic_serv: '', aplicacao_cidade: 'Geral', aliq_issqn: '3,00%', resp_retencao_iss: 'Tomador', situacao_iss_londrina: 'Tributada no prestador' });
		expect(paraLog({ ...regra, aplic_serv: 'E', subaplic_serv: 'F' })).toMatchObject({ aplic_serv: 'Específica', subaplic_serv: 'Filiais' });
	});
});
