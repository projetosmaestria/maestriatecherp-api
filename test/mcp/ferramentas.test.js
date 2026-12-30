/* Ferramentas do assistente de IA (mcp/ferramentas.js) e o que nunca sai para ele (mcp/limpeza.js). Sem banco. */
const { z } = require('zod');
const { FERRAMENTAS, DETALHES } = require('../../mcp/ferramentas');
const { limpar, semHtml } = require('../../mcp/limpeza');
const { ROTAS, permissaoDaRota } = require('../../mcp/rotas');
const { CAMINHOS } = require('../../mcp/permissoes');

const ferramenta = (nome) => FERRAMENTAS.find((f) => f.nome === nome);
const ler = (nome, argumentos) => z.strictObject(ferramenta(nome).entrada).parse(argumentos);

/** Executa com uma API simulada; devolve a resposta já limpa e as chamadas feitas. */
async function executar(nome, argumentos, resposta) {
	const chamadas = [];
	const r = await ferramenta(nome).executar(async (caminho, parametros) => { chamadas.push({ caminho, parametros }); return typeof resposta === 'function' ? resposta(caminho) : resposta; }, ler(nome, argumentos));
	return { r: limpar(r), chamadas };
}

const MINIMOS = { dre_do_periodo: { mes_inicial: '2026-01', mes_final: '2026-02' }, faturamento_do_periodo: { data_inicial: '2026-01-01', data_final: '2026-01-31' } };

test('toda ferramenta só usa rotas liberadas para o assistente', async () => {
	for (const f of FERRAMENTAS.filter((x) => x.nome !== 'detalhar_registro')) {
		const { chamadas } = await executar(f.nome, MINIMOS[f.nome] || {}, (c) => (c === '/dre_modelo' ? { data: [{ codigo: 1 }] } : { total: 0, data: [] }));
		expect(chamadas.length).toBeGreaterThan(0);
		for (const c of chamadas) expect([f.nome, c.caminho, permissaoDaRota('GET', c.caminho).permitido]).toEqual([f.nome, c.caminho, true]);
	}
	for (const [caminho] of Object.values(DETALHES)) expect(permissaoDaRota('GET', caminho.replace(':id', '1')).permitido).toBe(true);
});

test('lista: total, página e se há mais; o limite não passa de 50', async () => {
	const { r, chamadas } = await executar('contas_a_receber', { limite: 2, pagina: 2 }, { total: 5, soma_valor: 99.5, data: [{ codigo: 1, valor: 10, vencimento: '2026-01-02' }] });
	expect(r).toMatchObject({ total: 5, pagina: 2, ha_mais: true, soma_valor: 99.5, registros: [{ codigo: 1, valor: 10 }] });
	expect(chamadas[0].parametros).toMatchObject({ situacao: 'pendentes', limit: 2, offset: 2 });
	expect(() => ler('contas_a_receber', { limite: 51 })).toThrow();
	expect(() => ler('contas_a_receber', { data_inicial: '01/02/2026' })).toThrow();
	expect(() => ler('contas_a_receber', { outro: 1 })).toThrow();
});

test('clientes: "meus clientes" pede só os do usuário', async () => {
	const { chamadas } = await executar('buscar_clientes', { somente_meus: true }, { total: 0, data: [] });
	expect(chamadas[0].parametros.meus).toBe('1');
	expect((await executar('buscar_clientes', {}, { total: 0, data: [] })).chamadas[0].parametros.meus).toBe('');
});

test('fornecedor: banco, PIX e anotações da listagem não saem; CPF mascarado e CNPJ inteiro', async () => {
	const base = { razao_social: 'A', banco: '748', agencia: '1', conta: '2', chave_pix: 'x', titular: 'T', observacoes: 'interna' };
	const { r } = await executar('buscar_fornecedores', {}, { total: 2, data: [{ ...base, codigo: 1, cnpj: '533.361.473-36' }, { ...base, codigo: 2, cnpj: '10.773.792/0001-90' }] });
	expect(r.registros).toEqual([{ codigo: 1, razao_social: 'A', cnpj: '***.***.473-**' }, { codigo: 2, razao_social: 'A', cnpj: '10.773.792/0001-90' }]);
});

test('detalhe: dados bancários aninhados e CPF em texto livre também não saem', async () => {
	const { r } = await executar('detalhar_registro', { tipo: 'conta_a_pagar', codigo: 600 }, {
		codigo: 600, historico: 'Pago por 962.731.359-91', linha_digitavel: '123', fornecedor: { codigo: 1, cnpj: '96273135991', chave_pix: 'x', banco: '1', agencia: '2', conta: '3' },
	});
	expect(r).toEqual({ codigo: 600, historico: 'Pago por ***.***.359-**', fornecedor: { codigo: 1, cnpj: '***.***.359-**' } });
});

test('detalhe: o código não monta outro caminho', () => {
	for (const codigo of ['../colaborador', '1/x', '1?a=1', '']) expect(() => ler('detalhar_registro', { tipo: 'cliente', codigo })).toThrow();
});

test('DRE: com mais de um modelo, devolve a lista para escolher; com um, apura', async () => {
	const varios = await executar('dre_do_periodo', MINIMOS.dre_do_periodo, { data: [{ codigo: 1, nome: 'A' }, { codigo: 2, nome: 'B' }] });
	expect(varios.r).toEqual({ escolher_modelo: true, modelos: [{ codigo: 1, nome: 'A' }, { codigo: 2, nome: 'B' }] });
	const um = await executar('dre_do_periodo', MINIMOS.dre_do_periodo, (c) => (c === '/dre_modelo' ? { data: [{ codigo: 4 }] } : { periodos: ['2026-01'], linhas: [{ nome: 'Receita', valores: { '2026-01': 5 }, arvore: [1] }] }));
	expect(um.chamadas[1]).toMatchObject({ caminho: '/dre_modelo/4/apurar', parametros: { de: '2026-01', ate: '2026-02' } });
	expect(um.r.linhas).toEqual([{ nome: 'Receita', valores: { '2026-01': 5 } }]);
});

