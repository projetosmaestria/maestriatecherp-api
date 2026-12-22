/*
 * Boxes do Shopping: o mesmo box tem uma locação ativa em cada empresa (ex.: condomínio e publicidade). O cadastro, a
 * prévia e a trava da inativação consideram todas; as de empresa não liberada ao usuário não aparecem, mas travam.
 * Rodar: npx jest test/imobiliaria/imovel_locacoes_shopping
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo' }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));

const principal = require('../../databases/sq_principal');
const modulos = require('../../utils/modulos_cliente');
const imoveis = require('../../services/imobiliaria/imovel');
const filtros = require('../../controllers/imobiliaria/imovel_filtros');

const SHP = [
	{ codigo: 12, locatario: 7, locatario_nome: 'Loja Fictícia', filial: 2, empresa_nome: 'Publicidade Demo' },
	{ codigo: 11, locatario: 7, locatario_nome: 'Loja Fictícia', filial: 1, empresa_nome: 'Condomínio Demo' },
];
let imobiliaria;
let shopping;
beforeEach(() => {
	imobiliaria = [];
	shopping = SHP;
	modulos.ativo.mockResolvedValue(true);
	principal.query.mockReset();
	principal.query.mockImplementation(async (sql) => {
		if (/COUNT\(DISTINCT sb\.ID_LOCACAO\)/.test(sql)) return [{ qtd: 5 }];
		if (/COUNT\(DISTINCT LIG_ID_LOCACAO\)/.test(sql)) return [{ qtd: 0 }];
		if (/FROM shp_locacoes_box sb/.test(sql)) return shopping;
		if (/FROM locacao_imoveis li/.test(sql)) return imobiliaria;
		if (/FROM boxes b/.test(sql)) return [{ codigo: 9, identificacao: 'Box A-01', filial: 1, ativo: 'S' }];
		return [];
	});
});
const TUDO = { locacao: true, contrato: true, reajuste: true };

test('o cadastro traz as duas locações, com a empresa de cada uma', async () => {
	const r = await imoveis.ler(9, null);
	expect(r.locacoes.map((l) => [l.codigo, l.filial, l.empresa_nome, l.shopping])).toEqual([[12, 2, 'Publicidade Demo', true], [11, 1, 'Condomínio Demo', true]]);
	expect(r.locacao.codigo).toBe(12);
	expect(r.locacoes_outras_empresas).toBe(0);
});

test('a locação de empresa não liberada não aparece, só é contada', async () => {
	const r = await imoveis.ler(9, [1]);
	expect(r.locacoes.map((l) => l.codigo)).toEqual([11]);
	expect(r.locacoes_outras_empresas).toBe(1);
});

test('contrato da Imobiliária continua como antes (um só, o mais recente)', async () => {
	imobiliaria = [{ codigo: 30, locatario: 4, locatario_nome: 'Inquilino', filial: 1, valor: '900.00' }];
	const r = await imoveis.ler(9, null);
	expect(r.locacoes).toHaveLength(1);
	expect(r.locacao).toMatchObject({ codigo: 30, valor: 900 });
});

test('sem o módulo Shopping não consulta as tabelas dele', async () => {
	modulos.ativo.mockResolvedValue(false);
	const r = await imoveis.ler(9, null);
	expect(r.locacao).toBeNull();
	expect(principal.query.mock.calls.some(([sql]) => /shp_/.test(sql))).toBe(false);
});

test('a inativação lista as duas locações', async () => {
	await expect(imoveis.mudarSituacao(9, 'N', {})).rejects.toThrow('contratos de locação 12 (Loja Fictícia, Publicidade Demo) e 11 (Loja Fictícia, Condomínio Demo) ativos');
});

test('locação só em empresa não liberada também trava a inativação, sem revelar o locatário', async () => {
	shopping = [SHP[0]];
	const erro = await imoveis.mudarSituacao(9, 'N', { liberadas: [1] }).catch((e) => e);
	expect(erro.message).toContain('empresa não liberada para você');
	expect(erro.message).not.toContain('Loja Fictícia');
});

test('prévia: a permissão das locações do Shopping basta; sem nenhuma, nada da locação sai na resposta', async () => {
	const com = await imoveis.resumo(9, null, { ...TUDO, locacao: false, locacao_shopping: true });
	expect(com.locacao.atuais.map((l) => l.codigo)).toEqual([12, 11]);
	expect(com.locacao.total).toBe(5);
	const sem = await imoveis.resumo(9, null, { ...TUDO, locacao: false, locacao_shopping: false });
	expect(sem.locacao).toEqual({ bloqueado: true, shopping: true });
	expect(JSON.stringify(sem)).not.toContain('Loja Fictícia');
});

test('a busca por locatário respeita as empresas liberadas', async () => {
	await filtros.preparar();
	expect(filtros.SQL.locatarioNome([1, 2])).toContain('sl.ID_FILIAL IN (1,2)');
	expect(filtros.SQL.locatarioNome([])).toContain('1 = 0');
	expect(filtros.SQL.locatarioNome()).not.toContain('sl.ID_FILIAL IN');
});
