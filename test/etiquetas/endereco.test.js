/*
 * Etiquetas de endereço do estoque (origem ENDERECO, decisão 14 de docs/enderecamento/decisoes.md): catálogo de
 * variáveis, elemento "seta" (validação e desenho nas 8 direções), QR Code com o código do endereço, leitura com as
 * empresas liberadas e a geração (inativos ficam de fora com aviso; todos inativos 422; outra empresa 404).
 * Sem banco. Rodar: npx jest test/etiquetas/endereco.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../services/enderecamento/comum', () => ({ colunaNomeEmpresa: jest.fn(async () => 'NOME_REDUZ') }));
jest.mock('../../services/etiquetas/modelos', () => ({ ler: jest.fn(), padraoDaOrigem: jest.fn(), agora: () => '2026-11-20 10:00:00' }));
jest.mock('../../services/etiquetas/dados', () => {
	const real = jest.requireActual('../../services/etiquetas/dados');
	return { ...real, enderecos: jest.fn(real.enderecos), logoEmpresa: jest.fn(async () => null) };
});

const principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const variaveis = require('../../services/etiquetas/variaveis');
const layoutSvc = require('../../services/etiquetas/layout');
const dados = require('../../services/etiquetas/dados');
const modelos = require('../../services/etiquetas/modelos');
const geracao = require('../../services/etiquetas/geracao');
const { gerarPdf, direcaoSeta } = require('../../services/etiquetas/pdf');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const pronto = () => {
	const m = MODELOS.find((x) => x.chave === 'ENDERECO_ESTOQUE_100X50');
	const { dados: d } = layoutSvc.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
	return { ...d, id: 7, chave_sistema: m.chave, sistema: 'S', ativo: 'S', ajuste_x: 0, ajuste_y: 0, volumes_produto: 'N', filial: null };
};
// Linha como o banco devolve (dados fictícios)
const linha = (x = {}) => ({
	CODIGO: 125, NOME: 'A1-03 ', SETA: 'cd', ATIVO: 1, FILIAL: 1, AREA: 'Depósito – porta-paletes', SETOR: 'Rua A', SETOR_ESTOQUE: 'Depósito',
	EMPRESA_NOME: 'Exemplo Materiais', E_RAZAO: 'Comercial Exemplo Ltda', E_FANTASIA: 'Exemplo Materiais', ...x,
});
const doc = (id, x = {}) => ({ id, filial: 1, rotulo: `Endereço E-${id}`, volumes: 0, inativo: false, valores: { 'endereco.codigo': String(id), 'endereco.nome': `E-${id}`, 'endereco.seta_codigo': 'C', _filial: 1 }, itens: [], ...x });
const req = { userId: 3, headers: {} };

beforeEach(() => {
	jest.clearAllMocks();
	modelos.ler.mockResolvedValue(pronto());
});

describe('catálogo da origem ENDERECO', () => {
	test('uma etiqueta por endereço, com as variáveis do endereço, da empresa, textos digitados e gerais', () => {
		expect(variaveis.ORIGENS.ENDERECO).toEqual({ rotulo: 'Endereço do estoque', unidades: ['DOCUMENTO'] });
		const chaves = variaveis.CATALOGO.ENDERECO.map((v) => v.chave);
		for (const c of ['endereco.codigo', 'endereco.nome', 'endereco.area', 'endereco.setor', 'endereco.setor_estoque', 'endereco.empresa', 'endereco.seta', 'endereco.seta_codigo', 'empresa.razao_social', 'extra.texto1', 'geral.data']) {
			expect(chaves).toContain(c);
		}
		expect(variaveis.variavel('ENDERECO', 'pedido.numero')).toBeUndefined();
		expect(variaveis.variavel('ENDERECO', 'endereco.seta_codigo')).toMatchObject({ nivel: 'documento', grupo: 'Endereço' });
	});
	test('variável de endereço em modelo de pedido é recusada', () => {
		const r = layoutSvc.validarLayout({ elementos: [{ tipo: 'texto', x: 1, y: 1, largura: 20, altura: 5, texto: '{endereco.nome}' }] }, { origem: 'PEDIDO', unidade: 'DOCUMENTO' });
		expect(r.problemas).toEqual(['Variáveis que não existem nas etiquetas de pedido: {endereco.nome}']);
	});
	test('o modelo pronto é válido e usa QR Code com o código e a seta da variável', () => {
		const m = pronto();
		expect(m.layout.elementos.find((e) => e.tipo === 'qrcode').valor).toBe('{endereco.codigo}');
		expect(m.layout.elementos.find((e) => e.tipo === 'seta').valor).toBe('{endereco.seta_codigo}');
	});
});

describe('elemento seta (layout)', () => {
	const seta = (valor) => layoutSvc.validarLayout({ elementos: [{ tipo: 'seta', x: 1, y: 1, largura: 10, altura: 10, valor }] }, { origem: 'ENDERECO', unidade: 'DOCUMENTO' });
	test('direção fixa (maiúscula na gravação) ou variável', () => {
		expect(seta('cd').layout.elementos[0]).toMatchObject({ tipo: 'seta', valor: 'CD', cor: '#000000' });
		expect(seta('{endereco.seta_codigo}').problemas).toEqual([]);
	});
	test('vazia ou desconhecida: 422 com o motivo', () => {
		expect(seta('').problemas[0]).toMatch(/informe a direção da seta/);
		expect(seta('X').problemas[0]).toMatch(/direção da seta inválida/);
		expect(seta('{pedido.numero}').problemas[0]).toMatch(/não existem nas etiquetas de endereço do estoque/);
	});
	test('direção pelo código ou pelo texto do cadastro', () => {
		expect(direcaoSeta('be')).toBe('BE');
		expect(direcaoSeta('Cima e direita')).toBe('CD');
		expect(direcaoSeta('  ')).toBe('');
		expect(direcaoSeta('N')).toBeNull();
	});
});

describe('desenho no PDF', () => {
	test('as 8 direções, sem seta quando vazio e aviso quando desconhecida; QR com o código do endereço', async () => {
		const m = pronto();
		const ex = variaveis.exemplos('ENDERECO');
		const direcoes = ['C', 'CD', 'D', 'BD', 'B', 'BE', 'E', 'CE', '', 'Z'];
		const etiquetas = direcoes.map((d, i) => ({ ...ex, 'endereco.seta_codigo': d, 'endereco.codigo': String(200 + i) }));
		const r = await gerarPdf({ midia: m.midia, layout: m.layout, etiquetas, registrar: true });
		expect(r.paginas).toBe(10);
		expect(r.buffer.slice(0, 5).toString()).toBe('%PDF-');
		const setas = r.registro.filter((x) => x.op === 'seta');
		expect(setas.map((x) => [x.direcao, x.angulo])).toEqual([['C', 0], ['CD', 45], ['D', 90], ['BD', 135], ['B', 180], ['BE', 225], ['E', 270], ['CE', 315]]);
		// Na diagonal a seta encolhe para caber no quadrado
		expect(setas[1].lado).toBeLessThan(setas[0].lado);
		expect(r.avisos).toEqual(['Seta não desenhada: direção "Z" desconhecida (use C, B, D, E, CD, CE, BD ou BE)']);
		expect(r.registro.filter((x) => x.op === 'qrcode').map((x) => x.valor)).toEqual(direcoes.map((_, i) => String(200 + i)));
	});
});

describe('leitura dos endereços', () => {
	test('valores formatados (seta em código e texto, área/setor juntos)', () => {
		const v = dados.valoresEndereco(linha());
		expect(v).toMatchObject({
			'endereco.codigo': '125', 'endereco.nome': 'A1-03', 'endereco.seta': 'Cima e direita', 'endereco.seta_codigo': 'CD',
			'endereco.area_setor': 'Depósito – porta-paletes / Rua A', 'endereco.empresa': 'Exemplo Materiais', 'endereco.empresa_codigo': '1',
			'empresa.fantasia': 'Exemplo Materiais',
		});
		expect(dados.valoresEndereco(linha({ SETA: null, SETOR: null }))).toMatchObject({ 'endereco.seta': '', 'endereco.seta_codigo': '', 'endereco.area_setor': 'Depósito – porta-paletes' });
	});
	test('só as empresas liberadas (condição na consulta) e o inativo marcado', async () => {
		principal.query.mockResolvedValueOnce([linha(), linha({ CODIGO: 126, NOME: 'A1-04', ATIVO: 0 })]);
		const lista = await dados.enderecos(req, [125, 126]);
		const sql = principal.query.mock.calls[0][0];
		expect(sql).toMatch(/AND en\.id_filial IN \(1\)/);
		expect(sql).toMatch(/E\.NOME_REDUZ/);
		expect(lista.map((d) => [d.id, d.rotulo, d.inativo])).toEqual([[125, 'Endereço A1-03', false], [126, 'Endereço A1-04', true]]);
	});
});

describe('geração (origem ENDERECO)', () => {
	test('inativos ficam de fora com aviso e não entram no histórico', async () => {
		dados.enderecos.mockResolvedValueOnce([doc(1), doc(2, { inativo: true, rotulo: 'Endereço A1-9' }), doc(3)]);
		const r = await geracao.gerar(req, { modelo_id: 7, origem: 'ENDERECO', registros: [{ id: 1 }, { id: 2 }, { id: 3 }] }, { usuario: 'Teste' });
		expect(r.total).toBe(2);
		expect(r.avisos).toContain('1 endereço inativo não foi impresso: A1-9.');
		const historico = xlog.query.mock.calls[0][1].replacements;
		expect(historico.filter((v) => v === 'ENDERECO')).toHaveLength(2);
	});
	test('todos inativos: 422', async () => {
		dados.enderecos.mockResolvedValueOnce([doc(2, { inativo: true, rotulo: 'Endereço A1-9' })]);
		await expect(geracao.gerar(req, { modelo_id: 7, registros: [{ id: 2 }] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Nenhum endereço ativo para imprimir: A1-9 está inativo/) });
	});
	test('endereço de empresa não liberada (não lido): 404', async () => {
		dados.enderecos.mockResolvedValueOnce([doc(1)]);
		await expect(geracao.gerar(req, { modelo_id: 7, registros: [{ id: 1 }, { id: 9 }] })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/^Endereço não encontrado \(ou de empresa não liberada para você\): 9/), faltam: [9] });
	});
	test('modelo de outra origem: 422', async () => {
		modelos.ler.mockResolvedValueOnce({ ...pronto(), origem: 'PEDIDO', nome: 'Correios' });
		await expect(geracao.gerar(req, { modelo_id: 1, origem: 'ENDERECO', registros: [{ id: 1 }] })).rejects.toMatchObject({ status: 422 });
		expect(dados.enderecos).not.toHaveBeenCalled();
	});
	test('simulação com cópias: conta sem gerar o PDF', async () => {
		dados.enderecos.mockResolvedValueOnce([doc(1), doc(3)]);
		const r = await geracao.gerar(req, { modelo_id: 7, registros: [{ id: 1 }, { id: 3 }], copias: 2, simular: true });
		expect(r).toMatchObject({ simulado: true, total: 4, paginas: 4 });
		expect(xlog.query).not.toHaveBeenCalled();
	});
});
