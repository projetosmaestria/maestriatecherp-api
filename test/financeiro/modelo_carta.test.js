/*
 * Testes do cadastro de modelos de carta de cobrança (services/financeiro/cobranca/modelo_carta.js e
 * controllers/financeiro/modelo_carta.js), sem banco e sem XKEYchat: permissão 110 por função (403 sem gravar), 422 com a lista
 * dos problemas, texto gravado como o desktop (latin1, ¤ e ¥), caracteres que o desktop não guarda, descrição repetida na
 * empresa, filial não liberada (404), exclusão tudo ou nada com os usos (409), auditoria, prévia com título fictício e
 * modelos aprovados do XKEYchat filtrados pelo tipo do canal, situação (ativo/inativo) com e sem a coluna no banco.
 * Rodar: npx jest test/financeiro/modelo_carta
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (req, f) => Number(f) !== 9),
	condicao: jest.fn(async () => ' AND m.FILIAL IN (1,2)'),
}));
jest.mock('../../services/integracao/xkeychat', () => {
	class ErroXkeychat extends Error {}
	return { ErroXkeychat, ativo: jest.fn(async () => true), confAtiva: jest.fn(async () => ({})), canais: jest.fn(), templates: jest.fn() };
});

const principal = require('../../databases/sq_principal');
const financeiro = require('../../databases/sq_financeiro');
const carta = require('../../services/financeiro/cobranca/carta');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const xkeychat = require('../../services/integracao/xkeychat');
const servico = require('../../services/financeiro/cobranca/modelo_carta');
const controller = require('../../controllers/financeiro/modelo_carta');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const gravacoes = () => executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql.trim()));

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 5, query: {}, params: {}, body: {}, ...req }, res));
	});
}

// Linha como o SELECT do serviço devolve
const LINHA = (id, extra = {}) => ({
	id, filial: 1, formato: 'WHATSAPP_TEXT', descricao: `Modelo ${id}`, texto_bruto: Buffer.from('Olá »C1[000], diga ¤oi¤', 'latin1').toString('latin1'),
	template_nome: '', template_id: '', variaveis: null, anexo: 'SEM_ANEXO', canal_id: '', empresa_nome: 'Loja Exemplo', regras: 0, ...extra,
});
const prepararModelos = (lista) => quando(/FROM dp_principal\.configuracao_carta_cobranca m LEFT JOIN .* WHERE m\.ID = :id/s, (r) => lista.filter((l) => l.id === r.id));

beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	carta.limparCacheAtivo();
	financeiro.query.mockImplementation(async () => []);
	helper.verificarPermissao.mockImplementation(async () => true);
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/FROM dp_principal\.empresas WHERE FILIAL = :f/, (r) => ([1, 2, 9].includes(r.f) ? [{ FILIAL: r.f, razao_social: 'Comercial Exemplo Ltda', cnpj: '11.222.333/0001-81' }] : []));
});

// Coluna ATIVO presente no banco (script_carta_cobranca_ajustes.sql)
const comColunaAtivo = () => financeiro.query.mockImplementation(async (sql) => (/information_schema\.COLUMNS/.test(sql) ? [{ q: 1 }] : []));

describe('permissão 110 por função', () => {
	test.each([
		['index', '110.01', 'Acessar', {}], ['read', '110.01', 'Acessar', { params: { id: 1 } }], ['create', '110.02', 'Novo', { body: {} }],
		['update', '110.03', 'Alterar', { params: { id: 1 }, body: {} }], ['delete', '110.04', 'Excluir', { params: { id: 1 } }],
	])('%s sem a %s (%s): 403 com o caminho, sem gravar nem auditar', async (acao, codigo, funcao, req) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const r = await pedir(controller[acao], req);
		expect(r.status).toBe(403);
		expect(r.corpo.permissao).toBe(codigo);
		expect(r.corpo.message).toContain('110 - Configurar Carta de Cobrança');
		expect(r.corpo.message).toContain(`Marcar ${funcao} (${codigo})`);
		expect(gravacoes()).toEqual([]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('cadastrar só com a 110.02 (sem a 110.03) passa', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c === '110.02');
		quando(/^INSERT INTO dp_principal\.configuracao_carta_cobranca/, [7, 1]);
		prepararModelos([LINHA(7)]);
		const r = await pedir(controller.create, { body: { descricao: 'Nova', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi' } });
		expect(r.status).toBe(201);
	});
});

describe('situação (ativo/inativo)', () => {
	test('com a coluna: grava ATIVO = N, devolve ativo false e audita a situação', async () => {
		comColunaAtivo();
		quando(/^INSERT INTO dp_principal\.configuracao_carta_cobranca/, [8, 1]);
		prepararModelos([LINHA(8, { ativo: 'N' })]);
		const r = await pedir(controller.create, { body: { descricao: 'Antigo', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi', ativo: 'N' } });
		expect(r.status).toBe(201);
		expect(gravacoes()[0].repl.ATIVO).toBe('N');
		expect(r.corpo.ativo).toBe(false);
		expect(auditoria.registrar.mock.calls[0][1].depois).toMatchObject({ situacao: 'Inativo' });
		const leitura = executados.find((e) => /WHERE m\.ID = :id/.test(e.sql));
		expect(leitura.sql).toContain("IFNULL(m.ATIVO, 'S') ativo");
	});

	test('alterar sem informar a situação mantém a do modelo', async () => {
		comColunaAtivo();
		prepararModelos([LINHA(9, { ativo: 'N' })]);
		const r = await pedir(controller.update, { params: { id: 9 }, body: { descricao: 'Modelo 9', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi' } });
		expect(r.status).toBe(200);
		expect(gravacoes()[0].repl.ATIVO).toBe('N');
	});

	test('sem a coluna (base sem o script): todo modelo é ativo e a situação não é gravada', async () => {
		quando(/^INSERT INTO dp_principal\.configuracao_carta_cobranca/, [10, 1]);
		prepararModelos([LINHA(10)]);
		const r = await pedir(controller.create, { body: { descricao: 'X', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi', ativo: 'N' } });
		expect(r.status).toBe(201);
		expect(gravacoes()[0].sql).not.toContain('ATIVO');
		expect(r.corpo.ativo).toBe(true);
		const leitura = executados.find((e) => /WHERE m\.ID = :id/.test(e.sql));
		expect(leitura.sql).not.toContain('m.ATIVO');
	});

	test('listagem filtra pela situação (A = ativos, I = inativos; sem o filtro, todos)', async () => {
		comColunaAtivo();
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await pedir(controller.index, { query: { situacao: 'I' } });
		let contagem = executados.find((e) => /COUNT\(\*\) total/.test(e.sql));
		expect(contagem.sql).toContain("IFNULL(m.ATIVO, 'S') = :situacao");
		expect(contagem.repl.situacao).toBe('N');
		executados = [];
		await pedir(controller.index, { query: {} });
		contagem = executados.find((e) => /COUNT\(\*\) total/.test(e.sql));
		expect(contagem.sql).not.toContain(':situacao');
	});

	test('cobranças: modelos inativos não aparecem para escolha; a tela de regras pede todos', async () => {
		financeiro.query.mockImplementation(async (sql) => {
			if (/information_schema\.COLUMNS/.test(sql)) return [{ q: 1 }];
			const todos = [{ id: 1, filial: 1, formato: 'WHATSAPP_TEXT', descricao: 'Ativo', tamanho: 10, ativo: 'S' }, { id: 2, filial: 1, formato: 'WHATSAPP_TEXT', descricao: 'Velho', tamanho: 10, ativo: 'N' }];
			return /AND IFNULL\(ATIVO, 'S'\) = 'S'/.test(sql) ? todos.filter((m) => m.ativo === 'S') : todos;
		});
		expect((await carta.modelos(1)).map((m) => m.id)).toEqual([1]);
		const todos = await carta.modelos(1, { inativos: true });
		expect(todos.map((m) => [m.id, m.ativo])).toEqual([[1, true], [2, false]]);
	});
});

describe('gravação', () => {
	test('422 com todos os problemas de uma vez', async () => {
		const r = await pedir(controller.create, { body: { descricao: '', filial: 0, formato: 'FAX' } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros).toEqual([
			'Informe a descrição do modelo.',
			'Escolha o formato do modelo (e-mail, WhatsApp texto, WhatsApp oficial ou modelo de mensagem).',
			'Escolha a empresa do modelo.',
		]);
		expect(gravacoes()).toEqual([]);
	});

	test('texto com emoji e com ¤: 422 dizendo os caracteres', async () => {
		const r = await pedir(controller.create, { body: { descricao: 'Cobrança', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'Olá 😀 ¤' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toContain('😀 ¤');
		expect(gravacoes()).toEqual([]);
	});

	test('modelo aprovado sem modelo escolhido e com variável vazia: 422', async () => {
		const r = await pedir(controller.create, { body: { descricao: 'Boleto', filial: 1, formato: 'WHATSAPP_OFICIAL', anexo: 'XX', variaveis: [{ id: 'nome', valor: '' }] } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros).toEqual([
			'Escolha o modelo aprovado do XKEYchat.',
			'Escolha o anexo: sem anexo ou boleto bancário.',
			'Preencha o valor das variáveis do modelo: nome.',
		]);
	});

	test('empresa não liberada: 422 na gravação', async () => {
		const r = await pedir(controller.create, { body: { descricao: 'X', filial: 9, formato: 'EMAIL_HTML', texto: '<p>oi</p>' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toContain('não está liberada para você');
	});

	test('descrição repetida na empresa (sem diferenciar maiúsculas): 422', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:descricao\)/, [{ id: 3 }]);
		const r = await pedir(controller.create, { body: { descricao: 'cobrança', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toBe('Já existe o modelo "cobrança" na empresa 1 (código 3).');
	});

	test('inclui o texto como o desktop grava (latin1, aspas → ¤, barra → ¥, CRLF) e audita a inclusão', async () => {
		quando(/INSERT INTO dp_principal\.configuracao_carta_cobranca/, [7, 1]);
		prepararModelos([LINHA(7)]);
		const r = await pedir(controller.create, { body: { descricao: ' Cobrança  5 dias ', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'Olá »C1[000],\n"pague" C:\\' } });
		expect(r.status).toBe(201);
		const ins = gravacoes()[0];
		expect(ins.repl.DESCRICAO).toBe('Cobrança 5 dias');
		expect(Buffer.isBuffer(ins.repl.CONFIGURACAO)).toBe(true);
		expect(ins.repl.CONFIGURACAO.toString('latin1')).toBe('Olá »C1[000],\r\n¤pague¤ C:¥');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'configuracao_carta_cobranca', acao: 'I', registroId: 7 }));
	});

	test('modelo aprovado grava modelo, canal, anexo e variáveis no formato do desktop ({ id, value })', async () => {
		quando(/INSERT INTO dp_principal\.configuracao_carta_cobranca/, [8, 1]);
		prepararModelos([LINHA(8, { formato: 'WHATSAPP_OFICIAL', template_id: 'tpl-1' })]);
		await pedir(controller.create, { body: {
			descricao: 'Boleto', filial: 1, formato: 'WHATSAPP_OFICIAL', template_id: 'tpl-1', template_nome: 'boleto_disponível ✅', canal_id: 'canal-2',
			anexo: 'DOCUMENTO_BOLETO', variaveis: [{ id: 'nome', valor: '»C1[000]' }],
		} });
		const ins = gravacoes()[0];
		expect(ins.repl).toMatchObject({
			FORMATO: 'WHATSAPP_OFICIAL', WHATSAPP_OFICIAL_TEMPLATE_ID: 'tpl-1', WHATSAPP_OFICIAL_NOME: 'boleto_disponível ?', WHATSAPP_OFICIAL_CHANNEL_ID: 'canal-2',
			WHATSAPP_OFICIAL_ANEXO: 'DOCUMENTO_BOLETO', WHATSAPP_OFICIAL_VARIAVEIS: '[{"id":"nome","value":"»C1[000]"}]', CONFIGURACAO: null,
		});
	});

	test('alteração lê o antes, audita a diferença e não troca a empresa de modelo usado em regra', async () => {
		prepararModelos([LINHA(4, { regras: 2 })]);
		const r = await pedir(controller.update, { params: { id: 4 }, body: { descricao: 'Modelo 4', filial: 2, formato: 'WHATSAPP_TEXT', texto: 'oi' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toContain('não pode mudar de empresa');
		expect(gravacoes()).toEqual([]);

		const r2 = await pedir(controller.update, { params: { id: 4 }, body: { descricao: 'Modelo 4 novo', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'oi' } });
		expect(r2.status).toBe(200);
		expect(gravacoes()[0].sql).toMatch(/^UPDATE dp_principal\.configuracao_carta_cobranca SET FILIAL = :FILIAL/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: expect.objectContaining({ descricao: 'Modelo 4' }) }));
	});
});

describe('filial não liberada: 404', () => {
	test.each([['read', {}], ['update', { body: { descricao: 'x', filial: 9, formato: 'EMAIL_HTML', texto: 'x' } }], ['delete', {}]])('%s', async (acao, extra) => {
		prepararModelos([LINHA(5, { filial: 9 })]);
		const r = await pedir(controller[acao], { params: { id: 5 }, ...extra });
		expect(r.status).toBe(404);
		expect(gravacoes()).toEqual([]);
	});
});

describe('exclusão', () => {
	test('em uso por regra ou com envios: 409 dizendo o que usa e nenhum é excluído', async () => {
		prepararModelos([LINHA(1), LINHA(2)]);
		quando(/FROM dp_principal\.parametros_cobranca_automatica WHERE CARTA_COBRANCA_ID IN/, [{ id: 2, q: 1 }]);
		quando(/FROM dp_financeiro\.cobranca_conta_receber WHERE CARTA_COBRANCA_ID IN/, [{ id: 2, q: 30 }]);
		const r = await pedir(controller.delete, { params: { id: '1,2' } });
		expect(r.status).toBe(409);
		expect(r.corpo.bloqueados).toEqual([{ codigo: 2, nome: 'Modelo 2', usos: ['1 regra de cobrança automática', '30 cartas enviadas'] }]);
		expect(r.corpo.sugestao).toBe('inativar');
		expect(r.corpo.message).toContain('inative o modelo');
		expect(gravacoes()).toEqual([]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todos e audita cada um depois', async () => {
		prepararModelos([LINHA(1), LINHA(2)]);
		const r = await pedir(controller.delete, { params: { id: '1,2' } });
		expect(r.status).toBe(200);
		expect(gravacoes().map((g) => g.repl.codigos)).toEqual([[1, 2]]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'E', registroId: 1 });
	});
});

describe('listagem', () => {
	test('aplica as empresas liberadas e devolve o total', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [LINHA(1)]);
		const r = await pedir(controller.index, { query: { texto: 'cob', formato: 'WHATSAPP_TEXT,EMAIL_HTML' } });
		expect(r.status).toBe(200);
		expect(r.corpo.total).toBe(1);
		expect(r.corpo.data[0]).toMatchObject({ id: 1, texto: 'Olá »C1[000], diga "oi"', formato_nome: 'WhatsApp (texto)', preenchido: true });
		const contagem = executados.find((e) => /COUNT\(\*\) total/.test(e.sql));
		expect(contagem.sql).toContain('AND m.FILIAL IN (1,2)');
		expect(contagem.repl.formatos).toEqual(['WHATSAPP_TEXT', 'EMAIL_HTML']);
	});

	test('filtro avançado inválido: 422', async () => {
		const r = await pedir(controller.index, { query: { avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":"1"}]}' } });
		expect(r.status).toBe(422);
	});
});

describe('prévia e XKEYchat', () => {
	test('WhatsApp texto: troca os marcadores com o título fictício e repete os títulos vencidos', async () => {
		const r = await pedir(controller.previa, { body: { filial: 1, formato: 'WHATSAPP_TEXT', texto: 'Olá »C1[000]\n»»[LOOPVENCIDAS]\n- »N1[000] »G6[000]\n»E1[000]' } });
		expect(r.status).toBe(200);
		const linhas = r.corpo.texto.split('\n');
		expect(linhas[0]).toBe('Olá Cliente Exemplo Ltda');
		expect(linhas.filter((l) => l.startsWith('- Documento: 000123'))).toHaveLength(2);
		expect(linhas[3]).toBe('Comercial Exemplo Ltda');
	});

	test('e-mail: os valores vão escapados no HTML', async () => {
		const r = await pedir(controller.previa, { body: { filial: 1, formato: 'EMAIL_HTML', texto: '<p>»D0[000]</p>' } });
		expect(r.corpo.html).toBe('<p>financeiro@cliente-exemplo.com.br</p>');
	});

	test('modelo aprovado: preenche {{variáveis}} e [variáveis] do texto do modelo', async () => {
		const r = await pedir(controller.previa, { body: { filial: 1, formato: 'WHATSAPP_OFICIAL', template_texto: 'Oi {{nome}}, doc [doc]', variaveis: [{ id: 'nome', valor: '»C1[000]' }, { id: 'doc', valor: '»N0[000]' }] } });
		expect(r.corpo.texto).toBe('Oi Cliente Exemplo Ltda, doc Documento: 000123');
	});

	test('modelos do XKEYchat: só os ativos e do tipo de canal do formato', () => {
		const canais = [{ id: 'a', tipo: 'CLOUDAPI_WHATSAPP' }, { id: 'b', tipo: 'ZAPI_WHATSAPP' }, { id: 'c', tipo: '' }];
		const tps = [{ id: '1', canal: 'a' }, { id: '2', canal: 'b' }, { id: '3', canal: 'c' }, { id: '4', canal: '' }, { id: '5', canal: 'a', ativo: false }];
		expect(servico.templatesDoFormato(tps, canais, 'WHATSAPP_OFICIAL').map((x) => x.id)).toEqual(['1', '3', '4']);
		expect(servico.templatesDoFormato(tps, canais, 'WHATSAPP_MODELO_MENSAGEM').map((x) => x.id)).toEqual(['2', '3', '4']);
	});

	test('XKEYchat inativo na empresa: avisa sem chamar a API dele', async () => {
		xkeychat.ativo.mockResolvedValueOnce(false);
		const r = await pedir(controller.xkeychat, { query: { filial: '1', formato: 'WHATSAPP_OFICIAL' } });
		expect(r.corpo).toMatchObject({ ativo: false, modelos: [] });
		expect(xkeychat.templates).not.toHaveBeenCalled();
	});

	test('XKEYchat de empresa não liberada: 404', async () => {
		const r = await pedir(controller.xkeychat, { query: { filial: '9' } });
		expect(r.status).toBe(404);
	});
});
