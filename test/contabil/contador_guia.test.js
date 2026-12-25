/*
 * Guias e impostos (services/contabil/contador_guia e o controller), sem banco: permissões, campos, código de barras, guia
 * repetida, substituição, cancelamento, exclusão, conta a pagar, avisos e o que o contador não alcança.
 * Rodar: npx jest test/contabil/contador_guia
 */
const mockSqls = [];
const mockRespostas = [];
const mockResponder = async (sql, repl) => {
	mockSqls.push({ sql, repl });
	const r = mockRespostas.find(([regex]) => regex.test(sql));
	if (r && r[1] instanceof Error) throw r[1];
	return r ? (typeof r[1] === 'function' ? r[1](sql, repl) : r[1]) : [];
};
const mockPermissoes = new Set();
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn((s, r) => mockResponder(s, r)), executar: jest.fn(async (s, r) => { await mockResponder(s, r); return 1; }), inserir: jest.fn(async (s, r) => { await mockResponder(s, r); return 90; }),
	emTransacao: jest.fn((t, f) => f('tx')), escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, transaction: jest.fn((f) => f({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => ' AND g.FILIAL IN (1)'), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1), garantirEstrutura: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, c) => c) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async (c) => mockPermissoes.has(c)) }));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ inserirPagar: jest.fn(async () => 500) }));
