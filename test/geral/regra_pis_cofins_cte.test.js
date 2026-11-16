/*
 * Testes das regras de PIS/COFINS do CT-e (services/geral/regra_pis_cofins_cte), sem banco: normalização do que a tela
 * manda (alíquotas, condições pelo valor, UFs), conflito entre regras, textos, catálogo da grid/filtro avançado e o log.
 * O fluxo gravado foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_pis_cofins_cte
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/regra_pis_cofins_cte/regras');
const tabelas = require('../../services/geral/regra_pis_cofins_cte/tabelas');
const catalogo = require('../../services/geral/regra_pis_cofins_cte/catalogo');
const consulta = require('../../services/geral/regra_pis_cofins_cte/consulta');
const { paraLog } = require('../../controllers/geral/regra_pis_cofins_cte');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'REGRA GERAL', aliquota_pis: '0,65', aliquota_cofins: '3', ufs_destino: tabelas.UFS, ...extra });
const normalizar = (d) => regras.normalizar(d);

describe('normalizar', () => {
	test('padrões do desktop: tudo indiferente, todas as empresas', () => {
		const n = normalizar(base());
		expect(n.colunas).toEqual({
			DESCRICAO: 'REGRA GERAL', EMPRESA_EMITENTE_ID: 0, ALIQUOTA_PIS: 0.65, ALIQUOTA_COFINS: 3,
			ORIGEM_EMITENTE: 'INDIFERENTE', REGIME_TRIBUTARIO_EMITENTE: 'INDIFERENTE', TIPO_EMPRESA_EMITENTE: 'INDIFERENTE', ORIGEM_DESTINO: 'INDIFERENTE',
			PESSOA_DESTINO: 'INDIFERENTE', CONSUMIDOR_FINAL_DESTINO: 'INDIFERENTE', SUFRAMA_DESTINO: 'INDIFERENTE', TIPO_EMPRESA_DESTINO: 'INDIFERENTE',
			REGIME_TRIBUTARIO_DESTINO: 'INDIFERENTE',
		});
		expect(n.ufsDestino).toHaveLength(28);
	});

	test('consumidor final e SUFRAMA gravados pelo valor (o desktop os invertia ao reabrir)', () => {
		const c = normalizar(base({ destinatario: { consumidor_final: 'S', suframa: 'N', pessoa: 'fisica', regime: 'SIMPLES' }, emitente: { atividade: 'PRESTADOR_SERVICOS' } })).colunas;
		expect(c).toMatchObject({ CONSUMIDOR_FINAL_DESTINO: 'S', SUFRAMA_DESTINO: 'N', PESSOA_DESTINO: 'FISICA', REGIME_TRIBUTARIO_DESTINO: 'SIMPLES', TIPO_EMPRESA_EMITENTE: 'PRESTADOR_SERVICOS' });
	});

	test('descrição, UF de fim, alíquotas e valores dos domínios conferidos', () => {
		expect(() => normalizar(base({ descricao: '' }))).toThrow('Informe a descrição');
		expect(() => normalizar(base({ ufs_destino: [] }))).toThrow('ao menos uma UF de fim');
		expect(() => normalizar(base({ ufs_destino: ['XX'] }))).toThrow('UF de fim da prestação inválida');
		expect(() => normalizar(base({ aliquota_cofins: 101 }))).toThrow('Alíquota da COFINS');
		expect(() => normalizar(base({ emitente: { regime: 'S' } }))).toThrow('Regime do emitente: valor inválido');
		expect(normalizar(base({ aliquota_pis: 0, aliquota_cofins: 0 })).colunas.ALIQUOTA_PIS).toBe(0);
	});
});

describe('conflito', () => {
	const r = (extra) => normalizar(base(extra));
	test('condições que se cruzam e UF em comum: conflito (o CT-e não prefere a mais específica)', () => {
		expect(regras.conflito(r({ ufs_destino: ['PR', 'SC'] }), r({ ufs_destino: ['SC'], destinatario: { pessoa: 'FISICA' } }))).toEqual(['SC']);
		expect(regras.conflito(r({ ufs_destino: ['PR'] }), r({ ufs_destino: ['SC'] }))).toEqual([]);
	});

	test('condição diferente (sem indiferente) ou outra empresa: sem conflito', () => {
		expect(regras.conflito(r({ destinatario: { pessoa: 'FISICA' } }), r({ destinatario: { pessoa: 'JURIDICA' } }))).toEqual([]);
		expect(regras.conflito(r(), r({ empresa: 1 }))).toEqual([]);
	});
});

describe('textos, catálogo e log', () => {
	test('textos da grid', () => {
		const n = normalizar(base({ empresa: 1, destinatario: { consumidor_final: 'S', pessoa: 'FISICA' }, emitente: { regime: 'NORMAL' } }));
		const tx = consulta.textos(n.colunas, { ufs: n.ufsDestino, empresa: 'MATRIZ', usos: 114 });
		expect(tx.aliquotas.texto).toBe('PIS 0,65% · COFINS 3,00%');
		expect(tx.condicoes).toBe('emitente: normal · destinatário: física, consumidor final: sim');
		expect(tx).toMatchObject({ ufs: 'Todas', empresa: '1 - MATRIZ', uso: { qtd: 114, texto: '114 conhecimentos' } });
		expect(consulta.resumoUfs(['PR'])).toBe('PR');
	});

	test('busca por UF de fim e por código', () => {
		const q = consulta.condicoes({ texto: 'sc 3' });
		expect(q.repl).toMatchObject({ u0: 'SC', n1: 3 });
	});

	test('colunas padrão e filtros prontos compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['codigo', 'descricao', 'aliquotas', 'condicoes', 'ufs', 'empresa', 'uso']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
	});

	test('log: uma linha por parte', () => {
		const n = normalizar(base({ ufs_destino: ['PR', 'SC'] }));
		const l = paraLog({ codigo: 1, descricao: 'REGRA GERAL', ufs_destino: n.ufsDestino, textos: consulta.textos(n.colunas, { ufs: n.ufsDestino }) });
		expect(l).toEqual({ descricao: 'REGRA GERAL', empresa: 'Todas', aliquotas: 'PIS 0,65% · COFINS 3,00%', emitente: 'Indiferente', destinatario: 'Indiferente', ufs: 'PR, SC' });
	});
});
