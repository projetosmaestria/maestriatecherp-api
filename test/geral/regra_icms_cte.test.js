/*
 * Testes das regras de ICMS do CT-e (services/geral/regra_icms_cte), sem banco: normalização do que a tela manda (CST,
 * alíquota, incidência, benefício, contribuinte, UFs), conflito entre regras, textos, catálogo da grid/filtro avançado
 * e o log. O fluxo gravado foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_icms_cte
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/regra_icms_cte/regras');
const tabelas = require('../../services/geral/regra_icms_cte/tabelas');
const catalogo = require('../../services/geral/regra_icms_cte/catalogo');
const consulta = require('../../services/geral/regra_icms_cte/consulta');
const { paraLog } = require('../../controllers/geral/regra_icms_cte');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'FRETE INTERESTADUAL 12%', cst: '00', aliquota: '12', ufs_origem: ['PR'], ufs_destino: ['SC', 'SP'], ...extra });
const normalizar = (d) => regras.normalizar(d);
const regra = (extra) => normalizar(base(extra));

describe('normalizar', () => {
	test('padrões do desktop: todas as empresas, incidência 100, contribuinte indiferente', () => {
		expect(normalizar(base())).toEqual({
			colunas: { DESCRICAO: 'FRETE INTERESTADUAL 12%', EMPRESA_ID: 0, CST: '00', ALIQUOTA_ICMS: 12, INCIDENCIA_ICMS: 100, CODIGO_BENEFICIO_FISCAL: null, DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE' },
			ufsOrigem: ['PR'], ufsDestino: ['SC', 'SP'],
		});
		expect(normalizar(base({ cst: '' })).colunas.CST).toBe('SIMPLES NACIONAL');
	});

	test('descrição, UFs (ao menos uma de cada) e CST conferidos (o desktop só conferia a empresa)', () => {
		expect(() => normalizar(base({ descricao: '' }))).toThrow('Informe a descrição');
		expect(() => normalizar(base({ ufs_destino: [] }))).toThrow('UF de fim da prestação: marque ao menos uma UF');
		expect(() => normalizar(base({ ufs_origem: ['XX'] }))).toThrow('UF inválida');
		expect(() => normalizar(base({ cst: '02' }))).toThrow('CST inválido');
	});

	test('percentuais de 0 a 100, com vírgula; benefício até 10 caracteres em maiúsculas', () => {
		expect(normalizar(base({ aliquota: '17,5', incidencia: '41,18' })).colunas).toMatchObject({ ALIQUOTA_ICMS: 17.5, INCIDENCIA_ICMS: 41.18 });
		expect(() => normalizar(base({ aliquota: 101 }))).toThrow('Alíquota do ICMS');
		expect(() => normalizar(base({ incidencia: -1 }))).toThrow('Incidência do ICMS');
		expect(normalizar(base({ codigo_beneficio_fiscal: ' pr800001 ' })).colunas.CODIGO_BENEFICIO_FISCAL).toBe('PR800001');
		expect(() => normalizar(base({ codigo_beneficio_fiscal: 'PR8000010001' }))).toThrow('benefício fiscal');
	});

	test('UFs na ordem da tabela (EX entre ES e GO), sem repetir; contribuinte S/N', () => {
		const n = normalizar(base({ ufs_origem: ['sp', 'EX', 'AC', 'SP'], destinatario_contribuinte: 's' }));
		expect(n.ufsOrigem).toEqual(['AC', 'EX', 'SP']);
		expect(n.colunas.DESTINATARIO_CONTRIBUINTE).toBe('S');
		expect(() => normalizar(base({ destinatario_contribuinte: 'X' }))).toThrow('Destinatário contribuinte');
	});
});

describe('conflito', () => {
	test('mesma empresa e algum par de UFs em comum: conflito, com os pares', () => {
		expect(regras.conflito(regra(), regra({ ufs_destino: ['SP', 'RJ'] }))).toEqual(['PR→SP']);
		expect(regras.conflito(regra(), regra({ ufs_destino: ['RJ'] }))).toEqual([]);
		expect(regras.conflito(regra(), regra({ empresa: 2 }))).toEqual([]);
	});

	test('"indiferente" cruza com sim e não; sim × não não conflita', () => {
		expect(regras.conflito(regra(), regra({ destinatario_contribuinte: 'S' }))).toEqual(['PR→SC', 'PR→SP']);
		expect(regras.conflito(regra({ destinatario_contribuinte: 'N' }), regra({ destinatario_contribuinte: 'S' }))).toEqual([]);
	});
});

describe('textos, catálogo e log', () => {
	test('CST com o rótulo do desktop; UFs resumidas', () => {
		expect(tabelas.rotuloCst('00')).toBe('00 / Tributada integralmente');
		expect(tabelas.rotuloCst('SIMPLES NACIONAL')).toBe('Simples Nacional');
		expect(consulta.resumoUfs(tabelas.UFS)).toBe('Todas');
		expect(consulta.resumoUfs(tabelas.UFS.filter((u) => u !== 'EX'))).toBe('Todas menos EX');
		expect(consulta.resumoUfs([])).toBe('Nenhuma');
	});

	test('textos da grid: ICMS com a base reduzida, empresa e uso', () => {
		const c = regra({ incidencia: 80, empresa: 1 }).colunas;
		const tx = consulta.textos(c, { origem: ['PR'], destino: ['SC'], empresa: 'MATRIZ', usos: 2162 });
		expect(tx.icms).toEqual({ cst: '00', rotulo: '00 / Tributada integralmente', texto: '12,00% sobre 80,00% da base' });
		expect(tx.empresa).toBe('1 - MATRIZ');
		expect(tx.uso).toEqual({ qtd: 2162, texto: '2.162 conhecimentos' });
		expect(consulta.textos(c, {}).prestacao.semUf).toBe(true);
	});

	test('busca por UF de 2 letras; ordem padrão como o desktop (mais novas primeiro)', () => {
		const q = consulta.condicoes({ texto: 'pr 12' });
		expect(q.repl).toMatchObject({ u0: 'PR', n1: 12 });
		expect(q.where).toContain('regra_icms_cte_uf_origem');
	});

	test('colunas padrão e filtros prontos compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['codigo', 'descricao', 'icms', 'prestacao', 'contribuinte', 'empresa', 'uso']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
		expect(compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'uf_destino', operador: 'em', valor: ['SC'] }] }), catalogo.campos(), { permitido: () => true }).sql).toContain('regra_icms_cte_uf_destino');
	});

	test('log: uma linha por parte', () => {
		const n = regra({ codigo_beneficio_fiscal: 'PR800001' });
		const r = {
			codigo: 1, descricao: 'FRETE', codigo_beneficio_fiscal: 'PR800001', ufs_origem: n.ufsOrigem, ufs_destino: n.ufsDestino,
			textos: consulta.textos(n.colunas, { origem: n.ufsOrigem, destino: n.ufsDestino }),
		};
		expect(paraLog(r)).toEqual({
			descricao: 'FRETE', empresa: 'Todas', icms: '00 / Tributada integralmente; 12,00%', beneficio: 'PR800001', origem: 'PR', destino: 'SC, SP', contribuinte: '(Indiferente)',
		});
	});
});
