/* Ferramentas do assistente de IA (mcp/ferramentas.js) e o que nunca sai para ele (mcp/limpeza.js). Sem banco. */
const { z } = require('zod');
const { FERRAMENTAS, DETALHES } = require('../../mcp/ferramentas');
const { limpar } = require('../../mcp/limpeza');
const { permissaoDaRota } = require('../../mcp/rotas');
const { semHtml } = require('../../mcp/cliente_api');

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
