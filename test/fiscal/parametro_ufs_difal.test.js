/*
 * Parâmetro do sistema do SAX Web "UFs que somam o FCP na alíquota do divisor da base dupla do DIFAL" (ponto 4 do
 * fiscal, aprovado em 11/11/2026): catálogo (utils/parametros_catalogo.js, assunto fiscal, parametros_web) e validação
 * da gravação (controllers/parametro/parametros_sistema.js). Sem banco. Rodar: npx jest test/fiscal/parametro_ufs_difal
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ listar: jest.fn(async () => []), validar: jest.fn(async () => []) }));

const { ASSUNTOS, todos } = require('../../utils/parametros_catalogo');
const { _teste: t } = require('../../controllers/parametro/parametros_sistema');

const cat = todos('sistema');

describe('catálogo', () => {
	test('nível sistema, assunto fiscal, só do SAX Web (parametros_web), padrão vazio', () => {
		expect(ASSUNTOS.fiscal.sistema.difal_ufs_fcp_divisor).toBeDefined();
		expect(ASSUNTOS.fiscal.empresa).toBeUndefined();
		expect(cat.difal_ufs_fcp_divisor).toMatchObject({ tipo: 'texto', formato: 'ufs', padrao: '', tabela: 'parametros_web',
			rotulo: 'UFs que somam o FCP na alíquota do divisor da base dupla do DIFAL' });
		expect(cat.difal_ufs_fcp_divisor.ajuda).toMatch(/1 − \(alíquota interna \+ FCP\)/);
	});
});

describe('validação', () => {
	test('aceita vírgula, ponto e vírgula ou espaço; grava em maiúsculas, sem repetir; vazio = nenhuma', () => {
		expect(t.validar(cat, { difal_ufs_fcp_divisor: 'rj; mg, RJ go' }).valores.difal_ufs_fcp_divisor).toBe('RJ, MG, GO');
		expect(t.validar(cat, { difal_ufs_fcp_divisor: '' }).valores.difal_ufs_fcp_divisor).toBe('');
	});
	test('UF inexistente (e EX) é recusada com o nome da UF', () => {
		const r = t.validar(cat, { difal_ufs_fcp_divisor: 'RJ, XX, EX' });
		expect(r.valores.difal_ufs_fcp_divisor).toBeUndefined();
		expect(r.problemas).toEqual(['UFs que somam o FCP na alíquota do divisor da base dupla do DIFAL: UF inválida (XX, EX)']);
	});
	test('leitura sem linha gravada: o padrão (texto vazio)', () => {
		expect(t.normalizar({ difal_ufs_fcp_divisor: cat.difal_ufs_fcp_divisor }, { difal_ufs_fcp_divisor: null })).toEqual({ difal_ufs_fcp_divisor: '' });
	});
});

describe('Cálculo do DIFAL interestadual (parametros.CALCULO_DIFAL_INTERESTADUAL, do desktop)', () => {
	const def = cat.CALCULO_DIFAL_INTERESTADUAL;
	test('catálogo: assunto fiscal, nível sistema, tabela do desktop (principal.parametros), lista REGRA/FIXO/ZERO', () => {
		expect(ASSUNTOS.fiscal.sistema.CALCULO_DIFAL_INTERESTADUAL).toBeDefined();
		expect(def).toMatchObject({ tipo: 'lista', rotulo: 'Cálculo do DIFAL interestadual' });
		expect(def.tabela).toBeUndefined(); // vai para principal.parametros (o mesmo campo do desktop)
		expect(Object.keys(def.opcoes)).toEqual(['REGRA', 'FIXO', 'ZERO']);
		expect(def.ajuda).toMatch(/aba Venda/);
	});
	test('validação: só as três opções', () => {
		expect(t.validar(cat, { CALCULO_DIFAL_INTERESTADUAL: 'ZERO' })).toEqual({ valores: { CALCULO_DIFAL_INTERESTADUAL: 'ZERO' }, problemas: [] });
		expect(t.validar(cat, { CALCULO_DIFAL_INTERESTADUAL: 'OUTRO' }).problemas).toEqual(['Cálculo do DIFAL interestadual: opção inválida']);
	});
	test('leitura: vazio aparece como "pela regra" (o que o cálculo usa); valor do desktop como está; log legível', () => {
		const c = { CALCULO_DIFAL_INTERESTADUAL: def };
		expect(t.normalizar(c, { CALCULO_DIFAL_INTERESTADUAL: null })).toEqual({ CALCULO_DIFAL_INTERESTADUAL: 'REGRA' });
		expect(t.normalizar(c, { CALCULO_DIFAL_INTERESTADUAL: '' })).toEqual({ CALCULO_DIFAL_INTERESTADUAL: 'REGRA' });
		expect(t.normalizar(c, { CALCULO_DIFAL_INTERESTADUAL: 'FIXO' })).toEqual({ CALCULO_DIFAL_INTERESTADUAL: 'FIXO' });
		expect(t.legivel(def, 'ZERO')).toBe('Não calcular (DIFAL zerado)');
	});
});
