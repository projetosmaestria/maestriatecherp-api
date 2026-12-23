/*
 * Promessas de pagamento do cliente (controllers/geral/cliente_promessas.js), sem banco: permissões 001.30/31/32 e
 * 001.22, validação da inclusão, promessas dos títulos só com 102.06 e o registro no histórico do cliente.
 * Rodar: npx jest test/geral/cliente_promessas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/titulo_tarefas', () => ({ condicaoVisiveis: jest.fn(async () => 'cr.FILIAL IN (1)') }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
const db = require('../../databases/sq_publico');
const auditoria = require('../../utils/auditoria');
const promessas = require('../../controllers/geral/cliente_promessas');

const dia = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const pedir = async (fn, extra = {}) => {
	const res = { statusCode: 200 };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await fn({ userId: 5, tipo: 'A', params: { id: '3', promessa: '7' }, query: {}, body: {}, ...extra }, res);
	return res;
};
const permitir = (...c) => { mockPermissoes.clear(); c.forEach((x) => mockPermissoes.add(x)); };
beforeEach(() => {
	jest.clearAllMocks();
	mockPermissoes.clear();
	db.query.mockImplementation(async (sql, o) => {
		if (/FROM dp_publico\.cad_clie/.test(sql)) return Number(o.replacements.codigo) === 3 ? [{ codigo: 3, nome: 'Padaria Exemplo Ltda', apelido: 'Padaria Exemplo', vendedor: 8 }] : [];
		if (/JOIN dp_financeiro\.hist_cob/.test(sql)) return [{ id: 1, codigo: 10, documento: 'NF 120/1', promessa: dia(-2), historico: 'Prometeu', data: dia(-9), usuario: 'Ana', em_aberto: 1 }];
		if (/WHERE p\.CLIENTE_ID = :cliente ORDER/.test(sql)) return [{ id: 7, promessa: dia(5), descricao: 'Paga na sexta', data: `${dia(0)} 10:00`, usuario: 'Ana' }, { id: 6, promessa: dia(-5), descricao: 'Pagaria antes', data: `${dia(-9)} 10:00`, usuario: 'Ana' }];
		if (/WHERE ID = :id AND CLIENTE_ID = :cliente/.test(sql) && /^SELECT/.test(sql)) return Number(o.replacements.id) === 7 ? [{ id: 7, promessa: dia(5), descricao: 'Paga na sexta' }] : [];
		if (/cad_vend WHERE CODIGO/.test(sql)) return [{ codigo: 5 }];
		if (/^INSERT/.test(sql)) return [9, 1];
		return [];
	});
});

test('consulta: 403 sem 001.30, 404 sem o cliente, 001.22 para o vendedor de outro cliente', async () => {
	expect((await pedir(promessas.index)).corpo.permissao).toBe('001.30');
	permitir('001.30');
	expect((await pedir(promessas.index, { params: { id: '4' } })).statusCode).toBe(404);
	expect((await pedir(promessas.index, { tipo: 'V' })).corpo.permissao).toBe('001.22');
});
test('a promessa atual é a de data maior; as dos títulos só com 102.06', async () => {
	permitir('001.30', '102.01');
	let r = await pedir(promessas.index);
	expect(r.corpo).toMatchObject({ promessa_atual: dia(5), pode_incluir: false, pode_excluir: false, titulos: { bloqueado: true, data: [] } });
	expect(r.corpo.data.map((p) => p.vencida)).toEqual([false, true]);
	expect(r.corpo.titulos.mensagem).toContain('102.06');
	permitir('001.30', '102.01', '102.06', '001.31');
	r = await pedir(promessas.index);
	expect(r.corpo.pode_incluir).toBe(true);
	expect(r.corpo.titulos.data[0]).toMatchObject({ codigo: 10, vencida: true });
	expect(db.query.mock.calls.some(([sql]) => /hist_cob[\s\S]*AND cr\.FILIAL IN \(1\)/.test(sql))).toBe(true);
});
test('inclusão: 001.31, data e descrição obrigatórias, data não passada; vai para o histórico do cliente', async () => {
	permitir('001.30');
	expect((await pedir(promessas.incluir, { body: { promessa: dia(1), descricao: 'x' } })).corpo.permissao).toBe('001.31');
	permitir('001.30', '001.31');
	expect((await pedir(promessas.incluir)).corpo.erros).toHaveLength(2);
	expect((await pedir(promessas.incluir, { body: { promessa: dia(-1), descricao: 'x' } })).corpo.erros[0]).toContain('não pode ser passada');
	expect((await pedir(promessas.incluir, { body: { promessa: '2027-02-31', descricao: 'x' } })).corpo.erros[0]).toContain('inválida');
	expect(auditoria.registrar).not.toHaveBeenCalled();
	expect((await pedir(promessas.incluir, { body: { promessa: dia(0), descricao: ' Paga hoje ' } })).statusCode).toBe(201);
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_clie', registroId: 3, acao: 'A', depois: { promessa: expect.stringContaining('Paga hoje') } });
});
test('exclusão: 001.32 e só a promessa do próprio cliente', async () => {
	permitir('001.30', '001.31');
	expect((await pedir(promessas.excluir)).corpo.permissao).toBe('001.32');
	permitir('001.30', '001.32');
	expect((await pedir(promessas.excluir, { params: { id: '3', promessa: '99' } })).statusCode).toBe(404);
	expect((await pedir(promessas.excluir)).statusCode).toBe(200);
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
});
