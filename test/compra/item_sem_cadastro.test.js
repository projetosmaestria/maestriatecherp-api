/*
 * Produto e serviço sem cadastro na solicitação e na cotação de compra (decisões de 18/11/2026,
 * docs/compras/item_sem_cadastro.md): regras puras (services/compras/item_sem_cadastro.js), o mapa e a geração
 * (services/compras/cotacao_compra.js), a resposta do fornecedor (services/compras/cotacao_link.js) e a passagem para as
 * tabelas do desktop com o banco simulado (controllers/compra/cotacao_sem_cadastro.js).
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(async (fn) => fn('T')) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));

const db = require('../../databases/sq_principal');
const regras = require('../../services/compras/item_sem_cadastro');
const calculo = require('../../services/compras/cotacao_compra');
const link = require('../../services/compras/cotacao_link');
const regrasServico = require('../../services/compras/solicitacao_servico');
const ctrl = require('../../controllers/compra/cotacao_sem_cadastro');

describe('Item sem cadastro: solicitação', () => {
	test('descrição, unidade, quantidade e observação são obrigatórias; grupo, especificação e link opcionais', () => {
		const r = regras.validarSolicitacao({ sem_cadastro: { descricao: '', unidade: '' }, quantidade: 0, observacao: '' });
		expect(r.erros).toEqual(expect.arrayContaining([
			expect.stringMatching(/descreva o produto/), expect.stringMatching(/informe a unidade/),
			expect.stringMatching(/quantidade/), expect.stringMatching(/observação/),
		]));
		const ok = regras.validarSolicitacao({ sem_cadastro: { descricao: '  TV 50" 4K  ', unidade: 'un', grupo: '7', link_referencia: 'loja.com.br/tv' }, quantidade: '2,5', observacao: 'Sala' });
		expect(ok.erros).toEqual([]);
		// Texto como o usuário digitou (sem forçar maiúsculas) e o link completado com https
		expect(ok.item).toMatchObject({ descricao: 'TV 50" 4K', unidade: 'un', grupo: 7, quantidade: 2.5, link_referencia: 'https://loja.com.br/tv' });
	});

	test('link de referência inválido e data passada', () => {
		const r = regras.validarSolicitacao({ sem_cadastro: { descricao: 'TV', unidade: 'UN', link_referencia: 'não é link' }, quantidade: 1, observacao: 'x', data_expec_receb: '2026-01-01' }, { hoje: '2026-11-18' });
		expect(r.erros).toEqual([expect.stringMatching(/link de referência não é um endereço válido/), expect.stringMatching(/anterior a hoje/)]);
	});

	test('reconhece a linha sem cadastro no POST /solicitacoes_compra (tipo N ou objeto sem_cadastro)', () => {
		expect(regras.ehLinhaSemCadastro({ tipo: 'N', descricao: 'x' })).toBe(true);
		expect(regras.ehLinhaSemCadastro({ sem_cadastro: { descricao: 'x' } })).toBe(true);
		expect(regras.ehLinhaSemCadastro({ tipo: 'S', sem_cadastro: {} })).toBe(false);
		expect(regras.ehLinhaSemCadastro({ produto: 3 })).toBe(false);
	});

	test('chave N-12 nas ações em lote', () => {
		expect(regrasServico.lerChave('N-12')).toEqual({ tipo: 'N', codigo: 12 });
		expect(regrasServico.chave('N', 4)).toBe('N-4');
		expect(regrasServico.numeroExibido('N', 4)).toBe('N-4');
		expect(regrasServico.separarChaves(['N-1', 'n2', 'P-1'])).toEqual({ P: [1], S: [], N: [1, 2], invalidas: [] });
	});

	test('serviço com descrição livre pode ir para a cotação como item sem cadastro', () => {
		expect(regrasServico.bloqueioCotacao({ situacao: 'W', servico: 0 })).toMatch(/Associar ao cadastro/);
		expect(regrasServico.bloqueioCotacao({ situacao: 'W', servico: 0 }, { semCadastro: true })).toBe('');
	});
});

describe('Item sem cadastro: cotação', () => {
	test('valida o item do comprador e o de serviço (2 casas)', () => {
		const r = regras.validarItemCotacao({ tipo: 'S', descricao: 'Pintura', unidade: '', quantidade: '1,555', solicitacoes: ['S-3', 'S-3', 4] });
		expect(r.erros).toEqual([expect.stringMatching(/unidade/), expect.stringMatching(/2 casas/)]);
		expect(r.item.solicitacoes).toEqual([3, 4]);
		const p = regras.validarItemCotacao({ descricao: 'Notebook', unidade: 'UN', quantidade: 1, solicitacoes: ['N-9'] });
		expect(p.erros).toEqual([]);
		expect(p.item).toMatchObject({ tipo: 'P', solicitacoes: [9], id: 0 });
	});

	test('juntar várias solicitações iguais num item: soma, especificações com a origem e a menor data', () => {
		const { item, avisos } = regras.juntar([
			{ codigo: 1, tipo: 'N', descricao: 'TV 50"', unidade: 'UN', grupo: 5, especificacao: 'HDMI', quantidade: 1, data: '2026-12-10' },
			{ codigo: 2, tipo: 'N', descricao: 'TV 50 polegadas', unidade: 'un', grupo: 5, especificacao: 'Wi-Fi', quantidade: 2, data: '2026-12-01' },
		]);
		expect(item).toMatchObject({ tipo: 'P', descricao: 'TV 50"', quantidade: 3, grupo: 5, data_previsao: '2026-12-01', solicitacoes: [1, 2] });
		expect(item.especificacao).toBe('Solicitação N-1: HDMI\n\nSolicitação N-2: Wi-Fi');
		expect(avisos).toEqual([]);
		const dif = regras.juntar([{ codigo: 1, tipo: 'S', descricao: 'A', unidade: 'H', quantidade: 1.25 }, { codigo: 2, tipo: 'S', descricao: 'A', unidade: 'DIA', quantidade: 1 }]);
		expect(dif.item).toMatchObject({ tipo: 'S', quantidade: 2.25 });
		expect(dif.avisos[0]).toMatch(/unidades diferentes/);
	});

	const fornecedores = [{ fornecedor: 10, nome: 'Alfa' }, { fornecedor: 20, nome: 'Beta' }];
	const itens = [
		{ produto: 1, descricao: 'Cimento', quantidade: 10 },
		{ tipo: 'P', sem_cadastro: 7, descricao: 'TV 50 polegadas', quantidade: 3 },
		{ tipo: 'S', sem_cadastro: 8, descricao: 'Instalação', quantidade: 1 },
	];
	const ofertas = [
		{ produto: 1, fornecedor: 10, preco: 30, marcado: 'S' },
		{ produto: 1, fornecedor: 20, preco: 31, marcado: 'N' },
		{ tipo: 'P', sem_cadastro: 7, fornecedor: 10, preco: 3000, marca: 'LG', modelo: '50UR', descricao_oferta: 'TV LG', marcado: 'N' },
		{ tipo: 'P', sem_cadastro: 7, fornecedor: 20, preco: 2900, marca: 'Samsung', modelo: 'CU7700', marcado: 'S' },
		{ tipo: 'S', sem_cadastro: 8, fornecedor: 10, preco: 450, marcado: 'N' },
	];

	test('o mapa mostra os itens sem cadastro com a chave N:<id> e o que o fornecedor oferece', () => {
		const m = calculo.montarMapa({ itens, fornecedores, ofertas });
		expect(m.itens.map((i) => i.chave)).toEqual(['P:1', 'N:7', 'N:8']);
		const tv = m.itens[1];
		expect(tv.ofertas[20]).toMatchObject({ cotado: true, menor: true, vencedor: true, marca: 'Samsung', modelo: 'CU7700' });
		expect(tv.ofertas[10]).toMatchObject({ descricao_oferta: 'TV LG' });
		expect(m.itens[0].ofertas[10].modelo).toBeUndefined();
		// Menores preços: o item sem cadastro volta com a chave e o id, sem produto/serviço
		const menores = calculo.menoresPrecos(m);
		expect(menores[1]).toMatchObject({ chave: 'N:7', sem_cadastro: 7, fornecedor: 20, produto: undefined });
		expect(menores[2]).toMatchObject({ chave: 'N:8', sem_cadastro: 8, servico: undefined, fornecedor: 10 });
	});

	test('bloqueia gerar orçamento enquanto houver item sem cadastro escolhido (só para os fornecedores pedidos)', () => {
		const m = calculo.montarMapa({ itens, fornecedores, ofertas });
		const todos = calculo.gruposParaOrcamento(m);
		expect(todos.problemas).toEqual([expect.stringMatching(/produto sem cadastro "TV 50 polegadas" está escolhido para Beta e ainda não tem cadastro: use "Cadastrar produto"/)]);
		expect(todos.sem_cadastro).toEqual([{ id: 7, tipo: 'P', descricao: 'TV 50 polegadas', fornecedor: 20, nome: 'Beta' }]);
		// O cimento (Alfa) continua no grupo; a TV não entra em grupo nenhum
		expect(todos.grupos.map((g) => [g.fornecedor, g.itens.map((x) => x.item.chave)])).toEqual([[10, ['P:1']]]);
		// Gerar só para Alfa: a TV (escolhida para Beta) não bloqueia; o serviço sem cadastro sem escolha também não
		const alfa = calculo.gruposParaOrcamento(m, { fornecedores: [10] });
		expect(alfa.problemas).toEqual([]);
		expect(alfa.grupos).toHaveLength(1);
	});

	test('chave opaca do item sem cadastro no link é própria (não repete a do produto/serviço de mesmo número)', () => {
		const h = 'a'.repeat(64);
		const n = link.chaveItem(h, 7, 'N');
		expect(n).toMatch(/^n[0-9a-f]{16}$/);
		expect(n).not.toBe(link.chaveItem(h, 7));
		expect(n).not.toBe(link.chaveItem(h, 7, 'S'));
		// A do produto continua a mesma de antes (links já enviados)
		expect(link.chaveItem(h, 7)).toBe(`i${require('crypto').createHash('sha256').update(`${h}|7`).digest('hex').slice(0, 16)}`);
	});

	test('resposta do fornecedor no link: marca, modelo, descrição da oferta e pendências', () => {
		const semCadastro = [{ id: 7, tipo: 'P', descricao: 'TV', rotulo: 'Item sem cadastro 1 (TV)' }, { id: 8, tipo: 'S', descricao: 'Instalação', rotulo: 'Item sem cadastro 2 (Instalação)' }];
		const r = link.lerResposta({
			contato_nome: 'Paulo',
			itens_sem_cadastro: [
				{ id: 7, preco: '2.899,90'.replace('.', ''), marca: 'Samsung', modelo: 'UN50CU7700', descricao_oferta: 'Smart TV Samsung 50"', codigo_fornecedor: 'SAM-50' },
				{ id: 8, preco: 450.555, perc_ipi: 10 },
			],
		}, [], { semCadastro });
		expect(r.erros).toEqual([]);
		expect(r.semCadastro[0]).toMatchObject({ id: 7, preco: 2899.9, marca: 'Samsung', modelo: 'UN50CU7700', descricao_oferta: 'Smart TV Samsung 50"', codigo_fornecedor: 'SAM-50' });
		// Serviço: 2 casas e sem IPI
		expect(r.semCadastro[1]).toMatchObject({ id: 8, tipo: 'S', preco: 450.56, perc_ipi: 0 });
		// Envio pela página: o serviço tem preço mas não diz o que oferece
		const pend = link.pendenciasEnvio(r, [], [], semCadastro);
		expect(pend).toEqual([expect.stringMatching(/Item sem cadastro 2 \(Instalação\): diga o que está oferecendo/)]);
		// Item que não está mais aberto (já cadastrado) é recusado
		const outro = link.lerResposta({ itens_sem_cadastro: [{ id: 99, preco: 1 }] }, [], { semCadastro });
		expect(outro.erros[0]).toMatch(/não está mais na cotação/);
		// Sem preço nem "não tenho": pendência
		const vazio = link.lerResposta({ contato_nome: 'X', itens_sem_cadastro: [{ id: 7, disponivel: 'N' }] }, [], { semCadastro });
		expect(link.pendenciasEnvio(vazio, [], [], semCadastro)).toEqual(expect.arrayContaining([expect.stringMatching(/Item sem cadastro 2 \(Instalação\): informe o preço/)]));
	});

	test('ofertas para o desktop: a escolha fica, rascunho e indisponível vão sem preço, serviço em 2 casas', () => {
		const linhas = regras.paraTabelasDesktop([
			{ fornecedor: 10, preco: 3000.1234567, desconto: 10, perc_ipi: 5, marcado: 'N', marca: 'LG', modelo: '50UR', descricao_oferta: 'TV LG', no_mapa: 'S' },
			{ fornecedor: 20, preco: 2900, desconto: 0, marcado: 'S', marca: 'Samsung', codigo_fornecedor: 'S-1', no_mapa: 'S' },
			{ fornecedor: 30, preco: 2500, marcado: 'N', no_mapa: 'N' },
			{ fornecedor: 40, preco: 0, disponivel: 'N', marcado: 'N' },
		], [{ fornecedor: 10 }, { fornecedor: 20 }, { fornecedor: 30 }, { fornecedor: 40 }, { fornecedor: 50 }]);
		expect(linhas.map((l) => [l.fornecedor, l.seq, l.valor, l.marcado])).toEqual([[10, 1, 3000.1234567, 'N'], [20, 2, 2900, 'S'], [30, 3, 0, 'N'], [40, 4, 0, 'N'], [50, 5, 0, 'N']]);
		expect(linhas[0].resposta).toMatchObject({ marca: 'LG', perc_ipi: 5, observacao: 'Modelo: 50UR · Oferta: TV LG' });
		expect(linhas[3].resposta).toMatchObject({ disponivel: 'N', preco: 0 });
		expect(linhas[4].resposta).toBeNull();
		const servico = regras.paraTabelasDesktop([{ fornecedor: 10, preco: 450.555, perc_ipi: 5, marca: 'X', marcado: 'S' }], [{ fornecedor: 10 }], { tipo: 'S' });
		expect(servico[0]).toMatchObject({ valor: 450.56, marcado: 'S' });
		expect(servico[0].resposta).toMatchObject({ perc_ipi: 0, marca: '' });
	});

	test('sugestão do cadastro pela oferta escolhida', () => {
		const s = regras.sugestao({ tipo: 'P', descricao: 'TV 50 polegadas', unidade: 'UN', grupo: 3, especificacao: 'HDMI' },
			{ fornecedor: 20, marca: 'Samsung', modelo: 'CU7700', codigo_fornecedor: 'S-1', descricao_oferta: '' });
		expect(s).toMatchObject({ descricao: 'TV 50 polegadas Samsung CU7700', grupo: 3, unidade: 'UN', informacao: 'HDMI', fornecedor: 20, codigo_fornecedor: 'S-1' });
		expect(regras.sugestao({ descricao: 'TV' }, { descricao_oferta: 'Smart TV LG 50' }).descricao).toBe('Smart TV LG 50');
		expect(regras.ofertaEscolhida([{ preco: 10, marcado: 'N' }, { preco: 9, marcado: 'S', no_mapa: 'N' }])).toMatchObject({ preco: 10 });
	});

	test('anexo do fornecedor: só foto e PDF, conteúdo conferido e até 5 MB', () => {
		const pdf = Buffer.from('%PDF-1.4 teste').toString('base64');
		expect(regras.lerAnexo({ nome: 'ficha.pdf', conteudo: pdf }, { fornecedor: true }).anexo).toMatchObject({ tipo: 'application/pdf' });
		expect(regras.lerAnexo({ nome: 'ficha.pdf', conteudo: Buffer.from('oi').toString('base64') }, { fornecedor: true }).erro).toMatch(/não é um PDF válido/);
		expect(regras.lerAnexo({ nome: 'planilha.xlsx', conteudo: pdf }, { fornecedor: true }).erro).toMatch(/não é de um tipo aceito/);
		expect(regras.lerAnexo({ nome: 'planilha.xlsx', conteudo: pdf }).erro).toBe('');
		const grande = Buffer.alloc(regras.MAX_ANEXO + 1, 1);
		grande.write('%PDF');
		expect(regras.lerAnexo({ nome: 'g.pdf', conteudo: grande.toString('base64') }, { fornecedor: true }).erro).toMatch(/5 MB/);
	});

	test('aviso ao solicitante quando o pedido vira um produto do cadastro', () => {
		const avisos = regras.notificacoes([
			{ codigo: 1, tipo: 'N', solicitante: 5, descricao: 'TV 50"', solic_compra: 26 },
			{ codigo: 2, tipo: 'N', solicitante: 9, descricao: 'TV auditório', solic_compra: 27 },
		], { cadastro: { tipo: 'P', codigo: 9012, descricao: 'Smart TV Samsung' }, cotacao: 13, usuario: 9 });
		expect(avisos).toHaveLength(1);
		expect(avisos[0]).toMatchObject({ usuario: 5, dados: { link: 'purchase/purchase_requests/view/26', registroTabela: 'solic_compra', registroId: 26 } });
		expect(avisos[0].dados.mensagem).toBe('Seu pedido de TV 50" (solicitação N-1) virou o produto 9012 - Smart TV Samsung e segue na cotação 13. O número da solicitação passou a ser 26.');
	});
});

describe('Item sem cadastro: gravação e passagem para as tabelas do desktop (banco simulado)', () => {
	let chamadas;
	const respostas = [];
	beforeEach(() => {
		chamadas = [];
		respostas.length = 0;
		db.query.mockReset();
		db.query.mockImplementation(async (sql, opcoes = {}) => {
			chamadas.push({ sql: sql.replace(/\s+/g, ' ').trim(), r: opcoes.replacements || {} });
			for (const [re, valor] of respostas) if (re.test(sql)) return typeof valor === 'function' ? valor(opcoes.replacements || {}) : valor;
			if (opcoes.type === 'INSERT') return [500 + chamadas.length, 1];
			return [];
		});
	});
	const com = (re) => chamadas.filter((c) => re.test(c.sql));

	test('grava os itens na cotação: novo entra, aberto que saiu é apagado com ofertas e anexos, solicitações ligadas', async () => {
		respostas.push([/SELECT ID id FROM dp_principal\.cotacao_item_sem_cadastro WHERE COTACAO/, [{ id: 4 }]]);
		const itens = [
			{ id: 3, tipo: 'P', descricao: 'TV', unidade: 'UN', grupo: 0, especificacao: '', quantidade: 3, data_previsao: '', solicitacoes: [1, 2] },
			{ id: 0, tipo: 'S', descricao: 'Instalação', unidade: 'UN', grupo: 0, especificacao: 'Fixar suportes', quantidade: 1, data_previsao: '', solicitacoes: [7] },
		];
		const servicosLivres = await ctrl.gravar(13, itens, [{ fornecedor: 10 }, { fornecedor: 20 }], 1, 'T');
		expect(servicosLivres).toEqual([7]);
		expect(com(/DELETE FROM dp_principal\.cotacao_item_sem_cadastro_valor WHERE ITEM IN/)[0].r.saem).toEqual([4]);
		expect(com(/DELETE FROM dp_principal\.compra_sem_cadastro_anexo WHERE ORIGEM = 'I'/)[0].r.saem).toEqual([4]);
		expect(com(/UPDATE dp_principal\.cotacao_item_sem_cadastro SET SEQUENCIA/)[0].r).toMatchObject({ id: 3, sequencia: 1, solicitacoes: '1,2' });
		expect(com(/INSERT INTO dp_principal\.cotacao_item_sem_cadastro /)[0].r).toMatchObject({ tipo: 'S', sequencia: 2, solicitacoes: '7' });
		expect(itens[1].id).toBeGreaterThan(0);
		// Oferta de fornecedor que saiu da cotação também sai
		expect(com(/DELETE FROM dp_principal\.cotacao_item_sem_cadastro_valor WHERE COTACAO = :codigo AND FORNECEDOR NOT IN/)[0].r.forns).toEqual([10, 20]);
		expect(com(/UPDATE dp_principal\.solic_compra_sem_cadastro SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN/)[0].r.ligadas).toEqual([1, 2]);
		// Nada sem cadastro vai para as tabelas do desktop
		expect(com(/pro_cota|ser_cota|valor_cota /)).toHaveLength(0);
	});

	test('cadastro/associação de produto: solic_compra por solicitação, pro_cota e valor_cota com a escolha mantida', async () => {
		respostas.push(
			[/SELECT SITUACAO s FROM dp_principal\.cad_cota/, [{ s: 'EA' }]],
			[/SELECT SITUACAO s, SOLICITACOES sol, QUANTIDADE q/, [{ s: 'A', sol: '1,2', q: 3 }]],
			[/FROM dp_principal\.for_cota WHERE COTACAO/, [{ fornecedor: 10, seq: 1 }, { fornecedor: 20, seq: 2 }]],
			[/FROM dp_principal\.cotacao_item_sem_cadastro_valor WHERE ITEM/, [
				{ fornecedor: 10, preco: 3000, desconto: 0, marcado: 'N', marca: 'LG', no_mapa: 'S' },
				{ fornecedor: 20, preco: 2900, desconto: 5, marcado: 'S', marca: 'Samsung', modelo: 'CU7700', codigo_fornecedor: 'S-1', no_mapa: 'S' },
			]],
			[/FROM dp_principal\.solic_compra_sem_cadastro WHERE CODIGO IN/, [
				{ codigo: 1, data: '2026-11-10', filial: 1, solicitante: 5, descricao: 'TV 50"', quantidade: 1, observacao: 'Sala — reunião', data_expec_receb: null },
				{ codigo: 2, data: '2026-11-11', filial: 1, solicitante: 9, descricao: 'TV', quantidade: 2, observacao: 'Auditório', data_expec_receb: '2026-12-01' },
			]],
			[/COALESCE\(MAX\(SEQUENCIA\), 0\) \+ 1 seq FROM dp_principal\.pro_cota/, [{ seq: 2 }]],
		);
		const k = { codigo: 13, itens: [{ produto: 1 }], servicos: [], fornecedores: [] };
		const item = { id: 7, tipo: 'P', descricao: 'TV 50 polegadas', unidade: 'UN', quantidade: 3, data_previsao: '2026-12-01', especificacao: '' };
		const r = await ctrl.converter({ userId: 1 }, k, item, { codigo: 9012, descricao: 'Smart TV Samsung' }, 'N');
		const solic = com(/INSERT INTO dp_principal\.solic_compra /);
		expect(solic).toHaveLength(2);
		expect(solic[0].r).toMatchObject({ produto: 9012, quantidade: 1, solicitante: 5, codigo: 13, data: '2026-11-10' });
		// Tabela do desktop em latin1: travessão vira hífen
		expect(solic[0].r.observacao).toBe('Sala - reunião (solicitação sem cadastro N-1: TV 50")');
		expect(com(/UPDATE dp_principal\.solic_compra_sem_cadastro SET PRODUTO/).map((c) => [c.r.codigo_n, c.r.produto])).toEqual([[1, 9012], [2, 9012]]);
		const pro = com(/INSERT INTO dp_principal\.pro_cota/)[0].r;
		expect(pro).toMatchObject({ produto: 9012, seq: 2, quantidade: 3, previsao: '01/12/2026', solicitacao: solic.length ? expect.any(Number) : 0 });
		const valores = com(/INSERT INTO dp_principal\.valor_cota/).map((c) => [c.r.fornecedor, c.r.ps, c.r.item, c.r.valor, c.r.desconto, c.r.marcado]);
		expect(valores).toEqual([[10, 'P', 9012, 3000, 0, 'N'], [20, 'P', 9012, 2900, 5, 'S']]);
		const resp = com(/INSERT INTO dp_principal\.cotacao_resposta_item/).map((c) => [c.r.fornecedor, c.r.marca, c.r.cod, c.r.obs]);
		expect(resp).toEqual([[10, 'LG', '', ''], [20, 'Samsung', 'S-1', 'Modelo: CU7700']]);
		expect(com(/UPDATE dp_principal\.cotacao_item_sem_cadastro SET SITUACAO = 'C'/)[0].r).toMatchObject({ alvo: 9012, forma: 'N', id: 7 });
		expect(r.escolhida).toMatchObject({ fornecedor: 20 });
		expect(r.convertidas.map((x) => x.solic_compra)).toEqual([expect.any(Number), expect.any(Number)]);
	});

	test('produto já na cotação não é levado de novo (422) e nada é gravado', async () => {
		respostas.push(
			[/SELECT SITUACAO s FROM dp_principal\.cad_cota/, [{ s: 'EA' }]],
			[/SELECT SITUACAO s, SOLICITACOES sol, QUANTIDADE q/, [{ s: 'A', sol: '', q: 1 }]],
			[/SELECT 1 x FROM dp_principal\.pro_cota/, [{ x: 1 }]],
		);
		await expect(ctrl.converter({ userId: 1 }, { codigo: 13 }, { id: 7, tipo: 'P', descricao: 'TV' }, { codigo: 1, descricao: 'Cimento' }, 'E'))
			.rejects.toMatchObject({ status: 422 });
		expect(com(/INSERT INTO dp_principal\.(pro_cota|valor_cota)/)).toHaveLength(0);
	});

	test('cotação fechada ou item já cadastrado por outro usuário: 409', async () => {
		respostas.push([/SELECT SITUACAO s FROM dp_principal\.cad_cota/, [{ s: 'AP' }]]);
		await expect(ctrl.converter({ userId: 1 }, { codigo: 13 }, { id: 7, tipo: 'P' }, { codigo: 9 }, 'E')).rejects.toMatchObject({ status: 409 });
		respostas.length = 0;
		respostas.push([/SELECT SITUACAO s FROM dp_principal\.cad_cota/, [{ s: 'EA' }]], [/SELECT SITUACAO s, SOLICITACOES/, [{ s: 'C', sol: '', q: 1 }]]);
		await expect(ctrl.converter({ userId: 1 }, { codigo: 13 }, { id: 7, tipo: 'P' }, { codigo: 9 }, 'E')).rejects.toMatchObject({ status: 409 });
	});

	test('serviço: uma linha por serviço na cotação (CadCotacao.pas) — o item sem cadastro conta nessa regra', async () => {
		const k = { codigo: 13, itens: [], servicos: [{ servico: 13, descricao: 'Instalação elétrica' }] };
		const item = { id: 8, tipo: 'S', descricao: 'Instalação dos suportes' };
		expect(await ctrl.bloqueioDoAlvo(k, item, { codigo: 13, descricao: 'Instalação elétrica', ativo: 'S' })).toMatch(/já está nesta cotação \(a cotação tem uma linha por serviço/);
		expect(await ctrl.bloqueioDoAlvo(k, item, { codigo: 14, descricao: 'Outro', ativo: 'N' })).toMatch(/inativo/);
		expect(await ctrl.bloqueioDoAlvo(k, item, { codigo: 14, descricao: 'Outro', ativo: 'N' }, { novo: true })).toBe('');
		// Na transação: o serviço entra em ser_cota + complemento e a solicitação livre recebe o serviço
		respostas.push(
			[/SELECT SITUACAO s FROM dp_principal\.cad_cota/, [{ s: 'EA' }]],
			[/SELECT SITUACAO s, SOLICITACOES sol, QUANTIDADE q/, [{ s: 'A', sol: '3', q: 1.5 }]],
			[/FROM dp_principal\.for_cota WHERE COTACAO/, [{ fornecedor: 10, seq: 1 }]],
			[/FROM dp_principal\.cotacao_item_sem_cadastro_valor WHERE ITEM/, [{ fornecedor: 10, preco: 450.5, desconto: 0, marcado: 'S', no_mapa: 'S' }]],
			[/FROM dp_principal\.solic_servico\s+WHERE CODIGO IN/, [{ codigo: 3, solicitante: 5, descricao: 'Instalar suportes' }]],
			[/COALESCE\(MAX\(SEQUENCIA\), 0\) \+ 1 seq FROM dp_principal\.ser_cota/, [{ seq: 1 }]],
		);
		await ctrl.converter({ userId: 1 }, { codigo: 13 }, { ...item, unidade: 'UN', especificacao: 'Fixar' }, { codigo: 14, descricao: 'Instalação de suportes' }, 'N');
		expect(com(/UPDATE dp_principal\.solic_servico SET SERVICO = :servico/)[0].r).toMatchObject({ servico: 14, ids: [3] });
		expect(com(/INSERT INTO dp_principal\.ser_cota/)[0].r).toMatchObject({ servico: 14, quantidade: 1.5 });
		expect(com(/INSERT INTO dp_principal\.cotacao_servico_complemento/)[0].r).toMatchObject({ escopo: 'Fixar', solicitacoes: '3' });
		expect(com(/INSERT INTO dp_principal\.valor_cota/)[0].r).toMatchObject({ ps: 'S', item: 14, valor: 450.5, marcado: 'S' });
	});
});
