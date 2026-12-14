/*
 * CRM e BI > Leads (controllers/crm/lead.js, 191), sem banco: o sq_principal responde por um roteador de SQL com os
 * leads em memória. Cobre permissões (403 com o caminho), visibilidade (191.11 leads de outros, 191.12 vencidos e a
 * empresa da estratégia: 404), validação (422 com todos os problemas), fase (manual, convertido, quem pode, encerra e
 * volta), notas com situação, retorno, atribuição (manter, situação padrão, fase do vendedor, tudo ou nada),
 * duplicidade, conversão (cliente existente, já convertido, cliente de outro lead), exclusão (vínculos e confirmação
 * das tarefas) e a auditoria.
 * Rodar: npx jest test/crm/lead.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 1];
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
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
}));
jest.mock('../../utils/parametros_cliente', () => ({
	colunasExistentes: jest.fn(async (tabela, lista) => lista),
	empresaDoLogin: jest.fn(async () => ({ filial: 1 })),
}));
jest.mock('../../controllers/crm/oportunidade_tarefas', () => ({
	disponivel: jest.fn(async () => true),
	contar: jest.fn(async () => 0),
	excluir: jest.fn(async () => ({ quantidade: 0, concluir: async () => {} })),
	resumoDeVarias: jest.fn(async () => ({})),
}));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso } = require('../../utils/usos');
const tarefasCrm = require('../../controllers/crm/oportunidade_tarefas');
const lead = require('../../controllers/crm/lead');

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
// Nega as funções passadas (as demais ficam liberadas)
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));
const doisDigitos = (n) => String(n).padStart(2, '0');
const diaMais = (dias) => {
	const d = new Date();
	d.setDate(d.getDate() + dias);
	return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
};

// Estratégia 5 (empresa 1): fases 31 e 32 abertas, 33 encerra, 34 não pode ser escolhida à mão; 8 é da empresa 2
const FASES = {
	5: [
		{ codigo: 31, descricao: 'Primeiro contato', cor: 0, prioridade: 1, manual: 1, encerra: 0 },
		{ codigo: 32, descricao: 'Qualificação', cor: 0, prioridade: 2, manual: 1, encerra: 0 },
		{ codigo: 33, descricao: 'Venda concluída', cor: 0, prioridade: 3, manual: 1, encerra: 1 },
		{ codigo: 34, descricao: 'Aguardando integração', cor: 0, prioridade: 4, manual: 0, encerra: 0 },
	],
	6: [{ codigo: 41, descricao: 'Contato inicial', cor: 0, prioridade: 1, manual: 1, encerra: 0 }, { codigo: 32, descricao: 'Qualificação', cor: 0, prioridade: 2, manual: 1, encerra: 0 }],
	8: [{ codigo: 31, descricao: 'Primeiro contato', cor: 0, prioridade: 1, manual: 1, encerra: 0 }],
};
const ESTRATEGIAS = { 5: { id: 5, empresa: 1, descricao: 'Venda consultiva', ativo: 'S' }, 6: { id: 6, empresa: 1, descricao: 'Venda rápida', ativo: 'S' }, 7: { id: 7, empresa: 1, descricao: 'Antiga', ativo: 'N' }, 8: { id: 8, empresa: 2, descricao: 'Outra empresa', ativo: 'S' } };
const SITUACOES = { 70: 'Lead em atendimento', 71: 'Lead encerrado', 72: 'Lead novo' };
const VENDEDORES = { 3: 'Usuário Três', 5: 'Vendedora Cinco', 7: 'Vendedor Sete', 8: 'Operador Oito', 9: 'Inativo Nove' };

const baseLead = (codigo, extra = {}) => ({
	codigo, nome: `Lead ${codigo}`, tipo_pessoa: 'FISICA', cpf_cnpj: '', email: `lead${codigo}@exemplo.com`, nascimento: null, telefone: '(44)99999-0000',
	evento_id: 2, evento_nome: 'Feira', midia_id: 1, midia_nome: 'Eventos', estrategia_id: 5, estrategia_nome: 'Venda consultiva', empresa: 1,
	fase_id: 31, fase_nome: 'Primeiro contato', fase_cor: 0, fase_encerra: 'N', situacao_id: 72, situacao_nome: 'Lead novo', situacao_cor: 0,
	probabilidade: 'FRIA', vendedor_id: 3, vendedor_nome: 'Usuário Três', operador_id: null, operador_nome: null, captador_id: null, captador_nome: null,
	cadastrado_por_id: 3, cadastrado_por_nome: 'Usuário Três', indicado_por_id: null, indicado_por_nome: null, vencimento: diaMais(10), vencido: 0,
	convertido: 0, cliente_id: null, duplicado_de: null, retorno_usuario_id: null, retorno_usuario_nome: null, retorno_data_hora: null, retorno_concluido: 'N',
	data_cadastro: '2026-12-01', data_alteracao: null, data_atribuicao: null, data_conversao: null, data_termino: null,
	cep: '', endereco: '', bairro: '', cidade: 'Maringá', uf: 'PR', observacao: '', contatos: [{ id: 501, tipo: 'CELULAR', telefone: '(44)99999-0000', observacao: '' }],
	...extra,
});
let LEADS;
let CLIENTES; // clientes ligados a cada lead
let CAD_CLIE; // cadastro de clientes

/** Visibilidade montada por lead_regras.condicaoVisibilidade, aplicada ao lead em memória. */
function visivel(l, sql) {
	const m = /\.lig_id_responsavel = (\d+) OR/.exec(sql);
	if (m && ![l.vendedor_id, l.operador_id, l.captador_id, l.cadastrado_por_id].includes(Number(m[1]))) return false;
	if (/data_vencimento < CURDATE\(\), 1, 0\) = 0/.test(sql) && l.vencido) return false;
	if (/ve\.LIG_ID_EMPRESA IN \(1\)/.test(sql) && l.empresa && l.empresa !== 1) return false;
	return true;
}

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	tarefasCrm.contar.mockImplementation(async () => 0);
	LEADS = {
		10: baseLead(10),
		11: baseLead(11, { vendedor_id: 7, vendedor_nome: 'Vendedor Sete', cadastrado_por_id: 7 }),
		12: baseLead(12, { vencido: 1, vencimento: '2026-01-10' }),
		13: baseLead(13, { estrategia_id: 8, estrategia_nome: 'Outra empresa', empresa: 2 }),
		14: baseLead(14, { convertido: 1 }),
		15: baseLead(15, { vendedor_id: 7, operador_id: 8, cadastrado_por_id: 7 }),
		16: baseLead(16, { fase_id: 33, fase_nome: 'Venda concluída', fase_encerra: 'S', data_termino: '2026-12-05 10:00:00' }),
	};
	CLIENTES = { 14: [{ codigo: 200, nome: 'Cliente do Lead 14' }] };
	CAD_CLIE = { 200: { codigo: 200, nome: 'Cliente do Lead 14', lead: 14, lead_existe: 14 }, 201: { codigo: 201, nome: 'Cliente Livre', lead: null, lead_existe: null }, 202: { codigo: 202, nome: 'Cliente de lead apagado', lead: 999, lead_existe: null } };
	mockRotas = [
		[/SELECT l\.ID_LEAD codigo, TRIM\(l\.DESCRICAO\) nome, UPPER[\s\S]*WHERE l\.ID_LEAD = :id/, (r, sql) => {
			const l = LEADS[Number(r.id)];
			return l && visivel(l, sql) ? [{ ...l }] : [];
		}],
		[/SELECT l\.ID_LEAD id, TRIM\(l\.DESCRICAO\) nome, NULLIF/, (r, sql) => {
			const l = LEADS[Number(r.id)];
			return l && visivel(l, sql) ? [{ id: l.codigo, nome: l.nome, estrategia: l.estrategia_id, empresa: l.empresa }] : [];
		}],
		[/SELECT COUNT\(\*\) total FROM principal\.crm_lead l/, (r, sql) => [{ total: Object.values(LEADS).filter((l) => visivel(l, sql)).length }]],
		[/SELECT l\.ID_LEAD codigo, TRIM\(l\.DESCRICAO\) nome, UPPER[\s\S]*ORDER BY/, (r, sql) => Object.values(LEADS).filter((l) => visivel(l, sql)).map((l) => ({ ...l, col_notas: 2 }))],
		[/FROM principal\.crm_lead_contato c WHERE c\.LIG_ID_LEAD = :id ORDER BY/, (r) => (LEADS[r.id] ? LEADS[r.id].contatos.map((c) => ({ ...c })) : [])],
		[/FROM principal\.crm_lead_eventos e LEFT JOIN/, []],
		[/SELECT ID_CONTATO id FROM principal\.crm_lead_contato WHERE LIG_ID_LEAD = :lead/, (r) => (LEADS[r.lead] ? LEADS[r.lead].contatos.map((c) => ({ id: c.id })) : [])],
		[/FROM principal\.crm_estrategia_fase f LEFT JOIN publico\.cad_status st[\s\S]*WHERE f\.LIG_ID_ESTRATEGIA = :estrategia/, (r) => (FASES[r.estrategia] || []).map((f) => ({ ...f }))],
		[/FROM publico\.cad_clie c WHERE c\.LIG_ID_LEAD = :id/, (r) => CLIENTES[r.id] || []],
		[/FROM publico\.cad_clie c WHERE c\.CODIGO = :cliente/, (r) => (CAD_CLIE[r.cliente] ? [CAD_CLIE[r.cliente]] : [])],
		[/SELECT ID_LEAD id, UPPER\(COALESCE\(SITUACAO/, (r) => (LEADS[r.id] ? [{ id: Number(r.id), marcado: LEADS[r.id].convertido }] : [])],
		[/SELECT ID_LEAD id FROM principal\.crm_lead WHERE ID_LEAD = :(pedido|id)/, (r) => (LEADS[r.pedido || r.id] ? [{ id: Number(r.pedido || r.id) }] : [])],
		[/FROM principal\.crm_lead_auditoria n LEFT JOIN/, []],
		[/SELECT CODIGO FROM publico\.cad_vend WHERE CODIGO = :id/, (r) => [{ CODIGO: r.id }]],
		[/FROM publico\.cad_vend v WHERE CODIGO = :codigo/, (r) => (VENDEDORES[r.codigo] ? [{ codigo: Number(r.codigo), nome: VENDEDORES[r.codigo], ativo: Number(r.codigo) === 9 ? 'N' : 'S' }] : [])],
		[/SELECT SUPERVISOR s FROM publico\.cad_vend/, [{ s: 'N' }]],
		[/FROM principal\.crm_estrategia WHERE ID_ESTRATEGIA = :codigo/, (r) => (ESTRATEGIAS[r.codigo] ? [ESTRATEGIAS[r.codigo]] : [])],
		[/FROM principal\.crm_eventos WHERE id = :evento/, (r) => (Number(r.evento) === 2 ? [{ id: 2, ativo: 1 }] : Number(r.evento) === 4 ? [{ id: 4, ativo: 0 }] : [])],
		[/FROM publico\.cad_status WHERE CODIGO = :codigo AND/, (r) => (SITUACOES[r.codigo] ? [{ codigo: Number(r.codigo), descricao: SITUACOES[r.codigo] }] : [])],
		[/FROM principal\.crm_parametros WHERE EMPRESA_ID/, (r) => (Number(r.empresa) === 1 ? [{ estrategia: 5, evento: 2, fase_vendedor: 41, situacao_vendedor: 70, situacao_encerra: 71 }] : [])],
		[/crm_lead_dias_vencimento dias/, [{ dias: 10 }]],
	];
});