jest.mock('../../services/financeiro/contas_pagar', () => ({ bloqueiosExclusao: jest.fn(async () => new Map()), excluir: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/anexos_venda', () => ({ tamanhoMaximo: () => 16 * 1024 * 1024, maxPacote: async () => 0 }));

const b = require('../../services/fiscal/dfe/banco');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { inserirPagar } = require('../../services/financeiro/baixa/titulo');
const contasPagar = require('../../services/financeiro/contas_pagar');
const { colunasExistentes } = require('../../utils/parametros_cliente');
const guias = require('../../services/contabil/contador_guia');
const avisos = require('../../services/contabil/contador_guia/avisos');
const darf = require('../../services/fiscal/darf_cbs/regras');
const controller = require('../../controllers/contabil/contador_guia');
const { permissaoDaRota } = require('../../utils/contador_rotas');
const { regras } = guias;

const req = { userId: 7 };
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 guia').toString('base64')}`;
const CORPO = { filial: 1, tipo: 'PIS_COFINS', competencia: '2026-11', vencimento: '2026-12-24', valor: 1250.5, arquivo: { nome: 'darf.pdf', conteudo: PDF } };
const linha = (x = {}) => ({ codigo: 10, filial: 1, empresa: 'Loja', tipo: 'PIS_COFINS', descricao: null, competencia: '2026-11-01', vencimento: '2026-12-24', valor: '1250.50', codigo_barras: null, observacao: null, gravada: 'ATIVA', situacao: 'RECEBIDA', substitui: null, pagar: null, titulo: null, enviada_por: 'Contador', enviada_em: '2026-12-01 10:00', ...x });
const comTitulo = (x = {}) => linha({ situacao: 'GERADA', pagar: 500, titulo: 500, titulo_documento: 'PIS e COFINS 11/2026', ...x });
/** Tributo com valor (3º algarismo 6 = módulo 10), com o dígito certo. */
function tributo(valor) {
	const resto = `856${String(Math.round(valor * 100)).padStart(11, '0')}${'3850032600000000000000000'.padEnd(29, '1')}`;
	const c44 = resto.slice(0, 3) + darf.modulo10(resto) + resto.slice(3);
	return { c44, linha: darf.linhaDigitavel(c44) };
}
/** Guia lida pelo código (a recém-gravada é a 90). */
const guia = (l) => mockRespostas.push([/WHERE g\.ID = :id/, (s, r) => [r.id === 90 ? linha({ codigo: 90 }) : l].filter(Boolean)]);
const gravou = (regex) => mockSqls.find((s) => regex.test(s.sql));
const responder = () => { const res = { corpo: null, codigo: 200 }; res.status = (c) => { res.codigo = c; return res; }; res.json = (j) => { res.corpo = j; return res; }; return res; };

beforeEach(() => {
	jest.clearAllMocks();
	mockSqls.length = 0;
	mockRespostas.length = 0;
	mockPermissoes.clear();
	filiais.liberada.mockResolvedValue(true);
	contasPagar.bloqueiosExclusao.mockResolvedValue(new Map());
});

describe('campos e código de barras', () => {
	test('lista tudo o que falta', () => {
		const { erros } = regras.lerGuia({});
		expect(erros).toEqual(['Escolha a empresa.', 'Escolha o tipo da guia.', 'Informe o mês da guia.', 'Informe o vencimento.', 'Informe o valor.', 'Escolha o PDF da guia.']);
		expect(regras.lerGuia({ ...CORPO, tipo: 'OUTRA' }).erros).toEqual(['Informe o nome da guia.']);
		expect(regras.lerGuia({ ...CORPO, vencimento: '2026-10-31' }).erros).toEqual(['O vencimento não pode ser antes do mês da guia.']);
		expect(regras.lerGuia({ ...CORPO, vencimento: '2026-02-30' }).erros).toEqual(['Informe o vencimento.']);
		expect(regras.lerGuia(CORPO).erros).toEqual([]);
	});
	test('só PDF, até o limite', () => {
		expect(regras.lerPdf({ nome: 'a.pdf', conteudo: Buffer.from('texto').toString('base64') }).erro).toMatch(/PDF/);
		expect(regras.lerPdf({ nome: 'a.exe', conteudo: PDF }).erro).toMatch(/PDF/);
		expect(regras.lerPdf({ nome: 'a.pdf', conteudo: PDF }, 5).erro).toMatch(/passa de/);
	});
	test('tributo: linha de 48 ou código de 44, com o valor conferido', () => {
		const { c44, linha: l48 } = tributo(1250.5);
		expect(regras.lerCodigo(c44)).toEqual({ codigo: c44, valor: 1250.5 });
		expect(regras.lerCodigo(l48)).toEqual({ codigo: c44, valor: 1250.5 });
		expect(regras.lerGuia({ ...CORPO, codigo_barras: l48 }).erros).toEqual([]);
		expect(regras.lerGuia({ ...CORPO, valor: 1250.51, codigo_barras: l48 }).erros[0]).toMatch(/1\.250,50/);
		const errado = l48.slice(0, 20) + ((Number(l48[20]) + 1) % 10) + l48.slice(21);
		expect(() => regras.lerCodigo(errado)).toThrow(/inválido/);
		expect(() => regras.lerCodigo(l48.slice(0, 30))).toThrow(/48 algarismos/);
	});
});

describe('enviar', () => {
	test('grava a guia e o PDF, registra no log e avisa', async () => {
		guia(null);
		const { codigo, aviso } = await guias.enviar(req, CORPO);
		await aviso;
		expect(codigo).toBe(90);
		expect(gravou(/INSERT INTO teste_principal\.contador_guia/).repl).toMatchObject({ FILIAL: 1, TIPO: 'PIS_COFINS', COMPETENCIA: '2026-11-01', VALOR: 1250.5, SUBSTITUI_ID: null, ID_USUARIO: 7 });
		expect(gravou(/INSERT INTO teste_principal\.contador_arquivo/).repl).toMatchObject({ codigo: 90, nome: 'darf.pdf', tamanho: 13 });
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ tabela: 'contador_guia', acao: 'I', registroId: 90 }));
	});
	test('empresa não liberada: 404; campos: 422; nada é gravado', async () => {
		filiais.liberada.mockResolvedValue(false);
		await expect(guias.enviar(req, CORPO)).rejects.toMatchObject({ status: 404 });
		await expect(guias.enviar(req, { ...CORPO, valor: 0 })).rejects.toMatchObject({ status: 422 });
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('repetida: 409 com a guia que já existe; confirmada, grava', async () => {
		mockRespostas.push([/g\.TIPO = :tipo AND g\.COMPETENCIA/, [comTitulo()]]);
		guia(null);
		await expect(guias.enviar(req, CORPO)).rejects.toMatchObject({ status: 409, detalhes: { repetida: { codigo: 10, paga: false } } });
		expect(b.inserir).not.toHaveBeenCalled();
		await expect(guias.enviar(req, { ...CORPO, confirmar_repetida: true })).resolves.toMatchObject({ codigo: 90 });
	});
	test('substituir exclui a conta em aberto da anterior e registra as duas', async () => {
		guia(comTitulo());
		await guias.enviar(req, { ...CORPO, substitui: 10 });
		expect(contasPagar.excluir).toHaveBeenCalledWith([500], 'tx');
		expect(gravou(/SITUACAO = 'SUBSTITUIDA', PAGAR_ID = NULL/).repl).toEqual({ id: 10 });
		expect(auditoria.registrar.mock.calls.map(([, x]) => `${x.tabela}:${x.acao}`)).toEqual(['contador_guia:I', 'contador_guia:A', 'ct_pagar:E']);
	});
	test('não substitui a paga, a de outra empresa, a já substituída nem a que está em remessa', async () => {
		const tentar = async (l) => { mockRespostas.length = 0; guia(l); return guias.enviar(req, { ...CORPO, substitui: 10 }); };
		await expect(tentar(comTitulo({ situacao: 'PAGA' }))).rejects.toMatchObject({ status: 409 });
		await expect(tentar(linha({ filial: 2 }))).rejects.toMatchObject({ status: 422 });
		await expect(tentar(linha({ gravada: 'SUBSTITUIDA', situacao: 'SUBSTITUIDA' }))).rejects.toMatchObject({ status: 409 });
		contasPagar.bloqueiosExclusao.mockResolvedValue(new Map([[500, ['está em remessa']]]));
		await expect(tentar(comTitulo())).rejects.toMatchObject({ status: 409, message: expect.stringContaining('está em remessa') });
		expect(b.inserir).not.toHaveBeenCalled();
		expect(b.executar).not.toHaveBeenCalled();
	});
});

describe('excluir e cancelar', () => {
	test('exclusão é tudo ou nada', async () => {
		mockRespostas.push([/WHERE g\.ID = :id/, (s, r) => [linha({ codigo: r.id, pagar: r.id === 11 ? 500 : null })]]);
		await expect(guias.excluir(req, [10, 11])).rejects.toMatchObject({ status: 409, detalhes: { impedem: [11] } });
		expect(b.executar).not.toHaveBeenCalled();
		await expect(guias.excluir(req, [10])).resolves.toEqual({ excluidas: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ acao: 'E', registroId: 10 }));
		await expect(guias.excluir(req, [])).rejects.toMatchObject({ status: 422 });
	});
	test('cancelar pede motivo; com conta, pede também a 1076.04 e exclui a conta', async () => {
		guia(comTitulo());
		await expect(guias.cancelar(req, 10, { motivo: '' })).rejects.toMatchObject({ status: 422 });
		await expect(guias.cancelar(req, 10, { motivo: 'valor errado' }, async () => false)).rejects.toMatchObject({ status: 403 });
		expect(contasPagar.excluir).not.toHaveBeenCalled();
		await expect(guias.cancelar(req, 10, { motivo: 'valor errado' })).resolves.toEqual({ titulo_excluido: 500 });
		expect(gravou(/SITUACAO = 'CANCELADA'/).repl).toEqual({ motivo: 'valor errado', id: 10 });
	});
	test('paga não é cancelada', async () => {
		guia(comTitulo({ situacao: 'PAGA' }));
		await expect(guias.cancelar(req, 10, { motivo: 'valor errado' })).rejects.toMatchObject({ status: 409 });
	});
});

describe('conta a pagar', () => {
	const cadastros = () => mockRespostas.push(
		[/cad_forn WHERE/, (s, r) => (r.codigo === 42 ? [{ codigo: 42, nome: 'Receita Federal', ativo: 'S' }] : [])], [/plano_financeiro WHERE/, [{ codigo: 38, nome: 'Impostos', ativo: 'S' }]],
		[/centro_custo WHERE/, [{ codigo: 3, nome: 'Administrativo', ativo: 'S' }]], [/CENTRO_CUSTO_OBRIGATORIO/, [{ v: 'S' }]], [/ARQUIVO conteudo/, [{ conteudo: Buffer.from('%PDF') }]],
	);
	test('gera o título com vencimento, valor, PDF e código do tributo', async () => {
		const { c44 } = tributo(1250.5);
		guia(linha({ codigo_barras: c44 }));
		cadastros();
		await expect(guias.gerarConta(req, 10, { fornecedor: 42, plano: 38, centro: 3 })).resolves.toEqual({ titulo: 500, documento: 'PIS e COFINS 11/2026' });
		expect(inserirPagar).toHaveBeenCalledWith('tx', expect.objectContaining({ filial: 1, fornecedor: 42, valor: 1250.5, data: '2026-12-24', plano: 38, centro: 3, competencia: '11/2026' }));
		expect(gravou(/INSERT INTO teste_financeiro\.pagamento_titulo/).repl).toMatchObject({ id: 500, codigo: c44 });
		expect(gravou(/anexo_conta_pagar/).repl).toEqual({ codigo: 500, anexo: 90 });
		expect(gravou(/SET PAGAR_ID = :titulo/).repl).toEqual({ titulo: 500, id: 10 });
	});
	test('o documento cabe em 30 caracteres em todos os tipos', async () => {
		cadastros();
		for (const tipo of Object.keys(regras.TIPOS)) {
			mockRespostas.length = 0;
			guia(linha({ tipo, descricao: tipo === 'OUTRA' ? 'Taxa de fiscalização de estabelecimento municipal' : null }));
			cadastros();
			const { documento } = await guias.gerarConta(req, 10, { fornecedor: 42, plano: 38, centro: 3 });
			expect(documento.length).toBeLessThanOrEqual(30);
			expect(documento).toMatch(/ 11\/2026$/);
		}
	});
	test('422 com tudo o que falta, inclusive o centro obrigatório; 409 se já tem conta ou foi cancelada', async () => {
		guia(linha());
		cadastros();
		await expect(guias.gerarConta(req, 10, { fornecedor: 99 })).rejects.toMatchObject({ status: 422, detalhes: { erros: [expect.stringMatching(/fornecedor/), expect.stringMatching(/plano/), expect.stringMatching(/centro de custo/)] } });
		mockRespostas.length = 0; guia(comTitulo());
		await expect(guias.gerarConta(req, 10, {})).rejects.toMatchObject({ status: 409 });
		mockRespostas.length = 0; guia(linha({ gravada: 'CANCELADA', situacao: 'CANCELADA' }));
		await expect(guias.gerarConta(req, 10, {})).rejects.toMatchObject({ status: 409 });
		expect(inserirPagar).not.toHaveBeenCalled();
	});
	test('sugestão vem dos parâmetros da empresa; cadastro que não serve mais fica em branco', async () => {
		guia(linha());
		cadastros();
		mockRespostas.push([/empresa_parametros WHERE/, [{ guia_pis_cofins_fornecedor: 41, guia_pis_cofins_plano: 38, guia_pis_cofins_centro: null }]]);
		await expect(guias.padroesDaConta(req, 10)).resolves.toEqual({ exige_centro: true, fornecedor: null, plano: { codigo: 38, nome: 'Impostos' }, centro: null });
	});
});

describe('contador e permissões', () => {
	test('o contador vê a situação, mas não a conta', async () => {
		guia(comTitulo());
		expect(await guias.ler(req, 10)).toMatchObject({ situacao: 'GERADA', titulo: { codigo: 500 } });
		const doContador = await guias.ler({ ...req, contador: true }, 10);
		expect(doContador).toMatchObject({ situacao: 'GERADA', situacao_nome: 'Conta gerada' });
		expect(doContador).not.toHaveProperty('titulo');
	});
	test('rotas do contador: envia e consulta; a conta a pagar fica fechada', () => {
		expect(permissaoDaRota('GET', '/contador_guia')).toEqual({ permitido: true, codigos: ['1076.01'] });
		expect(permissaoDaRota('POST', '/contador_guia').permitido).toBe(true);
		expect(permissaoDaRota('GET', '/contador_guia/10/arquivo')).toEqual({ permitido: true, codigos: ['1076.01'] });
		for (const metodo of ['GET', 'POST']) expect(permissaoDaRota(metodo, '/contador_guia/10/conta_pagar').permitido).toBe(false);
	});
	test.each([['index', '1076.01'], ['show', '1076.01'], ['arquivo', '1076.01'], ['store', '1076.02'], ['destroy', '1076.03'], ['cancelar', '1076.03'], ['padroesDaConta', '1076.04'], ['gerarConta', '1076.04']])('%s sem a %s: 403 com o caminho', async (metodo, codigo) => {
		const res = responder();
		await controller[metodo]({ ...req, params: { id: 10 }, query: {}, body: CORPO }, res);
		expect(res.codigo).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('Guias e impostos (1076)') });
		expect(mockSqls).toEqual([]);
	});
	test('guia de empresa não liberada: 404', async () => {
		guia(linha());
		mockPermissoes.add('1076.01');
		filiais.liberada.mockResolvedValue(false);
		const res = responder();
		await controller.show({ ...req, params: { id: 10 } }, res);
		expect(res.codigo).toBe(404);
	});
	test('listagem filtra as empresas liberadas e recusa filtro inválido', async () => {
		mockRespostas.push([/COUNT\(\*\)/, [{ total: 1, valor: 1250.5 }]], [/ORDER BY/, [linha()]]);
		expect(await guias.listar(req, { situacao: 'A_PAGAR', texto: 'pis' })).toMatchObject({ total: 1, totais: { valor: 1250.5 }, data: [{ codigo: 10, nome: 'PIS e COFINS' }] });
		expect(mockSqls[0].sql).toContain('g.FILIAL IN (1)');
		await expect(guias.listar(req, { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }) })).rejects.toMatchObject({ status: 422 });
	});
});

