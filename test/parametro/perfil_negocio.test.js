/*
 * Tipo de sistema da empresa: um campo na tela, duas colunas no banco (PERFIL_NEGOCIO e a SISTEMA do desktop).
 * Rodar: npx jest test/parametro/perfil_negocio
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const principal = require('../../databases/sq_principal');
const perfil = require('../../services/parametro/perfil_negocio');
const { todos } = require('../../utils/parametros_catalogo');
const { validar } = require('../../controllers/parametro/parametros_sistema')._teste;

const CAT = todos('empresa');

beforeEach(() => principal.query.mockReset());

test('o catálogo mostra um campo só, com os nove perfis, a livraria e "ainda não escolhido"', () => {
	expect(CAT.SISTEMA).toBeUndefined();
	expect(CAT.TIPO_SISTEMA.rotulo).toBe('Tipo de sistema da empresa');
	expect(Object.keys(CAT.TIPO_SISTEMA.opcoes)).toEqual(['', 'INDUSTRIA', 'DISTRIBUICAO', 'VAREJO', 'VAREJO_LIVRARIA', 'ASSINATURA', 'SERVICOS_TECNICOS', 'PROJETOS', 'EDUCACAO', 'IMOBILIARIA', 'ALIMENTACAO']);
	expect(Object.keys(perfil.PERFIS)).toHaveLength(9);
});

test('a validação recusa opção fora da lista', () => {
	expect(validar(CAT, { TIPO_SISTEMA: 'INDUSTRIA' }).valores).toEqual({ TIPO_SISTEMA: 'INDUSTRIA' });
	expect(validar(CAT, { TIPO_SISTEMA: 'L' }).problemas).toEqual(['Tipo de sistema da empresa: opção inválida']);
});

test('sem perfil gravado vale a coluna do desktop; com perfil, a livraria é o Varejo com SISTEMA L', () => {
	expect(perfil.opcaoDe(null, 'P')).toBe('');
	expect(perfil.opcaoDe(null, 'O')).toBe('SERVICOS_TECNICOS');
	expect(perfil.opcaoDe(null, 'E')).toBe('EDUCACAO');
	expect(perfil.opcaoDe(null, 'L')).toBe('VAREJO_LIVRARIA');
	expect(perfil.opcaoDe('VAREJO', 'L')).toBe('VAREJO_LIVRARIA');
	expect(perfil.opcaoDe('VAREJO', 'P')).toBe('VAREJO');
	expect(perfil.opcaoDe('INDUSTRIA', 'L')).toBe('INDUSTRIA');
});

test('a gravação ajusta a coluna do desktop pelo perfil escolhido', () => {
	expect(perfil.colunasDe('SERVICOS_TECNICOS')).toEqual({ PERFIL_NEGOCIO: 'SERVICOS_TECNICOS', SISTEMA: 'O' });
	expect(perfil.colunasDe('EDUCACAO')).toEqual({ PERFIL_NEGOCIO: 'EDUCACAO', SISTEMA: 'E' });
	expect(perfil.colunasDe('VAREJO_LIVRARIA')).toEqual({ PERFIL_NEGOCIO: 'VAREJO', SISTEMA: 'L' });
	expect(perfil.colunasDe('VAREJO')).toEqual({ PERFIL_NEGOCIO: 'VAREJO', SISTEMA: 'P' });
	expect(perfil.colunasDe('ASSINATURA')).toEqual({ PERFIL_NEGOCIO: 'ASSINATURA', SISTEMA: 'P' });
	// "Ainda não escolhido" limpa o perfil e deixa a coluna do desktop como está
	expect(perfil.colunasDe('')).toEqual({ PERFIL_NEGOCIO: null });
});

test('gravar monta um UPDATE só da empresa, com as duas colunas', async () => {
	principal.query.mockResolvedValue([]);
	await perfil.gravar(CAT, { TIPO_SISTEMA: 'EDUCACAO', DECIMAL_PROD_QTDE: 2 }, 3);
	expect(principal.query).toHaveBeenCalledTimes(1);
	const [sql, opcoes] = principal.query.mock.calls[0];
	expect(sql).toMatch(/UPDATE demo_principal\.empresas SET PERFIL_NEGOCIO = :PERFIL_NEGOCIO, SISTEMA = :SISTEMA WHERE FILIAL = :filial/);
	expect(opcoes.replacements).toEqual({ PERFIL_NEGOCIO: 'EDUCACAO', SISTEMA: 'E', filial: 3 });
	// Sem o parâmetro no corpo, nada é gravado
	principal.query.mockClear();
	await perfil.gravar(CAT, { DECIMAL_PROD_QTDE: 2 }, 3);
	expect(principal.query).not.toHaveBeenCalled();
});

test('a leitura devolve a opção da tela por empresa', async () => {
	principal.query.mockImplementation(async (sql) => (/information_schema/.test(sql) ? [{ c: 'PERFIL_NEGOCIO' }] : [{ filial: 1, sistema: 'L', perfil: 'VAREJO' }, { filial: 2, sistema: 'P', perfil: null }]));
	const de = await perfil.ler(CAT, [1, 2]);
	expect(de(1)).toEqual({ TIPO_SISTEMA: 'VAREJO_LIVRARIA' });
	expect(de(2)).toEqual({ TIPO_SISTEMA: '' });
	expect(await perfil.daEmpresa(1)).toBe('VAREJO');
});