const corpoValido = (extra = {}) => ({
	nome: 'Maria Prospect', tipo_pessoa: 'F', email: 'maria@exemplo.com', evento: 2, estrategia: 5, fase: 31,
	contatos: [{ tipo: 'CELULAR', telefone: '44 98888-7777', observacao: 'WhatsApp' }], ...extra,
});

describe('permissões e visibilidade', () => {
	test.each([
		['consultar', '191.01', () => pedir(lead.index)],
		['cadastrar', '191.02', () => pedir(lead.create, { body: corpoValido() })],
		['alterar', '191.03', () => pedir(lead.update, { params: { id: 10 }, body: { nome: 'Outro' } })],
		['mudar a fase', '191.03', () => pedir(lead.mudarFase, { params: { id: 10 }, body: { fase: 32 } })],
		['incluir nota', '191.03', () => pedir(lead.incluirNota, { params: { id: 10 }, body: { mensagem: 'Ligou' } })],
		['excluir', '191.04', () => pedir(lead.delete, { params: { id: '10' } })],
		['converter', '191.07', () => pedir(lead.converter, { params: { id: 10 }, body: { cliente: 201 } })],
		['atribuir', '191.13', () => pedir(lead.atribuir, { body: { ids: [10], tipo: 'vendedor', vendedor: 5 } })],
		['agendar o retorno', '191.16', () => pedir(lead.retorno, { params: { id: 10 }, body: { usuario: 3, data_hora: '2026-12-20 10:00' } })],
	])('sem a permissão de %s: 403 com o caminho e nada gravado', async (_, codigo, chamar) => {
		negar(codigo);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(`(${codigo})`);
		expect(res.corpo.message).toContain('191 - CRM Lista de Leads');
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem a 191.11, só os leads em que é vendedor, operador, captador ou quem cadastrou (404 nos outros)', async () => {
		negar('191.11');
		expect((await pedir(lead.read, { params: { id: 11 } })).statusCode).toBe(404);
		expect((await pedir(lead.read, { params: { id: 10 } })).statusCode).toBe(200);
		const lista = await pedir(lead.index);
		expect(lista.corpo.data.map((l) => l.codigo)).not.toContain(11);
		expect(lista.corpo.data.map((l) => l.codigo)).toContain(10);
		negar();
		expect((await pedir(lead.read, { params: { id: 11 } })).statusCode).toBe(200);
	});

	test('sem a 191.12, o lead vencido fica de fora (404); com ela, aparece', async () => {
		negar('191.12');
		expect((await pedir(lead.read, { params: { id: 12 } })).statusCode).toBe(404);
		expect((await pedir(lead.resumo, { params: { id: 12 } })).statusCode).toBe(404);
		negar();
		const ok = await pedir(lead.read, { params: { id: 12 } });
		expect(ok.statusCode).toBe(200);
		expect(ok.corpo.vencido).toBe(true);
	});

	test('lead de estratégia de empresa não liberada: 404 na leitura, na fase e na nota', async () => {
		expect((await pedir(lead.read, { params: { id: 13 } })).statusCode).toBe(404);
		expect((await pedir(lead.mudarFase, { params: { id: 13 }, body: { fase: 31 } })).statusCode).toBe(404);
		expect((await pedir(lead.incluirNota, { params: { id: 13 }, body: { mensagem: 'x' } })).statusCode).toBe(404);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('listagem: linha com os nomes e os códigos em *_id, vencido/convertido booleanos e colunas extras', async () => {
		const res = await pedir(lead.index, { query: { colunas: 'lead,notas', limit: '10' } });
		expect(res.statusCode).toBe(200);
		const l = res.corpo.data.find((x) => x.codigo === 14);
		expect(l).toMatchObject({ estrategia: 'Venda consultiva', estrategia_id: 5, fase: 'Primeiro contato', fase_id: 31, convertido: true, vencido: false, col_notas: 2 });
	});

	test('filtro avançado inválido: 422', async () => {
		const res = await pedir(lead.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } });
		expect(res.statusCode).toBe(422);
	});

	test('opcoes: padrões do CRM da empresa e o que o usuário pode', async () => {
		negar('191.04', '191.17');
		mockRotas.unshift(
			[/FROM principal\.crm_estrategia e WHERE/, [{ valor: 5, texto: 'Venda consultiva', ativo: 'S', empresa: 1 }, { valor: 7, texto: 'Antiga (inativa)', ativo: 'N', empresa: 1 }]],
			[/WHERE f\.LIG_ID_ESTRATEGIA IN \(:ids\)/, FASES[5].map((f) => ({ ...f, estrategia: 5 }))],
		);
		const res = await pedir(lead.opcoes);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.estrategias).toHaveLength(1);
		expect(res.corpo.estrategias[0].fases.find((f) => f.codigo === 34)).toMatchObject({ manual: false, encerra: false });
		expect(res.corpo.padroes).toMatchObject({ dias_vencimento: 10, estrategia: 5, fase_vendedor: 41, situacao_vendedor: 70 });
		expect(res.corpo.pode).toMatchObject({ excluir: false, relatorios: false, alterar: true, atribuir: true });
	});
});

