/*
 * CRM e BI > Leads, Etapa 4b (controllers/crm/lead_importacao.js), sem banco: o sq_principal responde por um roteador
 * de SQL e a gravação do lead (lead.montar / lead.gravarNovo, testados em lead.test.js) é simulada. Cobre telefones
 * (DDD padrão, 9 só em celular), datas, leitura da linha (avisos sem perder a linha), duplicidade (base e dentro do
 * arquivo), permissões (191.10 e 191.14, 191.02, 195.03: 403 com o caminho e nada gravado), 422 de configuração e de
 * limite, segundo plano acima de 1.000 linhas, indicações (404, 422 tudo ou nada, duplicado marcado) e os padrões do
 * evento (422, gravação e auditoria).
 * Rodar: npx jest test/crm/lead_importacao.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			return [[], 1];
		}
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
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste_lead' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 777), concluir: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({
	colunasExistentes: jest.fn(async (tabela, lista) => lista),
	empresaDoLogin: jest.fn(async () => ({ filial: 1 })),
}));
jest.mock('../../controllers/crm/lead_regras', () => ({
	...jest.requireActual('../../controllers/crm/lead_regras'),
	leadVisivel: jest.fn(async (req, id) => (Number(id) === 21 ? { id: 21, nome: 'Lead Indicador' } : null)),
	empresaDoLead: jest.fn(async (e) => Number(e) || 1),
	diasVencimento: jest.fn(async () => 30),
}));
jest.mock('../../controllers/crm/lead', () => {
	const real = jest.requireActual('../../controllers/crm/lead');
	return {
		...real,
		montar: jest.fn(async (req, corpo) => ({ problemas: corpo.nome ? [] : ['Informe o nome.'], colunas: { DESCRICAO: corpo.nome }, corpo })),
		gravarNovo: jest.fn(),
		usuarioDoDesktop: jest.fn(async () => 3),
		registrarHistorico: jest.fn(async () => {}),
		situacaoDoLead: jest.fn(async (s) => Number(s) === 55),
	};
});
jest.mock('../../controllers/crm/lead_filtros', () => ({
	listas: jest.fn(async () => ({ estrategias: [{ valor: 10, texto: 'Prospecção' }], situacoes: [{ valor: 55, texto: 'Lead novo' }] })),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const lead = require('../../controllers/crm/lead');
const imp = require('../../controllers/crm/lead_importacao');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));
const CONFIG = { evento: 2, estrategia: 10, fase: 52, situacao: 55, duplicados: 'ignorar' };
// Já existe o lead 21 com o e-mail ana@exemplo.com.br e o telefone (43)99876-0001
const ROTAS = () => [
	[/DDD_PADRAO_IMPORTACAO_LEADS/, [{ ddd: '43' }]],
	[/FROM crm_estrategia WHERE ID_ESTRATEGIA/, [{ empresa: 1, id: 10 }]],
	[/FROM principal\.crm_estrategia WHERE ID_ESTRATEGIA/, [{ empresa: 1, id: 10 }]],
	[/WHERE EMAIL IN/, (r) => (r.p.includes('ana@exemplo.com.br') ? [{ codigo: 21, nome: 'Ana Existente', email: 'ana@exemplo.com.br' }] : [])],
	[/WHERE CPF_CNPJ IN/, []],
	[/NUM_TELEFONE IN/, (r) => (r.v.includes('(43)99876-0001') ? [{ codigo: 21, nome: 'Ana Existente', fone: '(43)99876-0001' }] : [])],
	[/SELECT LIG_ID_EVENTO e FROM/, [{ e: 1 }]],
	[/FROM principal\.crm_lead_eventos/, []],
	[/FROM principal\.crm_eventos WHERE id/, (r) => (Number(r.evento) === 2 ? [{ id: 2, descricao: 'Feira' }] : [])],
	[/crm_parametros_evento pe/, []],
	[/FROM principal\.crm_estrategia_fase f/, [{ estrategia: 10, codigo: 52, descricao: 'Primeiro contato' }]],
	[/FROM principal\.crm_estrategia_fase WHERE/, (r) => (Number(r.fase) === 52 ? [{ x: 1 }] : [])],
	[/FROM principal\.crm_estrategia WHERE ID_ESTRATEGIA/, [{ id: 10 }]],
];

let proximoId;
beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	mockRotas = ROTAS();
	proximoId = 100;
	helper.verificarPermissao.mockImplementation(async () => true);
	lead.gravarNovo.mockImplementation(async () => { proximoId += 1; return proximoId; });
	lead.montar.mockImplementation(async (req, corpo) => ({ problemas: corpo.nome ? [] : ['Informe o nome.'], colunas: { DESCRICAO: corpo.nome }, corpo }));
});

describe('telefones e datas da planilha', () => {
	test('sem DDD usa o DDD padrão e põe o 9 só no celular', () => {
		expect(imp.normalizarTelefone('98765432', '43')).toMatchObject({ digitos: '43998765432', tipo: 'CELULAR' });
		expect(imp.normalizarTelefone('33224455', '44')).toMatchObject({ digitos: '4433224455', tipo: 'RESIDENCIAL' });
	});
	test('tira o +55 e o 0 da operadora; celular antigo de 10 dígitos ganha o 9', () => {
		expect(imp.normalizarTelefone('+55 (43) 99876-5432', '')).toMatchObject({ digitos: '43998765432' });
		expect(imp.normalizarTelefone('043 99876-5432', '')).toMatchObject({ digitos: '43998765432' });
		expect(imp.normalizarTelefone('4398765432', '')).toMatchObject({ digitos: '43998765432', tipo: 'CELULAR' });
	});
	test('sem DDD e sem DDD padrão, ou com poucos dígitos: erro', () => {
		expect(imp.normalizarTelefone('98765432', '').erro).toMatch(/sem DDD/);
		expect(imp.normalizarTelefone('12345', '43').erro).toMatch(/poucos dígitos/);
		expect(imp.normalizarTelefone('', '43')).toEqual({ vazio: true });
	});
	test('datas em dd/mm/aaaa, ISO e número de série do Excel; data impossível é null', () => {
		expect(imp.normalizarData('05/03/1990')).toBe('1990-03-05');
		expect(imp.normalizarData('1990-03-05')).toBe('1990-03-05');
		expect(imp.normalizarData('32937')).toBe('1990-03-05');
		expect(imp.normalizarData('31/02/1990')).toBeNull();
		expect(imp.normalizarData('')).toBe('');
	});
});

describe('leitura da linha', () => {
	test('CPF, e-mail e UF inválidos viram aviso e a linha continua', () => {
		const l = imp.lerLinha({ nome: 'Bia Teste', cpf_cnpj: '111.111.111-12', email: 'sem-arroba', uf: 'Paraná' }, '43');
		expect(l.problemas).toEqual([]);
		expect(l.avisos.join(' | ')).toMatch(/CPF\/CNPJ.*inválido.*e-mail.*inválido.*UF.*inválida/);
		expect(l.dados.cpf_cnpj).toBeUndefined();
		expect(l.dados.email).toBeUndefined();
	});
	test('CPF que perdeu os zeros da frente no Excel é completado', () => {
		// 01234567890 é um CPF válido de teste
		const l = imp.lerLinha({ nome: 'Caio', cpf_cnpj: '1234567890' }, '43');
		expect(l.dados.cpf_cnpj).toBe('01234567890');
		expect(l.dados.tipo_pessoa).toBe('FISICA');
	});
	test('sem nome é erro da linha; telefones repetidos entram uma vez', () => {
		expect(imp.lerLinha({ email: 'x@y.com' }, '43').problemas).toEqual(['sem o nome']);
		const l = imp.lerLinha({ nome: 'Duda', telefone: '43998765432', telefone2: '(43) 99876-5432' }, '43');
		expect(l.dados.contatos).toHaveLength(1);
	});
	test('duplicado dentro do próprio arquivo é achado pela linha anterior', () => {
		const lidas = [{ numero: 1, ...imp.lerLinha({ nome: 'Eva', email: 'eva@exemplo.com.br' }, '43') }, { numero: 2, ...imp.lerLinha({ nome: 'Eva 2', email: 'EVA@exemplo.com.br' }, '43') }];
		const indice = { porEmail: new Map(), porDoc: new Map(), porFone: new Map() };
		const r = imp.classificar(lidas, indice, 'ignorar');
		expect(r.map((x) => x.situacao)).toEqual(['novo', 'ignorado']);
		expect(r[1].duplicado.motivo).toBe('mesmo e-mail');
	});
});

describe('importação: permissões e validação', () => {
	test.each(['191.10', '191.14'])('sem a %s: 403 com o caminho e nada gravado', async (codigo) => {
		negar(codigo);
		const res = await pedir(imp.importar, { body: { configuracao: CONFIG, linhas: [{ nome: 'Fábio' }] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(`(${codigo})`);
		expect(lead.gravarNovo).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});
	test('configuração inválida: 422 com todos os problemas', async () => {
		lead.montar.mockResolvedValueOnce({ problemas: ['Escolha o evento.', 'Escolha a fase.'], colunas: {} });
		const res = await pedir(imp.previa, { body: { configuracao: { ...CONFIG, duplicados: 'outro' }, linhas: [{ nome: 'Gil' }] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escolha o que fazer com os leads que já existem.', 'Escolha o evento.', 'Escolha a fase.']);
	});
	test('acima do limite de linhas ou sem linhas: 422', async () => {
		const muitas = Array.from({ length: imp.LIMITE_LINHAS + 1 }, (_, i) => ({ nome: `L${i}` }));
		expect((await pedir(imp.previa, { body: { configuracao: CONFIG, linhas: muitas } })).statusCode).toBe(422);
		expect((await pedir(imp.previa, { body: { configuracao: CONFIG, linhas: [] } })).statusCode).toBe(422);
	});
});

describe('prévia e gravação', () => {
	const LINHAS = [
		{ linha: 2, nome: 'Hugo Novo', email: 'hugo@exemplo.com.br', telefone: '98765000' },
		{ linha: 3, nome: 'Ana de Novo', email: 'ANA@exemplo.com.br' },
		{ linha: 4, email: 'sem-nome@exemplo.com.br' },
		{ linha: 5, nome: 'Ana pelo telefone', telefone: '(43) 99876-0001' },
	];
	test('prévia: novo, duplicado pelo e-mail e pelo telefone, erro sem nome; nada gravado', async () => {
		const res = await pedir(imp.previa, { body: { configuracao: { ...CONFIG, duplicados: 'evento' }, linhas: LINHAS } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.linhas.map((l) => l.situacao)).toEqual(['novo', 'evento', 'erro', 'evento']);
		expect(res.corpo.linhas[3].duplicado).toMatchObject({ codigo: 21, motivo: 'mesmo telefone' });
		expect(res.corpo.ddd).toBe('43');
		expect(res.corpo.na_hora).toBe(true);
		expect(mockGravacoes).toHaveLength(0);
		expect(lead.gravarNovo).not.toHaveBeenCalled();
	});
	test('importar com "evento": cria o novo, acrescenta o evento ao que existe e registra a auditoria', async () => {
		const res = await pedir(imp.importar, { body: { configuracao: { ...CONFIG, duplicados: 'evento' }, linhas: LINHAS.slice(0, 3) } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ segundo_plano: false, criados: 1, eventos: 1, erros: 1 });
		expect(lead.gravarNovo).toHaveBeenCalledTimes(1);
		expect(lead.gravarNovo.mock.calls[0][1].corpo.contatos[0]).toMatchObject({ telefone: '(43)99876-5000', tipo: 'CELULAR' });
		expect(gravou(/INSERT INTO principal\.crm_lead_eventos/)[0].repl).toMatchObject({ lead: 21, evento: 2 });
		expect(auditoria.registrarLote).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ tabela: 'crm_lead', acao: 'I', registroId: 101 })]);
	});
	test('importar com "criar": o duplicado é cadastrado marcado com o lead de origem', async () => {
		const res = await pedir(imp.importar, { body: { configuracao: { ...CONFIG, duplicados: 'criar' }, linhas: [LINHAS[1]] } });
		expect(res.corpo).toMatchObject({ duplicados: 1, criados: 0 });
		expect(lead.montar.mock.calls.at(-1)[1].duplicado_de).toBe(21);
	});
	test('acima de 1.000 linhas: 202, notificação em processamento e concluída no fim', async () => {
		const linhas = Array.from({ length: imp.LIMITE_NA_HORA + 1 }, (_, i) => ({ nome: `Lead ${i}` }));
		const res = await pedir(imp.importar, { body: { configuracao: CONFIG, linhas } });
		expect(res.statusCode).toBe(202);
		expect(res.corpo).toMatchObject({ segundo_plano: true, notificacao: 777 });
		expect(notificacao.criar).toHaveBeenCalledWith(3, expect.objectContaining({ situacao: 'P' }));
		await new Promise((r) => setTimeout(r, 50));
		expect(notificacao.concluir).toHaveBeenCalledWith(777, expect.objectContaining({ situacao: 'C' }));
		expect(lead.gravarNovo).toHaveBeenCalledTimes(imp.LIMITE_NA_HORA + 1);
	});
});

describe('indicações', () => {
	const corpo = { evento: 2, estrategia: 10, fase: 52, indicacoes: [{ nome: 'Ivo Indicado', telefone: '98765111' }, { nome: 'Ana repetida', email: 'ana@exemplo.com.br' }] };
	test('sem a 191.02: 403 e nada gravado', async () => {
		negar('191.02');
		const res = await pedir(imp.indicacoes, { params: { id: 21 }, body: corpo });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(191.02)');
		expect(lead.gravarNovo).not.toHaveBeenCalled();
	});
	test('lead que o usuário não vê: 404', async () => {
		expect((await pedir(imp.indicacoes, { params: { id: 99 }, body: corpo })).statusCode).toBe(404);
	});
	test('uma linha inválida: 422 com todas e nenhuma gravada', async () => {
		const res = await pedir(imp.indicacoes, { params: { id: 21 }, body: { ...corpo, indicacoes: [{ telefone: '98765111' }, { nome: 'Juca', telefone: '123' }] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Indicação 1: Informe o nome.', expect.stringMatching(/^Indicação 2: telefone/)]));
		expect(lead.gravarNovo).not.toHaveBeenCalled();
	});
	test('cria os indicados com quem indicou, marca o duplicado e registra histórico e auditoria', async () => {
		const res = await pedir(imp.indicacoes, { params: { id: 21 }, body: corpo });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.criados).toEqual([{ codigo: 101, nome: 'Ivo Indicado', duplicado_de: null }, { codigo: 102, nome: 'Ana repetida', duplicado_de: 21 }]);
		const primeiro = lead.montar.mock.calls[0][1];
		expect(primeiro).toMatchObject({ indicado_por: 21, operador: 3, captador: 3 });
		expect(primeiro.observacao).toMatch(/^Contato indicado por 21 - Lead Indicador/);
		expect(lead.gravarNovo.mock.calls[1][1].colunas.LEAD_DUPLICIDADE_ORIGEM_ID).toBe(21);
		expect(lead.registrarHistorico).toHaveBeenCalledWith(21, 3, [expect.stringMatching(/^Indicou 2 lead/)]);
		expect(auditoria.registrarLote).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining([expect.objectContaining({ registroId: 102, acao: 'I' })]));
	});
});

describe('padrões para leads do evento', () => {
	test('sem a 195.03: 403 e nada gravado', async () => {
		negar('195.03');
		const res = await pedir(imp.gravarPadroesEvento, { params: { id: 2 }, body: { estrategia: 10, fase: 52, situacao: 55 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(195.03)');
		expect(mockGravacoes).toHaveLength(0);
	});
	test('evento que não existe: 404', async () => {
		expect((await pedir(imp.gravarPadroesEvento, { params: { id: 9 }, body: { estrategia: 10 } })).statusCode).toBe(404);
	});
	test('fase fora da estratégia e situação que não é de lead: 422 com os dois', async () => {
		const res = await pedir(imp.gravarPadroesEvento, { params: { id: 2 }, body: { estrategia: 10, fase: 99, situacao: 60 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['A fase escolhida não faz parte da estratégia.', 'A situação escolhida não está marcada como "situação do lead" no cadastro de Status.']);
		expect(mockGravacoes).toHaveLength(0);
	});
	test('grava os campos marcados e registra a auditoria no evento', async () => {
		const res = await pedir(imp.gravarPadroesEvento, { params: { id: 2 }, body: { estrategia: 10, fase: 52, situacao: 55, campos: ['email', 'telefone'] } });
		expect(res.statusCode).toBe(200);
		const g = gravou(/INSERT INTO principal\.crm_parametros_evento/)[0];
		expect(g.repl).toMatchObject({ evento: 2, estrategia: 10, fase: 52, situacao: 55, EMAIL: 'S', TELEFONE: 'S', CPF_CNPJ: 'N' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_eventos', registroId: 2, acao: 'A' }));
	});
	test('leitura sem 195.01 nem 191.10: 403', async () => {
		negar('195.01', '191.10');
		expect((await pedir(imp.lerPadroesEvento, { params: { id: 2 } })).statusCode).toBe(403);
	});
});
