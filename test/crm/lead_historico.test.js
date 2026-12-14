/*
 * CRM e BI > Histórico de leads (controllers/crm/lead_historico.js, 443), sem banco: o sq_principal responde por um
 * roteador de SQL. Cobre a permissão (403 com o caminho), os filtros da tela, a visibilidade dos leads (191.11, 191.12
 * e a empresa da estratégia), o filtro avançado (aplicado e 422 inválido), a ordenação, as colunas extras, o total e a
 * mensagem RTF convertida em texto.
 * Rodar: npx jest test/crm/lead_historico.test.js
 */

const mockConsultas = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockConsultas.push({ sql, repl: opcoes.replacements || {} });
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async (fn) => fn({})),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste_hist' }));
jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
}));
jest.mock('../../utils/parametros_cliente', () => ({
	colunasExistentes: jest.fn(async (tabela, lista) => lista),
	empresaDoLogin: jest.fn(async () => ({ filial: 1 })),
}));

const helper = require('../../utils/helper.util');
const historico = require('../../controllers/crm/lead_historico');
const filtros = require('../../controllers/crm/lead_historico_filtros');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, query = {}) => {
	const res = resposta();
	await fn({ userId: 3, query, params: {}, body: {}, headers: {} }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const consultaDados = () => mockConsultas.find((c) => /SELECT n\.ID_AUDITORIA codigo/.test(c.sql));
const consultaTotal = () => mockConsultas.find((c) => /SELECT COUNT\(\*\) total/.test(c.sql));

const RTF = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs20 Cliente pediu retorno na sexta\\par}';
const LINHAS = [
	{
		codigo: 10, automatico: 'N', status: 'NOTA', mensagem: RTF, data: '2026-12-10', hora: '09:30', data_alteracao: null, contato_telefonico: 'S',
		usuario_id: 3, usuario_nome: 'Ana', lead_id: 7, lead_nome: 'Larissa Demo', evento_id: 2, evento_nome: 'Feira', midia_id: 1, midia_nome: 'Instagram',
		estrategia_id: 5, estrategia_nome: 'Prospecção', fase_id: 31, fase_nome: 'Primeiro contato', fase_cor: 255,
	},
	{
		codigo: 11, automatico: 'S', status: 'HISTORICO', mensagem: 'Alterada a fase do lead.', data: null, hora: null, data_alteracao: null, contato_telefonico: 'N',
		usuario_id: 4, usuario_nome: 'Bruno', lead_id: 8, lead_nome: 'Beatriz Demo', evento_id: null, evento_nome: null, midia_id: null, midia_nome: null,
		estrategia_id: null, estrategia_nome: null, fase_id: null, fase_nome: null, fase_cor: null,
	},
];

beforeEach(() => {
	mockConsultas.length = 0;
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockImplementation(async () => true);
	mockRotas = [
		[/SELECT COUNT\(\*\) total/, [{ total: 2 }]],
		[/SELECT n\.ID_AUDITORIA codigo/, LINHAS],
	];
});

describe('permissão', () => {
	test('sem a 443.01 responde 403 com o caminho da liberação e não consulta', async () => {
		negar('443.01');
		const res = await pedir(historico.index);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Aba CRM &gt; Cadastro &gt; 443 - Histórico de Leads &gt; Marcar Permitir (443.01)');
		expect(mockConsultas).toHaveLength(0);
	});

	test('o catálogo do filtro avançado também exige a 443.01', async () => {
		negar('443.01');
		const res = await pedir(historico.filtros);
		expect(res.statusCode).toBe(403);
	});

	test('com a 443.01 o catálogo traz campos, atalhos e colunas', async () => {
		const res = await pedir(historico.filtros);
		expect(res.statusCode).toBe(200);
		const campos = res.corpo.campos.map((c) => c.campo);
		expect(campos).toEqual(expect.arrayContaining(['mensagem', 'status', 'tipo', 'data_registro', 'lead_nome', 'contato_telefonico']));
		expect(res.corpo.colunas.find((c) => c.coluna === 'lead').fixa).toBe(true);
		expect(JSON.stringify(res.corpo)).not.toMatch(/n\.mensagem|l\.DESCRICAO/);
	});
});

describe('listagem', () => {
	test('devolve as linhas com a mensagem RTF convertida em texto', async () => {
		const res = await pedir(historico.index, { offset: 0, limit: 25 });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data[0]).toMatchObject({ codigo: 10, lead_id: 7, lead_nome: 'Larissa Demo', usuario: 'Ana', automatico: 'N', contato_telefonico: 'S', midia: 'Instagram' });
		expect(res.corpo.data[0].mensagem).toBe('Cliente pediu retorno na sexta');
		expect(res.corpo.data[1]).toMatchObject({ automatico: 'S', data: null, evento: '', fase_cor: 0 });
		expect(consultaDados().sql).toMatch(/\sJOIN principal\.crm_lead l ON l\.ID_LEAD = n\.LIG_ID_LEAD/);
		expect(consultaDados().sql).toMatch(/LIMIT 25 OFFSET 0/);
		expect(consultaDados().sql).toMatch(/ORDER BY n\.DATA_REGISTRO DESC, n\.HORA_REGISTRO DESC, n\.ID_AUDITORIA DESC/);
	});

	test('somente_total devolve só a contagem', async () => {
		const res = await pedir(historico.index, { somente_total: '1' });
		expect(res.corpo).toEqual({ total: 2 });
		expect(consultaDados()).toBeUndefined();
	});

	test('aplica os filtros da tela com replacements', async () => {
		await pedir(historico.index, {
			texto: '7', usuario: '3,4', evento: '2', midia: '1', estrategia: '5', lead: '7', tipo: 'manual', contato_telefonico: 'S',
			data_de: '2026-12-01', data_ate: '2026-12-31',
		});
		const { sql, repl } = consultaTotal();
		expect(sql).toMatch(/l\.DESCRICAO LIKE :texto OR n\.mensagem LIKE :texto OR n\.STATUS LIKE :texto OR l\.ID_LEAD = :numero/);
		expect(repl).toMatchObject({ texto: '%7%', numero: 7, f_usuario: [3, 4], f_evento: [2], f_midia: [1], f_estrategia: [5], f_lead: [7], data_de: '2026-12-01', data_ate: '2026-12-31' });
		expect(sql).toMatch(/n\.LIG_ID_USUARIO IN \(:f_usuario\)/);
		expect(sql).toMatch(/ev\.id_midia IN \(:f_midia\)/);
		expect(sql).toMatch(/NOT \(COALESCE\(n\.REGISTRO, 'False'\) = 'True'/);
		expect(sql).toMatch(/n\.CONTATO_TELEFONICO_EFETUADO = 'S'/);
		expect(sql).toMatch(/n\.DATA_REGISTRO >= :data_de/);
		expect(sql).toMatch(/n\.DATA_REGISTRO <= :data_ate AND n\.DATA_REGISTRO > '1900-01-01'/);
	});

	test('texto e datas inválidas não entram no SQL', async () => {
		await pedir(historico.index, { texto: "x' OR 1=1 --", data_de: '0000-00-00', data_ate: 'ontem', usuario: 'abc' });
		const { sql, repl } = consultaTotal();
		expect(sql).not.toContain("x' OR 1=1");
		expect(repl.texto).toBe("%x' OR 1=1 --%");
		expect(sql).not.toMatch(/:data_de|:data_ate|:f_usuario/);
	});

	test('tipo automático usa o REGISTRO do desktop ou o HISTORICO do MaestriaTech', async () => {
		await pedir(historico.index, { tipo: 'automatico' });
		expect(consultaTotal().sql).toMatch(/AND \(COALESCE\(n\.REGISTRO, 'False'\) = 'True' OR COALESCE\(n\.STATUS, ''\) = 'HISTORICO'\)/);
	});
});

describe('visibilidade', () => {
	test('sem 191.11 e 191.12: só os leads do usuário, sem vencidos e na empresa liberada', async () => {
		negar('191.11', '191.12');
		await pedir(historico.index);
		const { sql } = consultaTotal();
		expect(sql).toMatch(/l\.lig_id_responsavel = 3 OR l\.lig_id_operador = 3 OR l\.LIG_ID_CAPTADOR = 3 OR l\.LIG_ID_COLABORADOR = 3/);
		expect(sql).toMatch(/l\.data_vencimento < CURDATE\(\), 1, 0\) = 0/);
		expect(sql).toMatch(/ve\.LIG_ID_EMPRESA IN \(1\)/);
	});

	test('com 191.11 e 191.12 vale só a empresa da estratégia', async () => {
		await pedir(historico.index);
		const { sql } = consultaTotal();
		expect(sql).not.toMatch(/l\.lig_id_responsavel = 3/);
		expect(sql).not.toMatch(/CURDATE\(\), 1, 0\) = 0/);
		expect(sql).toMatch(/ve\.LIG_ID_EMPRESA IN \(1\)/);
	});
});