test('faturamento: por padrão só as saídas de venda', async () => {
	const { chamadas } = await executar('faturamento_do_periodo', MINIMOS.faturamento_do_periodo, { total: 0, data: [] });
	expect(chamadas[0].parametros).toMatchObject({ tipo_transacao: 'V', ent_sai: 'S', agrupar: 'mes' });
});

test('avisos: filtra os não lidos', async () => {
	const { r } = await executar('meus_avisos', { somente_nao_lidos: true, limite: 1 }, { nao_lidas: 2, data: [{ titulo: 'a', lida: true }, { titulo: 'b', lida: false }, { titulo: 'c', lida: false }] });
	expect(r).toEqual({ nao_lidos: 2, avisos: [{ titulo: 'b', lida: false }] });
});

test('mensagem da API sem HTML', () => {
	expect(semHtml('Sem acesso.<br><br><b>Libere em:</b> A &gt; B')).toBe('Sem acesso. Libere em: A > B');
});

test('texto comum com < e > não é confundido com formatação', () => {
	expect(limpar({ a: 'medida < 5 e > 3', b: 'Um<br><b class="x">dois</b> &gt; três', c: '<small>x</small>' })).toEqual({ a: 'medida < 5 e > 3', b: 'Um dois > três', c: 'x' });
});

describe('restrições', () => {
	const NADA = [{ dado: 'empresas', motivo: 'Sem empresa.', como_liberar: 'Peça.', nada_aparece: true }];
	const PARTE = [{ dado: 'títulos de outros vendedores', motivo: 'Só os seus.' }];

	test.each(['contas_a_pagar', 'contas_a_receber', 'vendas', 'compras', 'faturamento_do_periodo'])('%s: sem poder ver nada, não devolve total nem soma', async (nome) => {
		const { r } = await executar(nome, MINIMOS[nome] || {}, { total: 0, soma_valor: 0, valor_total: 0, resumo: { total: 0 }, data: [], restricoes: NADA });
		expect(r).toEqual({ restricoes: NADA, registros: [] });
	});

	test('DRE: sem empresa liberada, sem linhas zeradas', async () => {
		const { r } = await executar('dre_do_periodo', { ...MINIMOS.dre_do_periodo, modelo: 4 }, { modelo: { codigo: 4 }, linhas: [{ nome: 'Receita', acumulado: 0 }], restricoes: NADA });
		expect(r).toEqual({ restricoes: NADA, modelo: { codigo: 4 }, linhas: [] });
	});

	test('resultado parcial: os números saem com o aviso', async () => {
		const { r } = await executar('contas_a_receber', {}, { total: 1, soma_valor: 5, data: [{ codigo: 1 }], restricoes: PARTE });
		expect(r).toMatchObject({ restricoes: PARTE, total: 1, soma_valor: 5 });
	});

	test('sem restrição, o zero é zero e o campo não aparece', async () => {
		const { r } = await executar('contas_a_pagar', {}, { total: 0, soma_valor: 0, data: [] });
		expect(r).toMatchObject({ total: 0, soma_valor: 0 });
		expect(r).not.toHaveProperty('restricoes');
	});

	test('detalhe: bloco bloqueado vira restrição, sem HTML', async () => {
		const mensagem = 'Você não tem permissão para ver custos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Visualizar custos (009.11)</small>';
		const { r } = await executar('detalhar_registro', { tipo: 'produto', codigo: 1 }, { codigo: 1, custos: { bloqueado: true, mensagem }, restricoes: PARTE });
		expect(r).toEqual({
			codigo: 1,
			restricoes: [...PARTE, { dado: 'custos', motivo: 'Você não tem permissão para ver custos.', permissao: '009.11', como_liberar: 'Peça a um supervisor a liberação em Cadastros > Colaboradores > Visualizar custos (009.11).' }],
		});
	});

	test('detalhe: o "bloqueado" do cadastro do cliente continua saindo', async () => {
		const { r } = await executar('detalhar_registro', { tipo: 'cliente', codigo: 1 }, { codigo: 1, bloqueado: 'S', financeiro: { a_receber: 3, so_os_seus: true } });
		expect(r).toEqual({ codigo: 1, bloqueado: 'S', financeiro: { a_receber: 3 } });
	});

	test('toda permissão das rotas tem o caminho para liberar', () => {
		expect(ROTAS.flatMap((x) => [...x.codigos, ...(x.dados ? [x.dados.codigo] : [])]).filter((c) => !CAMINHOS[c])).toEqual([]);
	});
});

test('faturamento: filtra por cliente e por transação', async () => {
	const { chamadas } = await executar('faturamento_do_periodo', { ...MINIMOS.faturamento_do_periodo, cliente: 9, transacoes: ['1/10', '2/4'] }, { total: 0, data: [] });
	expect(chamadas[0].parametros).toMatchObject({ cliente: 9, transacoes: '1/10,2/4' });
	expect(() => ler('faturamento_do_periodo', { ...MINIMOS.faturamento_do_periodo, transacoes: ['10'] })).toThrow();
});
