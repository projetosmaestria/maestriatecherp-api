/*
 * Shopping > Ordens de chamada de capital, sem banco: obrigatórios, repetida com confirmação, alteração que apaga a prévia,
 * exclusão tudo ou nada, soma dos coeficientes, prévia atual para o definitivo, títulos, estorno barrado, empresa não liberada
 * e permissões.
 * Rodar: npx jest test/imobiliaria/shp_chamada_capital
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', chave: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/financeiro/nota_nucleo', () => ({ numeroDaSerie: jest.fn(), ErroNumeracao: class extends Error {} }));
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({ registrados: jest.fn(async () => []) }));
jest.mock('../../services/imobiliaria/ordem_repasse_prenota', () => ({ cabecalhoPreNota: () => ({}) }));
jest.mock('../../services/fiscal/tributacao/regras/cfop', () => ({ buscar: jest.fn() }));
jest.mock('../../services/imobiliaria/ordem_repasse_acoes', () => ({ seriesDaTransacao: jest.fn(async () => []), caixaAberto: jest.fn(async () => 0), apagarNotas: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { registrados } = require('../../services/financeiro/cobranca_bancaria/exclusao');
const controller = require('../../controllers/imobiliaria/shp_chamada_capital');
const filtros = require('../../controllers/imobiliaria/shp_chamada_capital_filtros');
const { compilar } = require('../../utils/filtro_avancado');

let regras;
let gravados;
let consultas;
let ordem;
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const grav = (padrao) => gravados.filter((g) => padrao.test(g.sql));

beforeEach(() => {
	gravados = [];
	consultas = [];
	mockPermissoes.clear();
	['02', '03', '04', '05', '06', '07', '08'].forEach((p) => mockPermissoes.add(`719.${p}`));
	jest.clearAllMocks();
	ordem = {
		codigo: 9, descricao: 'Fachada', data_fatur: '2026-12-22', vencimento: '2027-01-10', valor: '1000.00', total_calculado: '1000.00', filial: 1, empresa_nome: 'Demo', tipo_recebimento: 7, tipo_recebimento_nome: 'Boleto',
		plano_financeiro: 4, plano_nome: 'Capital', centro_custo: 0, observacao: '', definitivo: 'N', situacao: 'P',
	};
	const linha = (box, valor) => ({ box, box_nome: `A-0${box}`, proprietario: 5, proprietario_nome: 'Dono', cliente: 60, cliente_nome: 'Dono', quota: '100', coeficiente: String(valor / 1000), calculado: String(valor), agrupar: 'S' });
	regras = [
		[/^SELECT O\.CODIGO codigo/, () => [{ ...ordem }]],
		[/FROM empresas WHERE FILIAL = :f$/, [{ ativo: 'S' }]],
		[/SERV_CHAMADACAPITAL/, [{ servico: 30, cliente: 60 }]],
		[/cad_serv WHERE/, [{ codigo: 30 }]],
		[/tip_rece WHERE CODIGO/, (r) => (r.codigo === 7 ? [{ codigo: 7, nome: 'Boleto', ativo: 'S', acrescimo: 3.5 }] : [])],
		[/FROM plano_financeiro WHERE CODIGO IN/, (r) => r.lista.filter((c) => c === 4).map((codigo) => ({ codigo, nome: 'Capital' }))],
		[/^SELECT ID_BOX box/, [{ box: 1, nome: 'A-01', coeficiente: '0.4' }, { box: 2, nome: 'A-02', coeficiente: '0.6' }]],
		[/^SELECT s\.LIG_ID_BOX box/, [{ box: 1, codigo: 5, quota: '100', principal: 'True' }, { box: 2, codigo: 5, quota: '100', principal: 'True' }]],
		[/^SELECT f\.CODIGO codigo/, [{ codigo: 5, nome: 'Dono', documento: '', agrupar: 'S', cliente: 60 }]],
		[/^SELECT CODIGO codigo, TRIM\(ENDERECO\)/, [{ codigo: 60, ENDERECO: 'Rua A', NUMERO: '1', CIDADE: 'Curitiba' }]],
		[/^SELECT P\.ID_BOX box/, [linha(1, 400), linha(2, 600)]],
		[/TIPO_EQUIFAX equifax/, [{ equifax: '0' }]],
		[/COBRAR_ACRESC = 'S'/, [{ codigo: 60 }]],
	];
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/`/g, '').replace(/\s+/g, ' ').trim();
		const repl = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { gravados.push({ sql: s, repl }); return [/^INSERT/.test(s) ? 100 + gravados.length : { affectedRows: 1 }, 1]; }
		consultas.push({ sql: s, repl });
		const regra = regras.find(([p]) => p.test(s));
		return regra ? (typeof regra[1] === 'function' ? regra[1](repl) : regra[1]) : [];
	});
});

async function chamar(acao, { id = '9', body = {}, query = {} } = {}) {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await controller[acao]({ userId: 5, params: { id }, body, query }, res);
	return res;
}
const corpo = (extra = {}) => ({ descricao: 'Fachada', filial: 1, data_fatur: '2026-12-22', vencimento: '2027-01-10', valor: 1000, tipo_recebimento: 7, plano_financeiro: 4, centro_custo: 0, observacao: '', ...extra });

describe('cadastro', () => {
	test('lista todos os obrigatórios de uma vez, inclusive o serviço dos parâmetros', async () => {
		quando(/SERV_CHAMADACAPITAL/, [{ servico: 0, cliente: 0 }]);
		const r = await chamar('create');
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(7);
		expect(r.corpo.erros[6]).toMatch(/serviço da chamada de capital/);
		expect(gravados).toHaveLength(0);
	});

	test('tipo de recebimento, plano e centro que não servem', async () => {
		const r = await chamar('create', { body: corpo({ tipo_recebimento: 8, plano_financeiro: 5, centro_custo: 3, vencimento: '2026-12-01' }) });
		expect(r.corpo.erros).toHaveLength(4);
	});

	test('empresa não liberada é recusada ao gravar e não existe ao ler', async () => {
		filiais.permitidas.mockResolvedValueOnce([2]);
		expect((await chamar('create', { body: corpo() })).corpo.erros).toEqual(['A empresa 1 não está liberada para você.']);
		filiais.condicao.mockResolvedValueOnce(' AND O.FILIAL IN (2)');
		quando(/^SELECT O\.CODIGO codigo.*FILIAL IN \(2\)/, []);
		expect((await chamar('read')).statusCode).toBe(404);
	});

	test('mesma empresa e vencimento: pede confirmação; confirmada, grava com auditoria', async () => {
		quando(/^SELECT CODIGO codigo, TRIM\(DESCRICAO\)/, [{ codigo: 7, descricao: 'Outra' }]);
		const r = await chamar('create', { body: corpo() });
		expect([r.statusCode, r.corpo.confirmar, gravados.length]).toEqual([409, true, 0]);
		expect((await chamar('create', { body: corpo({ confirmar: 'S' }) })).statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'shp_ordens_chamadacap', acao: 'I' }));
	});

	test('alterar apaga a prévia; sem mudança, ela fica', async () => {
		let r = await chamar('update', { body: corpo() });
		expect([r.statusCode, r.corpo.previa_apagada, gravados.length]).toEqual([200, 'N', 0]);
		r = await chamar('update', { body: corpo({ valor: 1200 }) });
		expect(r.corpo.previa_apagada).toBe('S');
		expect(grav(/^DELETE FROM shp_chamadacap_previa/)).toHaveLength(1);
	});

	test('exclusão é tudo ou nada', async () => {
		quando(/^SELECT O\.CODIGO codigo/, (r) => [{ ...ordem, codigo: r.codigo, definitivo: r.codigo === 10 ? 'S' : 'N' }]);
		const r = await chamar('delete', { id: '9,10' });
		expect([r.statusCode, r.corpo.bloqueados.map((b) => b.codigo), gravados.length]).toEqual([409, [10], 0]);
		expect((await chamar('delete')).statusCode).toBe(200);
		expect(grav(/^DELETE FROM shp_ordens_chamadacap/)).toHaveLength(1);
	});
});

describe('prévia', () => {
	test('grava uma linha por box e proprietário', async () => {
		const r = await chamar('gerarPrevia');
		expect(r.statusCode).toBe(200);
		expect(grav(/^INSERT INTO shp_chamadacap_previa/)).toHaveLength(1);
		expect(r.corpo).toMatchObject({ gerada: 'S', desatualizada: 'N', pendencias: [], totais: { calculado: 1000, boxes: 2, proprietarios: 1, titulos: 1 } });
	});

	test('a diferença de centavos aparece no aviso, sem sinal negativo', async () => {
		ordem.valor = '1000.01';
		quando(/^SELECT ID_BOX box/, [{ box: 1, nome: 'A-01', coeficiente: '0.5' }, { box: 2, nome: 'A-02', coeficiente: '0.5' }]);
		expect((await chamar('gerarPrevia')).corpo.avisos).toEqual(['Arredondamento: R$ 0,01 a menos para Dono (A-01), para fechar com o valor da ordem.']);
	});

	test('coeficientes que não somam 1 barram e mostram a soma', async () => {
		quando(/^SELECT ID_BOX box/, [{ box: 1, nome: 'A-01', coeficiente: '0.4' }]);
		const r = await chamar('gerarPrevia');
		expect([r.statusCode, r.corpo.soma_coeficientes, gravados.length]).toEqual([422, 0.4, 0]);
		expect(r.corpo.message).toMatch(/somam 0,4/);
	});
});

describe('definitivo e estorno', () => {
	test('gera o título em aberto, com acréscimo só de quem é cobrado, e trava a ordem', async () => {
		const r = await chamar('definitivo');
		expect(r.statusCode).toBe(200);
		const [t] = grav(/ct_receb/);
		expect(t.repl).toMatchObject({ documento: 'CAP009/0060', cliente: 60, valor: 1000, acrescimo: 3.5, box: 0, plano: 4, recebimento: 7, competencia: '12/2026' });
		expect(grav(/^UPDATE shp_ordens_chamadacap SET DEFINITIVO = 'S'/)).toHaveLength(1);
		expect(grav(/cad_clie/)).toHaveLength(0);
	});

	test('sem prévia, desatualizada ou com pendência, nada é gerado', async () => {
		quando(/^SELECT ID_BOX box/, [{ box: 1, nome: 'A-01', coeficiente: '0.5' }, { box: 2, nome: 'A-02', coeficiente: '0.5' }]);
		let r = await chamar('definitivo');
		expect([r.statusCode, r.corpo.desatualizada]).toEqual([409, true]);
		quando(/^SELECT CODIGO codigo, TRIM\(ENDERECO\)/, [{ codigo: 60, ENDERECO: 'Rua A', NUMERO: '', CIDADE: '' }]);
		r = await chamar('definitivo');
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros[0]).toMatch(/sem número e cidade/);
		quando(/^SELECT P\.ID_BOX box/, []);
		expect((await chamar('definitivo')).statusCode).toBe(422);
		expect(gravados).toHaveLength(0);
	});

	test('estorno barrado com boleto registrado; livre, apaga títulos e prévia', async () => {
		ordem.definitivo = 'S';
		quando(/^SELECT DISTINCT r\.CODIGO codigo/, [{ codigo: 501 }]);
		quando(/^SELECT CODIGO codigo, TRIM\(DOCUMENTO\)/, [{ codigo: 501, documento: 'CAP009/0060', pago: '0', baixado: 'N', destino: 0, remessa: 'N', desconto: 0 }]);
		registrados.mockResolvedValueOnce([{ codigo: 501, documento: 'CAP009/0060' }]);
		expect((await chamar('estornar')).statusCode).toBe(409);
		expect(gravados).toHaveLength(0);
		expect((await chamar('estornar')).statusCode).toBe(200);
		expect(grav(/^DELETE FROM dp_financeiro\.ct_receb/)).toHaveLength(1);
		expect(grav(/SET DEFINITIVO = 'N'/)).toHaveLength(1);
	});

	test('definitiva não é alterada nem refeita; em aberto não é estornada', async () => {
		expect((await chamar('estornar')).statusCode).toBe(409);
		ordem.definitivo = 'S';
		for (const acao of ['update', 'gerarPrevia', 'definitivo']) expect((await chamar(acao, { body: corpo() })).statusCode).toBe(409);
		expect(gravados).toHaveLength(0);
	});
});

test('cada ação exige a sua permissão', async () => {
	mockPermissoes.clear();
	const acoes = { create: '02', update: '03', delete: '04', relatorio: '05', gerarPrevia: '06', definitivo: '07', estornar: '08' };
	for (const [acao, funcao] of Object.entries(acoes)) {
		const r = await chamar(acao, { body: corpo() });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toContain(`719.${funcao}`);
	}
	expect(gravados).toHaveLength(0);
	expect((await chamar('resumo')).corpo.titulos).toBeNull();
});

test('listagem: total, colunas do catálogo e filtro avançado', async () => {
	quando(/^SELECT COUNT\(\*\) total/, [{ total: 1, valor: '1000.00', calculado: '1000.00' }]);
	const r = await chamar('index', { query: { colunas: 'titulos,inventada', situacao: 'P', avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'valor', operador: 'maior', valor: '10' }] }) } });
	expect(r.corpo).toMatchObject({ total: 1, totais: { valor: 1000 } });
	const lista = consultas.find((c) => /col_titulos/.test(c.sql));
	expect(lista.sql).not.toMatch(/inventada/);
	expect((await chamar('index', { query: { avancado: '{"op":"E","itens":[{"campo":"x","operador":"igual","valor":"1"}]}' } })).statusCode).toBe(422);
	for (const [campo, c] of Object.entries(filtros.campos())) {
		if (c.tipo === 'texto') expect(compilar({ op: 'E', itens: [{ campo, operador: 'contem', valor: 'a' }] }, filtros.campos(), { permitido: () => true }).sql).toBeTruthy();
	}
});