describe('filtro avançado, colunas e ordem', () => {
	test('filtro avançado válido entra no WHERE com os valores escapados', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'mensagem', operador: 'contem', valor: 'retorno' }, { campo: 'tipo', operador: 'em', valor: ['MANUAL'] }] });
		const res = await pedir(historico.index, { avancado });
		expect(res.statusCode).toBe(200);
		expect(consultaTotal().sql).toMatch(/n\.mensagem LIKE '%retorno%'/);
		expect(consultaTotal().sql).toMatch(/IN \('MANUAL'\)/);
	});

	test('filtro avançado inválido responde 422', async () => {
		const res = await pedir(historico.index, { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(1);
		const ruim = await pedir(historico.index, { avancado: '{quebrado' });
		expect(ruim.statusCode).toBe(422);
	});

	test('colunas extras do catálogo entram no SELECT e ordenam; chaves fora do catálogo são ignoradas', async () => {
		await pedir(historico.index, { colunas: 'lead,vendedor,situacao_lead,DROP', ordem: JSON.stringify([{ campo: 'vendedor', ordem: 'asc' }]) });
		const { sql } = consultaDados();
		expect(sql).toMatch(/col_vendedor/);
		expect(sql).toMatch(/TRIM\(si\.DESCRICAO\) col_situacao_lead/);
		expect(sql).not.toMatch(/DROP/);
		expect(sql).toMatch(/ORDER BY `col_vendedor` ASC/);
	});

	test('ordem pela data e hora segue a direção nas duas colunas', async () => {
		await pedir(historico.index, { ordem: JSON.stringify([{ campo: 'data_hora', ordem: 'asc' }]) });
		expect(consultaDados().sql).toMatch(/ORDER BY n\.DATA_REGISTRO ASC, n\.HORA_REGISTRO ASC, n\.ID_AUDITORIA ASC/);
	});

	test('ordem desconhecida usa a padrão', async () => {
		await pedir(historico.index, { ordem: JSON.stringify([{ campo: '1; DROP TABLE x', ordem: 'asc' }]) });
		expect(consultaDados().sql).toMatch(/ORDER BY n\.DATA_REGISTRO DESC/);
	});

	test('catálogos alinhados: toda coluna com dado ou sql, todo campo com sql', () => {
		Object.values(filtros.colunas()).forEach((c) => expect(c.dado || c.sql).toBeTruthy());
		Object.values(filtros.campos()).forEach((c) => expect(c.sql).toBeTruthy());
	});
});