describe('avisos', () => {
	const deps = () => ({ criar: jest.fn(async () => 1), smtp: jest.fn(async () => ({ transporte: {}, de: 'loja@exemplo.com' })), enviar: jest.fn(async () => {}) });
	test('chegada: sino de quem gera a conta, menos quem enviou, e e-mail com o PDF', async () => {
		const d = deps();
		mockRespostas.push([/usuario_filial/, [{ codigo: 7 }, { codigo: 8 }]], [/guia_aviso_email/, [{ e: 'a@exemplo.com; invalido; b@exemplo.com' }]], [/ARQUIVO conteudo/, [{ nome: 'darf.pdf', conteudo: Buffer.from('%PDF') }]]);
		await avisos.chegada(linha(), { usuario: 7 }, d);
		expect(d.criar.mock.calls.map(([u]) => u)).toEqual([8]);
		expect(d.enviar.mock.calls[0][1]).toMatchObject({ to: ['a@exemplo.com', 'b@exemplo.com'], attachments: [{ filename: 'darf.pdf' }] });
		expect(gravou(/usuario_filial/).sql).toContain("TIPO_ACESSO <> 'CONTADOR'");
	});
	test('sem ninguém com a permissão, avisa os supervisores; falha no aviso não derruba', async () => {
		const d = deps();
		colunasExistentes.mockResolvedValueOnce([]);
		mockRespostas.push([/SUPERVISOR = 'S'/, [{ codigo: 1 }]]);
		await avisos.chegada(linha(), { usuario: 7 }, d);
		expect(d.criar).toHaveBeenCalledWith(1, expect.objectContaining({ tipo: 'CONTADOR_GUIA', link: 'accounting/tax_guides/view/10' }));
		expect(d.enviar).not.toHaveBeenCalled();
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		await expect(avisos.chegada(linha(), {}, { ...d, criar: jest.fn(async () => { throw new Error('x'); }) })).resolves.toBeUndefined();
		erro.mockRestore();
	});
	test('vencimento: um aviso por usuário e guia', async () => {
		const d = deps();
		mockRespostas.push([/g\.VENCIMENTO BETWEEN/, [linha()]], [/usuario_filial/, [{ codigo: 8 }, { codigo: 9 }]], [/avisoslog/, [{ usuario: 8 }]]);
		expect(await avisos.vencimentos({ hoje: '2026-12-22', deps: d })).toEqual({ avisos: 1 });
		expect(d.criar).toHaveBeenCalledWith(9, expect.objectContaining({ tipo: 'CONTADOR_GUIA_PRAZO', registroId: '10:2026-12-24' }));
		expect(d.enviar).not.toHaveBeenCalled(); // já avisado antes: sem novo e-mail
	});
});

test('prazos do mês: a guia menos adiantada de cada tipo', async () => {
	mockRespostas.push([/g\.COMPETENCIA = :mes/, [{ codigo: 1, tipo: 'ICMS', situacao: 'PAGA' }, { codigo: 2, tipo: 'ICMS', situacao: 'RECEBIDA' }, { codigo: 3, tipo: 'DAS', situacao: 'PAGA' }]]);
	expect(await guias.doMes({ filial: 1, mes: '2026-11' })).toEqual({ ICMS: { codigo: 2, situacao: 'RECEBIDA', situacao_nome: 'Recebida', quantidade: 2 }, DAS: { codigo: 3, situacao: 'PAGA', situacao_nome: 'Paga', quantidade: 1 } });
});
