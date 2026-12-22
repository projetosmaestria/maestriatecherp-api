/*
 * Shopping > Extras, sem banco: obrigatórios, lote e parcelas (dia 31 em mês curto), limite, lançamento igual, crédito que
 * abate, alteração que mantém lote e parcela, exclusão tudo ou nada (extras e lote), empresa não liberada e permissões.
 * Rodar: npx jest test/imobiliaria/shp_extra
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', chave: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	// 'h25' = código 25 codificado (COD_HASHED), como as buscas devolvem
	verificarDecodificarPk: (v) => (/^h\d+$/.test(String(v)) ? Number(String(v).slice(1)) : v),
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const controller = require('../../controllers/imobiliaria/shp_extra');
const filtros = require('../../controllers/imobiliaria/shp_extra_filtros');
const { compilar } = require('../../utils/filtro_avancado');

let regras;
let gravados;
let consultas;
let proximoId;
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const EXTRA = {
	codigo: 40, filial: 1, empresa_nome: 'Condomínio Demo', box: 25, tipo_imovel: 'B', box_nome: 'A-01', box_ativo: 'S', servico: 30, servico_nome: 'Água', valor: '86.40', deb_cre: 'D', tipo: 'C',
	situacao: 'A', parcela: 2, vencimento: '2027-01-31', observacao: 'Box: A-01-Água - parcela: 2/3 lote: 8', data_cadastro: '2026-12-01', lote: 8, ordem: 0, nota_codigo: 0, nota: null,
};
const LEITURA = /^SELECT X\.ID codigo, X\.ID_FILIAL filial/;

beforeEach(() => {
	gravados = [];
	consultas = [];
	proximoId = 100;
	mockPermissoes.clear();
	['179.02', '179.03', '179.04', '179.05'].forEach((p) => mockPermissoes.add(p));
	jest.clearAllMocks();
	regras = [
		[LEITURA, () => [{ ...EXTRA }]],
		[/FROM empresas WHERE FILIAL/, [{ filial: 1, ativo: 'S' }]],
		[/cad_serv WHERE CODIGO/, [{ codigo: 30, nome: 'Água', ativo: 'S' }]],
		[/FROM boxes WHERE ID_BOX IN/, (r) => r.boxes.map((box) => ({ box, nome: `B-${box}`, ativo: 'S' }))],
		[/^SELECT DISTINCT sb\.ID_BOX box/, (r) => r.boxes.map((box) => ({ box }))],
		[/ORDER BY ID_LOTE DESC LIMIT 1 FOR UPDATE/, [{ lote: 8 }]],
	];
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const repl = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { gravados.push({ sql: s, repl }); return [proximoId++, 1]; }
		consultas.push({ sql: s, repl });
		const regra = regras.find(([p]) => p.test(s));
		return regra ? (typeof regra[1] === 'function' ? regra[1](repl) : regra[1]) : [];
	});
});

async function chamar(acao, { id = '40', lote = '8', body = {}, query = {} } = {}) {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await controller[acao]({ userId: 5, params: { id, lote }, body, query }, res);
	return res;
}
const novo = (extra = {}) => ({ filial: 1, servico: 30, tipo: 'C', deb_cre: 'D', itens: [{ box: 25, valor: 86.4 }], parcelas: 1, vencimento: '2027-01-31', observacao: '', ...extra });
const edicao = (extra = {}) => ({ filial: 1, box: 25, servico: 30, tipo: 'C', deb_cre: 'D', valor: 86.4, vencimento: '2027-01-31', observacao: EXTRA.observacao, ...extra });
const grav = (padrao) => gravados.filter((g) => padrao.test(g.sql));
const extrasGravados = () => grav(/^INSERT INTO shp_extras/).map((g) => g.repl);

describe('lançamento', () => {
	test('lista todos os obrigatórios de uma vez e não grava', async () => {
		const r = await chamar('create');
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Informe a empresa.', 'Escolha o tipo de cobrança: condomínio, publicidade ou individual.', 'Escolha débito ou crédito.', 'Informe o serviço.',
			'Informe ao menos um box.', 'Informe o vencimento da 1ª parcela.']);
		expect(gravados).toHaveLength(0);
	});

	test('vários boxes em parcelas: um registro por box e parcela, valor cheio, mesmo lote e dia 31 no último dia do mês curto', async () => {
		const r = await chamar('create', { body: novo({ itens: [{ box: 'h25', valor: 86.4 }, { box: 26, valor: 10 }], parcelas: 3, dia_vencimento: 31 }) });
		expect(r.statusCode).toBe(201);
		expect(r.corpo.lote).toBe(9);
		expect(extrasGravados().map((g) => [g.box, g.valor, g.parcela, g.vencimento, g.lote])).toEqual([
			[25, 86.4, 1, '2027-01-31', 9], [25, 86.4, 2, '2027-02-28', 9], [25, 86.4, 3, '2027-03-31', 9],
			[26, 10, 1, '2027-01-31', 9], [26, 10, 2, '2027-02-28', 9], [26, 10, 3, '2027-03-31', 9],
		]);
		expect(extrasGravados()[1].observacao).toBe('Box: B-25-Água - parcela: 2/3 lote: 9');
		expect(grav(/^INSERT INTO box_historico/).map((g) => g.repl.box)).toEqual([25, 26]);
		expect(auditoria.registrarLote).toHaveBeenCalledTimes(1);
	});

	test('número do lote: o último registro é travado dentro da transação', async () => {
		await chamar('create', { body: novo() });
		const trava = principal.query.mock.calls.find(([sql]) => /ORDER BY ID_LOTE DESC LIMIT 1 FOR UPDATE/.test(sql));
		expect(trava[1].transaction).toEqual({ id: 'tx' });
	});

	test('primeiro lote da base é o 1; observação digitada é mantida; tipo individual grava M', async () => {
		quando(/ORDER BY ID_LOTE DESC LIMIT 1 FOR UPDATE/, []);
		await chamar('create', { body: novo({ tipo: 'M', observacao: 'Chave extra' }) });
		expect(extrasGravados()[0]).toMatchObject({ lote: 1, tipo: 'M', observacao: 'Chave extra' });
	});

	test.each([
		[{ itens: [{ box: 25, valor: 0 }] }, 'Informe o valor do B-25 (maior que zero).'],
		[{ itens: [{ box: 25, valor: -5 }] }, 'Informe o valor do B-25 (maior que zero).'],
		[{ itens: [{ box: 25, valor: 1 }, { box: 25, valor: 2 }] }, 'O box 25 está repetido na lista.'],
		[{ parcelas: 121 }, 'A quantidade de parcelas deve ser de 1 a 120.'],
		[{ parcelas: 1.5 }, 'A quantidade de parcelas deve ser de 1 a 120.'],
		[{ parcelas: 2, dia_vencimento: 32 }, 'O dia do vencimento das demais parcelas deve ser de 1 a 31.'],
		[{ tipo: 'I' }, 'Escolha o tipo de cobrança: condomínio, publicidade ou individual.'],
		[{ vencimento: '2027-02-30' }, 'Informe o vencimento da 1ª parcela.'],
		[{ itens: Array.from({ length: 6 }, (_, i) => ({ box: 30 + i, valor: 1 })), parcelas: 120, dia_vencimento: 5 }, 'São 720 lançamentos (boxes x parcelas); o limite por vez é 600.'],
	])('recusa %j', async (mudanca, mensagem) => {
		const r = await chamar('create', { body: novo(mudanca) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toContain(mensagem);
		expect(gravados).toHaveLength(0);
	});

	test('box e serviço inativos e empresa não liberada são recusados', async () => {
		filiais.permitidas.mockResolvedValueOnce([2]);
		quando(/FROM boxes WHERE ID_BOX IN/, [{ box: 25, nome: 'A-01', ativo: 'N' }]);
		quando(/cad_serv WHERE CODIGO/, [{ codigo: 30, nome: 'Água', ativo: 'N' }]);
		const r = await chamar('create', { body: novo() });
		expect(r.corpo.erros).toEqual(['A empresa 1 não está liberada para você.', 'O serviço Água está inativo.', 'O box A-01 está inativo.']);
	});

	test('lançamento igual em aberto pede confirmação; confirmado, grava', async () => {
		quando(/AND X\.VENCIMENTO IN \(:datas\)/, [{ codigo: 12, box: 25, valor: '86.40', vencimento: '2027-01-31' }]);
		const r = await chamar('create', { body: novo() });
		expect(r.statusCode).toBe(409);
		expect(r.corpo).toMatchObject({ confirmar: true, quantidade: 1 });
		expect(gravados).toHaveLength(0);
		expect((await chamar('create', { body: novo({ confirmar: 'S' }) })).statusCode).toBe(201);
	});

	test('valor diferente no mesmo box e vencimento não é repetido', async () => {
		quando(/AND X\.VENCIMENTO IN \(:datas\)/, [{ codigo: 12, box: 25, valor: '50.00', vencimento: '2027-01-31' }]);
		expect((await chamar('create', { body: novo() })).statusCode).toBe(201);
	});

	test('box sem locação ativa na empresa é gravado com aviso', async () => {
		quando(/^SELECT DISTINCT sb\.ID_BOX box/, []);
		const r = await chamar('create', { body: novo() });
		expect(r.statusCode).toBe(201);
		expect(r.corpo.avisos[0]).toMatch(/^Sem locação ativa nesta empresa: B-25\./);
	});
});

describe('alteração', () => {
	test('não mexe na empresa (mesmo que venha outra), no lote, na parcela, na data de cadastro nem na nota', async () => {
		const r = await chamar('update', { body: edicao({ valor: 90, filial: 2 }) });
		expect(r.statusCode).toBe(200);
		const [{ sql }] = grav(/^UPDATE shp_extras/);
		expect(sql).not.toMatch(/ID_FILIAL|ID_LOTE|PARCELA|DATA_CADASTRO|ID_FATUR|ID_ORDEMFATUR/);
	});

	test('observação automática acompanha o box novo; a digitada fica como está; os dois boxes recebem histórico', async () => {
		await chamar('update', { body: edicao({ box: 26 }) });
		expect(grav(/^UPDATE shp_extras/)[0].repl.observacao).toBe('Box: B-26-Água - parcela: 2/3 lote: 8');
		expect(grav(/^INSERT INTO box_historico/).map((g) => g.repl.box)).toEqual([26, 25]);
		gravados = [];
		await chamar('update', { body: edicao({ box: 26, observacao: 'Combinado com o lojista' }) });
		expect(grav(/^UPDATE shp_extras/)[0].repl.observacao).toBe('Combinado com o lojista');
	});

	test.each([
		[{ situacao: 'F', nota_codigo: 7, nota: 1234 }, 'O extra 40 não pode ser alterado: já está na nota 1234.'],
		[{ situacao: 'F', nota_codigo: 7, nota: null }, 'O extra 40 não pode ser alterado: já foi faturado (nota de código 7, que não está mais no cadastro).'],
		[{ situacao: 'O', ordem: 55 }, 'O extra 40 não pode ser alterado: está na ordem de faturamento 55.'],
	])('fechado (%j) responde 409', async (estado, mensagem) => {
		quando(LEITURA, [{ ...EXTRA, ...estado }]);
		const r = await chamar('update', { body: edicao() });
		expect([r.statusCode, r.corpo.message]).toEqual([409, mensagem]);
		expect(gravados).toHaveLength(0);
	});

	test('box excluído do cadastro pode continuar no extra; extra importado sem vencimento precisa de um', async () => {
		quando(LEITURA, [{ ...EXTRA, box_nome: null, vencimento: null }]);
		quando(/FROM boxes WHERE ID_BOX IN/, []);
		const r = await chamar('update', { body: edicao({ vencimento: '' }) });
		expect(r.corpo.erros).toEqual(['Informe o vencimento.']);
		expect((await chamar('update', { body: edicao() })).statusCode).toBe(200);
	});
});

describe('exclusão', () => {
	const dois = [{ ...EXTRA }, { ...EXTRA, codigo: 41, situacao: 'O', ordem: 55 }];

	test('tudo ou nada: um em ordem impede todos', async () => {
		quando(LEITURA, dois);
		const r = await chamar('delete', { id: '40,41' });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.bloqueados).toEqual([{ codigo: 41, nome: 'Extra 41 - A-01 - Água', usos: ['está na ordem de faturamento 55'] }]);
		expect(gravados).toHaveLength(0);
	});

	test('em aberto: exclui, grava o histórico do box e a auditoria', async () => {
		const r = await chamar('delete');
		expect(r.corpo.message).toBe('Extra 40 excluído.');
		expect(grav(/^DELETE FROM shp_extras/)[0].repl.codigos).toEqual([40]);
		expect(grav(/^INSERT INTO box_historico/)[0].repl.historico).toBe('Extra 40 excluído: Água, débito de R$ 86,40');
		expect(auditoria.registrarLote.mock.calls[0][1]).toHaveLength(1);
	});

	test('extra que não existe (ou de empresa não liberada) impede a exclusão', async () => {
		const r = await chamar('delete', { id: '40,99' });
		expect([r.statusCode, r.corpo.message]).toEqual([404, 'Extra(s) não encontrado(s): 99. Nada foi excluído.']);
		expect(gravados).toHaveLength(0);
	});

	test('lote: exclui todos os extras; com um faturado ou de empresa não liberada, nenhum', async () => {
		quando(/COUNT\(\*\) total FROM shp_extras WHERE ID_LOTE/, [{ total: 2 }]);
		quando(LEITURA, dois);
		expect((await chamar('deleteLote')).statusCode).toBe(409);
		quando(LEITURA, [{ ...EXTRA }]);
		const fora = await chamar('deleteLote');
		expect([fora.statusCode, fora.corpo.message]).toEqual([409, 'O lote 8 não foi excluído: ele tem 1 extra(s) de empresa não liberada para você.']);
		expect(gravados).toHaveLength(0);
		quando(LEITURA, [{ ...EXTRA }, { ...EXTRA, codigo: 41 }]);
		expect((await chamar('deleteLote')).corpo.message).toBe('Lote 8 excluído (2 extras).');
		expect(grav(/^DELETE FROM shp_extras/)[0].repl.codigos).toEqual([40, 41]);
	});

	test('lote zero ou vazio (extras importados) não apaga nada', async () => {
		expect((await chamar('deleteLote', { lote: '0' })).statusCode).toBe(422);
		expect(gravados).toHaveLength(0);
	});
});

describe('consulta', () => {
	test('crédito abate: totais separados', async () => {
		quando(/^SELECT COUNT\(\*\) total, SUM/, [{ total: 3, debitos: '300.10', creditos: '100.05' }]);
		const r = await chamar('index', { query: { somente_total: '1' } });
		expect(r.corpo).toEqual({ total: 3, totais: { debitos: 300.1, creditos: 100.05, saldo: 200.05 } });
	});

	test('a busca por texto fica entre parênteses e não fura os outros filtros nem as empresas liberadas', async () => {
		filiais.condicao.mockResolvedValueOnce(' AND X.ID_FILIAL IN (2)');
		await chamar('index', { query: { texto: 'natal', situacao: 'A', tipo: 'M', vencimento_fim: '2027-01-31', somente_total: '1' } });
		const { sql } = consultas[0];
		expect(sql).toMatch(/AND X\.ID_FILIAL IN \(2\) AND \(COALESCE\(X\.ID_FATUR, 0\) <= 0 AND/);
		expect(sql).toMatch(/AND \(B\.NUMERO LIKE :texto OR .*X\.OBSERVACAO LIKE :texto\)$/);
		expect(sql).toMatch(/X\.TIPO_FATURAMENTO IN \('M', 'I'\)/);
	});

	test('box que não existe mais aparece como excluído', async () => {
		quando(LEITURA, [{ ...EXTRA, box_nome: null }]);
		expect((await chamar('read')).corpo).toMatchObject({ box_nome: 'box excluído (25)', box_excluido: 'S' });
	});

	test('resumo: dados da nota só com a 033.01', async () => {
		quando(LEITURA, [{ ...EXTRA, situacao: 'F', nota_codigo: 7, nota: 1234 }]);
		quando(/FROM cad_nf N LEFT JOIN dp_publico\.cad_clie c/, [{ emissao: '2027-01-31', valor: '500.00', cliente_nome: 'Loja' }]);
		quando(/COUNT\(\*\) total FROM shp_extras WHERE ID_LOTE/, [{ total: 1 }]);
		expect((await chamar('resumo')).corpo.dados_nota).toBeNull();
		mockPermissoes.add('033.01');
		expect((await chamar('resumo')).corpo.dados_nota).toEqual({ emissao: '2027-01-31', valor: 500, cliente_nome: 'Loja' });
	});

	test('sugestão do tipo pelo nome da empresa e filtros prontos válidos', async () => {
		quando(/FROM empresas WHERE COALESCE\(ATIVO/, [{ filial: 1, nome: 'Demo' }, { filial: 2, nome: 'Fundo' }]);
		quando(/^SELECT FILIAL filial, NOME_REDUZ nome/, [{ filial: 1, nome: 'CONDOMINIO' }, { filial: 2, nome: 'PROMOCAO' }]);
		const r = await chamar('opcoes');
		expect(r.corpo).toEqual({ empresas: [{ filial: 1, nome: 'Demo', tipo_sugerido: 'C' }, { filial: 2, nome: 'Fundo', tipo_sugerido: 'P' }], padrao: 1 });
		const c = await chamar('filtros');
		expect(c.corpo.atalhos.length).toBeGreaterThan(0);
		c.corpo.atalhos.forEach((a) => expect(compilar(JSON.stringify(a.definicao), filtros.campos(), { permitido: () => true }).sql).toBeTruthy());
	});
});

describe('permissões', () => {
	test.each([['create', '179.02'], ['update', '179.03'], ['relatorio', '179.04'], ['delete', '179.05'], ['deleteLote', '179.05']])('%s exige %s', async (acao, codigo) => {
		mockPermissoes.delete(codigo);
		const r = await chamar(acao, { body: novo() });
		expect([r.statusCode, r.corpo.permissao]).toEqual([403, codigo]);
		expect(gravados).toHaveLength(0);
	});
});