describe('cadastro', () => {
	test('422 com todos os problemas de uma vez', async () => {
		const res = await pedir(lead.create, { body: { nome: '', tipo_pessoa: 'F', cpf_cnpj: '123', email: 'sem-arroba', evento: 4, estrategia: 7, contatos: [{ tipo: 'FAX', telefone: '123' }] } });
		expect(res.statusCode).toBe(422);
		const erros = res.corpo.erros.join(' | ');
		expect(erros).toContain('Informe o nome do lead');
		expect(erros).toContain('CPF/CNPJ inválido');
		expect(erros).toContain('E-mail inválido');
		expect(erros).toContain('O evento 4 está inativo');
		expect(erros).toContain('A estratégia 7 está inativa');
		expect(erros).toContain('Telefone 1: escolha o tipo');
		expect(erros).toContain('Telefone 1: informe o telefone com DDD');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('fase fora da estratégia e estratégia de empresa não liberada: 422', async () => {
		expect((await pedir(lead.create, { body: corpoValido({ fase: 41 }) })).corpo.erros).toContain('A fase escolhida não faz parte da estratégia.');
		expect((await pedir(lead.create, { body: corpoValido({ estrategia: 8 }) })).corpo.erros.join()).toContain('não está liberada para você');
	});

	test('inclusão: tipo FISICA, probabilidade Fria, vencimento hoje + dias do parâmetro, telefone com máscara, histórico e auditoria', async () => {
		const res = await pedir(lead.create, { body: corpoValido({ duplicado_de: 10 }) });
		expect(res.statusCode).toBe(201);
		const [ins] = gravou(/INSERT INTO principal\.crm_lead \(/);
		expect(ins.repl).toMatchObject({
			DESCRICAO: 'Maria Prospect', TIPO_PESSOA: 'FISICA', PROBABILIDADE: 'FRIA', data_vencimento: diaMais(10), LIG_ID_COLABORADOR: 3,
			SITUACAO: 'False', LEAD_DUPLICIDADE_ORIGEM_ID: 10, DATA_TERMINO_EFETIVO: '0000-00-00 00:00:00', LIG_ID_FASE: 31,
		});
		const [contato] = gravou(/INSERT INTO principal\.crm_lead_contato/);
		expect(contato.repl).toMatchObject({ lead: 99, tipo: 'CELULAR', telefone: '(44)98888-7777', observacao: 'WhatsApp' });
		expect(gravou(/INSERT INTO principal\.crm_lead_auditoria[\s\S]*'HISTORICO'/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_lead', acao: 'I' }));
	});

	test('CNPJ alfanumérico: aceito, gravado com a máscara e em maiúsculas', async () => {
		const res = await pedir(lead.create, { body: corpoValido({ tipo_pessoa: 'J', cpf_cnpj: '12.abc.345/01de-35' }) });
		expect(res.statusCode).toBe(201);
		const [ins] = gravou(/INSERT INTO principal\.crm_lead \(/);
		expect(ins.repl).toMatchObject({ TIPO_PESSOA: 'JURIDICA', CPF_CNPJ: '12.ABC.345/01DE-35' });
		const erros = (await pedir(lead.create, { body: corpoValido({ tipo_pessoa: 'J', cpf_cnpj: '12.ABC.345/01DE-36' }) })).corpo.erros;
		expect(erros).toContain('CPF/CNPJ inválido.');
	});

	test('alteração: telefone retirado é apagado e o convertido (SITUACAO/DATA_CONVERSAO) não é mexido', async () => {
		const res = await pedir(lead.update, { params: { id: 14 }, body: { nome: 'Lead 14 com novo nome', contatos: [] } });
		expect(res.statusCode).toBe(200);
		const [upd] = gravou(/UPDATE principal\.crm_lead SET/);
		expect(upd.repl.DESCRICAO).toBe('Lead 14 com novo nome');
		expect(upd.sql).not.toMatch(/SITUACAO|DATA_CONVERSAO/);
		expect(gravou(/DELETE FROM principal\.crm_lead_contato[\s\S]*ID_CONTATO IN/)[0].repl.sair).toEqual([501]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_lead', acao: 'A', registroId: 14 }));
	});

	test('alteração da fase segue as regras da troca de fase (409 convertido, 403 quem não é dono, 422 não manual)', async () => {
		expect((await pedir(lead.update, { params: { id: 14 }, body: { fase: 32 } })).statusCode).toBe(409);
		expect((await pedir(lead.update, { params: { id: 15 }, body: { fase: 32 } })).statusCode).toBe(403);
		expect((await pedir(lead.update, { params: { id: 10 }, body: { fase: 34 } })).statusCode).toBe(422);
		expect(mockGravacoes).toHaveLength(0);
	});
});

describe('fase', () => {
	test('fase que encerra: término e a situação "ao encerrar" do parâmetro, com o histórico', async () => {
		const res = await pedir(lead.mudarFase, { params: { id: 10 }, body: { fase: 33 } });
		expect(res.statusCode).toBe(200);
		const [upd] = gravou(/UPDATE principal\.crm_lead SET/);
		expect(upd.repl.LIG_ID_FASE).toBe(33);
		expect(upd.repl.DATA_TERMINO_EFETIVO).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
		expect(upd.repl.status_lead).toBe(71);
		const historico = gravou(/INSERT INTO principal\.crm_lead_auditoria/).map((g) => g.repl.mensagem);
		expect(historico).toEqual(['Alterada a fase do lead para: Venda concluída', 'Alterada a situação do lead para: Lead encerrado']);
	});

	test('voltar de uma fase que encerra para uma aberta limpa o término', async () => {
		await pedir(lead.mudarFase, { params: { id: 16 }, body: { fase: 32 } });
		expect(gravou(/UPDATE principal\.crm_lead SET/)[0].repl.DATA_TERMINO_EFETIVO).toBe('0000-00-00 00:00:00');
	});

	test('convertido 409, fase não manual 422, fora da estratégia 422', async () => {
		expect((await pedir(lead.mudarFase, { params: { id: 14 }, body: { fase: 32 } })).statusCode).toBe(409);
		const manual = await pedir(lead.mudarFase, { params: { id: 10 }, body: { fase: 34 } });
		expect(manual.statusCode).toBe(422);
		expect(manual.corpo.message).toContain('Definir fase manualmente');
		expect((await pedir(lead.mudarFase, { params: { id: 10 }, body: { fase: 41 } })).statusCode).toBe(422);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('quem pode: o vendedor/operador do lead, ou supervisor; o lead sem os dois, qualquer um com a 191.03', async () => {
		expect((await pedir(lead.mudarFase, { params: { id: 15 }, body: { fase: 32 } })).statusCode).toBe(403);
		expect((await pedir(lead.mudarFase, { params: { id: 15 }, userId: 8, body: { fase: 32 } })).statusCode).toBe(200);
		expect((await pedir(lead.mudarFase, { params: { id: 15 }, supervisor: 'S', body: { fase: 32 } })).statusCode).toBe(200);
		LEADS[11] = baseLead(11, { vendedor_id: null, operador_id: null, cadastrado_por_id: 7 });
		expect((await pedir(lead.mudarFase, { params: { id: 11 }, body: { fase: 32 } })).statusCode).toBe(200);
	});
});

describe('notas e retorno', () => {
	test('nota sem texto: 422; com situação: muda a situação do lead com histórico, na transação', async () => {
		expect((await pedir(lead.incluirNota, { params: { id: 10 }, body: { mensagem: ' ' } })).statusCode).toBe(422);
		const res = await pedir(lead.incluirNota, { params: { id: 10 }, body: { mensagem: 'Pediu retorno amanhã', situacao: 70, contato_telefonico: 'S' } });
		expect(res.statusCode).toBe(201);
		const [nota, historico] = gravou(/INSERT INTO principal\.crm_lead_auditoria/);
		expect(nota.repl).toMatchObject({ lead: 10, status: 'Lead em atendimento', mensagem: 'Pediu retorno amanhã', contato: 'S' });
		expect(historico.repl.mensagem).toBe('Alterada a situação do lead para: Lead em atendimento');
		expect(gravou(/UPDATE principal\.crm_lead SET status_lead/)[0].repl.situacao).toBe(70);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_lead', acao: 'A' }));
	});

	test('situação que não é de lead: 422', async () => {
		const res = await pedir(lead.incluirNota, { params: { id: 10 }, body: { mensagem: 'x', situacao: 99 } });
		expect(res.statusCode).toBe(422);
	});

	test('retorno: 422 sem responsável e data; grava responsável, data/hora e histórico', async () => {
		const ruim = await pedir(lead.retorno, { params: { id: 10 }, body: {} });
		expect(ruim.statusCode).toBe(422);
		expect(ruim.corpo.erros).toHaveLength(2);
		const ok = await pedir(lead.retorno, { params: { id: 10 }, body: { usuario: 5, data_hora: '2026-12-20T14:30', concluido: 'N' } });
		expect(ok.statusCode).toBe(200);
		expect(gravou(/UPDATE principal\.crm_lead SET USUARIO_RETORNO_ID/)[0].repl).toMatchObject({ resp: 5, data: '2026-12-20 14:30:00', concluido: 'N' });
		expect(gravou(/INSERT INTO principal\.crm_lead_auditoria/)[0].repl.mensagem).toContain('5 - Vendedora Cinco');
	});
});

describe('atribuição', () => {
	test('vendedor: situação padrão do vendedor e data da atribuição; o resto mantido', async () => {
		const res = await pedir(lead.atribuir, { body: { ids: [10, 15], tipo: 'vendedor', vendedor: 5 } });
		expect(res.statusCode).toBe(200);
		const upds = gravou(/UPDATE principal\.crm_lead SET/);
		expect(upds).toHaveLength(2);
		expect(upds[0].repl).toMatchObject({ lig_id_responsavel: 5, status_lead: 70 });
		expect(upds[0].repl.data_atribuicao).toBeDefined();
		for (const campo of ['PROBABILIDADE', 'data_vencimento', 'LIG_ID_FASE', 'LIG_ID_ESTRATEGIA']) expect(upds[0].repl[campo]).toBeUndefined();
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});

	test('estratégia trocada sem fase: fase do vendedor (parâmetro) se for da estratégia, senão a primeira', async () => {
		await pedir(lead.atribuir, { body: { ids: [10], tipo: 'vendedor', vendedor: 5, estrategia: 6 } });
		expect(gravou(/UPDATE principal\.crm_lead SET/)[0].repl).toMatchObject({ LIG_ID_ESTRATEGIA: 6, LIG_ID_FASE: 41 });
	});

	test('operador/captador não muda o vencimento (só se informado) nem a situação', async () => {
		await pedir(lead.atribuir, { body: { ids: [10], tipo: 'operador_captador', operador: 8 } });
		const [upd] = gravou(/UPDATE principal\.crm_lead SET/);
		expect(upd.repl).toMatchObject({ lig_id_operador: 8 });
		expect(upd.repl.data_vencimento).toBeUndefined();
		expect(upd.repl.status_lead).toBeUndefined();
		expect(upd.repl.LIG_ID_CAPTADOR).toBeUndefined();
	});

	test('tudo ou nada: lead fora da visibilidade 404, convertido com fase mudando 409, inativo 422 — nada gravado', async () => {
		negar('191.11');
		expect((await pedir(lead.atribuir, { body: { ids: [10, 11], tipo: 'vendedor', vendedor: 5 } })).statusCode).toBe(404);
		negar();
		expect((await pedir(lead.atribuir, { body: { ids: [10, 14], tipo: 'vendedor', vendedor: 5, fase: 32 } })).statusCode).toBe(409);
		expect((await pedir(lead.atribuir, { body: { ids: [10], tipo: 'vendedor', vendedor: 9 } })).statusCode).toBe(422);
		expect((await pedir(lead.atribuir, { body: { ids: [10], tipo: 'operador_captador' } })).statusCode).toBe(422);
		expect(mockGravacoes).toHaveLength(0);
	});
});

describe('duplicidade', () => {
	test('mesmo e-mail (sem maiúsculas), CPF/CNPJ ou telefone (dígitos), com o motivo e quantos o usuário não vê', async () => {
		let sqlVisivel = '';
		mockRotas.unshift(
			[/SELECT COUNT\(\*\) qtd FROM principal\.crm_lead l LEFT JOIN principal\.crm_eventos ev/, (r, sql) => [{ qtd: /lig_id_responsavel = 3/.test(sql) ? 1 : 3 }]],
			[/doc, .*convertido,[\s\S]*fones/, (r, sql) => {
				sqlVisivel = sql;
				return [{ codigo: 10, nome: 'Lead 10', email: 'LEAD10@exemplo.com', telefone: '(44)99999-0000', doc: '', convertido: 0, fones: '44999990000' }];
			}],
		);
		negar('191.11');
		const res = await pedir(lead.duplicidade, { body: { email: 'lead10@EXEMPLO.com', telefones: ['(44) 99999-0000'], ignorar: 50 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data[0]).toMatchObject({ codigo: 10, motivo: 'mesmo e-mail, mesmo telefone' });
		expect(res.corpo.outros).toBe(2);
		expect(sqlVisivel).toContain('l.ID_LEAD <> :ignorar');
	});

	test('CNPJ alfanumérico: compara sem pontuação e em maiúsculas', async () => {
		let consulta = null;
		mockRotas.unshift([/SELECT COUNT\(\*\) qtd FROM principal\.crm_lead l LEFT JOIN principal\.crm_eventos ev/, [{ qtd: 1 }]], [/doc, .*convertido,[\s\S]*fones/, (r, sql) => {
			consulta = { r, sql };
			return [{ codigo: 11, nome: 'Lead 11', email: '', telefone: '', doc: '12ABC34501DE35', convertido: 0, fones: '' }];
		}]);
		const res = await pedir(lead.duplicidade, { body: { cpf_cnpj: '12.abc.345/01de-35' } });
		expect(res.corpo.data[0]).toMatchObject({ codigo: 11, motivo: 'mesmo CPF/CNPJ' });
		expect(consulta.sql).toMatch(/UPPER\(REPLACE/);
		expect(consulta.r.documento).toBe('12ABC34501DE35');
	});

	test('sem e-mail, documento nem telefone: nada a procurar', async () => {
		const res = await pedir(lead.duplicidade, { body: { nome: 'Só o nome' } });
		expect(res.corpo).toEqual({ data: [], outros: 0 });
	});
});

describe('conversão', () => {
	test('cliente existente: liga o cliente, marca convertido com data e histórico', async () => {
		const res = await pedir(lead.converter, { params: { id: 10 }, body: { cliente: 201 } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/UPDATE publico\.cad_clie SET LIG_ID_LEAD/)[0].repl).toEqual({ lead: 10, cliente: 201 });
		expect(gravou(/UPDATE principal\.crm_lead SET SITUACAO = 'True', DATA_CONVERSAO = CURDATE\(\)/)).toHaveLength(1);
		expect(gravou(/INSERT INTO principal\.crm_lead_auditoria/)[0].repl.mensagem).toBe('Lead convertido no cliente: 201 - Cliente Livre');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_lead', registroId: 10 }));
	});

	test('cliente de lead que não existe mais pode ser usado', async () => {
		expect((await pedir(lead.converter, { params: { id: 10 }, body: { cliente: 202 } })).statusCode).toBe(200);
	});

	test('lead já convertido 409; cliente ligado a outro lead 409; cliente inexistente 422', async () => {
		const ja = await pedir(lead.converter, { params: { id: 14 }, body: { cliente: 201 } });
		expect(ja.statusCode).toBe(409);
		expect(ja.corpo.message).toContain('200 - Cliente do Lead 14');
		expect((await pedir(lead.converter, { params: { id: 10 }, body: { cliente: 200 } })).statusCode).toBe(409);
		expect((await pedir(lead.converter, { params: { id: 10 }, body: { cliente: 999 } })).statusCode).toBe(422);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('convertido também quando só há o cliente ligado (SITUACAO False)', async () => {
		CLIENTES[10] = [{ codigo: 201, nome: 'Cliente Livre' }];
		expect((await pedir(lead.converter, { params: { id: 10 }, body: { cliente: 201 } })).statusCode).toBe(409);
	});
});

describe('exclusão', () => {
	test('tudo ou nada: um lead com vínculo impede todos (409 com o que o usa)', async () => {
		emUso.mockImplementation(async (usos, { codigo }) => (Number(codigo) === 14 ? ['1 cliente(s) convertido(s)'] : []));
		const res = await pedir(lead.delete, { params: { id: '10,14' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['14 - Lead 14: 1 cliente(s) convertido(s)']);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('os vínculos conferidos incluem cliente, oportunidade, orçamento, agenda, chamada, SMS, tarefa antiga e indicados', () => {
		const nomes = lead.USOS().map((u) => u.nome).join(' ');
		for (const t of ['cliente', 'oportunidade', 'orçamento', 'agenda', 'chamada', 'SMS', 'tarefa(s) antiga', 'indicado']) expect(nomes).toContain(t);
	});

	test('com tarefas: 409 confirmar_tarefas até vir ?tarefas=1; depois apaga tudo na transação, com auditoria', async () => {
		tarefasCrm.contar.mockImplementation(async () => 2);
		const pergunta = await pedir(lead.delete, { params: { id: '10' } });
		expect(pergunta.statusCode).toBe(409);
		expect(pergunta.corpo).toMatchObject({ codigo: 'confirmar_tarefas', quantidade: 2 });
		expect(tarefasCrm.contar).toHaveBeenCalledWith([10], undefined, 'L');
		const ok = await pedir(lead.delete, { params: { id: '10' }, query: { tarefas: '1' } });
		expect(ok.statusCode).toBe(200);
		expect(tarefasCrm.excluir).toHaveBeenCalledWith(expect.anything(), [10], expect.anything(), 'L');
		for (const t of ['crm_lead_contato', 'crm_lead_eventos', 'crm_lead_auditoria', 'crm_lead_pedagogico', 'crm_lead_atendimento_mktzap']) {
			expect(gravou(new RegExp(`DELETE FROM principal\\.${t} `))).toHaveLength(1);
		}
		expect(gravou(/SET LEAD_DUPLICIDADE_ORIGEM_ID = NULL/)).toHaveLength(1);
		expect(gravou(/DELETE FROM principal\.crm_lead WHERE ID_LEAD IN/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_lead', acao: 'E', registroId: 10 }));
	});
});
