/*
 * Modelos de documentos: tipo ordem_producao (services/documentos/provedores/producao.js, emissão em
 * services/ppcp/emissao_ordem.js), sem banco:
 *   - catálogo próprio (sem cliente/itens de venda), blocos prontos válidos e a prévia fictícia sem variável sobrando;
 *   - montarDados: datas, tempos, situação, características de texto, máquinas e operadores sem repetir;
 *   - importação dos modelos 'PR' do desktop: códigos próprios, »[COMP] com um só », [PROD] sem repetição, em branco;
 *   - render/disponiveis/previa: 424.04, reimpressão com 424.10, 404 fora da visibilidade, registro da emissão e histórico.
 * Rodar: npx jest test/geral/documento_modelo_ordem_producao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn('tx')) }));
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => () => criar(), config: () => '' }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: (s) => s === 'S' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/visibilidade_producao', () => ({ liberada: jest.fn(async (req, id) => Number(id) !== 999), condicao: jest.fn(async () => '') }));
jest.mock('../../controllers/ppcp/ordens_producao_consulta', () => ({
	lerOrdem: jest.fn(async (id) => ({ codigo: id, produto: 210, produto_descricao: 'Portão', quantidade: 4, situacao: 'A', situacao_calc: 'N', filial: 1, inicio: '2026-12-01 08:00' })),
	interno: { lerOperacoes: jest.fn(async () => []), lerPedidos: jest.fn(async () => []) },
}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => false) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const catalogo = require('../../services/documentos/catalogo');
const motor = require('../../services/documentos/motor');
const importacao = require('../../services/documentos/importacao_desktop');
const producao = require('../../services/documentos/provedores/producao');
const controller = require('../../controllers/geral/documento_modelo');

const TIPO = 'ordem_producao';
const MODELO = {
	id: 7, tipo: TIPO, descricao: 'Ficha da fábrica', filial: 0, padrao: 'S', ativo: 'S', todos: 'S', versao: 1, origem: 'web', origem_id: null, usuarios: 0,
	conteudo: '<p>OP {{ordem.codigo}} {{produto.descricao}}</p>', cabecalho: '', rodape: '', pagina: '{}',
};
let gravados;
let jaEmitida;
const negar = (codigo) => helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
const pedir = (fn, req) => new Promise((ok) => {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
	fn({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, ...req }, res);
});

beforeEach(() => {
	jest.clearAllMocks();
	gravados = [];
	jaEmitida = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	principal.query.mockImplementation(async (sql, o = {}) => {
		if (/^\s*INSERT/.test(sql)) { gravados.push(o.replacements); return [1, 1]; }
		if (/FROM impressao_relatorios/.test(sql)) return [{ qtd: jaEmitida }];
		if (/documento_modelo/.test(sql)) return [MODELO];
		return [];
	});
});

describe('catálogo e dados', () => {
	test('só os grupos da ordem: nada de cliente, itens ou totais de venda', () => {
		const vars = catalogo.variaveis(TIPO);
		expect(vars['material.quantidade'].lista).toBe('componentes_op');
		expect(vars['operacao.barras'].tipo).toBe('imagem');
		for (const fora of ['cliente.nome', 'item.descricao', 'totais.geral', 'documento.numero']) expect(vars[fora]).toBeUndefined();
		expect(catalogo.variaveis('pedido_venda')['ordem.codigo']).toBeUndefined();
		expect(catalogo.listas('pedido_venda').map((l) => l.chave)).not.toContain('componentes_op');
	});

	test('blocos prontos válidos e montados sem variável sobrando, com código de barras e imagem', async () => {
		const dados = await producao.ficticio();
		for (const b of catalogo.blocos(TIPO)) {
			expect({ bloco: b.chave, problemas: motor.validar(b.html, TIPO) }).toEqual({ bloco: b.chave, problemas: [] });
			expect(motor.renderizar(b.html, TIPO, dados)).not.toMatch(/\{\{/);
		}
		const html = motor.renderizar(catalogo.blocos(TIPO).find((b) => b.chave === 'op_completa').html, TIPO, dados);
		expect(html).toContain('ORDEM DE PRODUÇÃO Nº 1080');
		expect(html.match(/data:image\/png;base64/g)).toHaveLength(4);
		expect(html).toContain('3.000 MM');
	});

	test('todas as variáveis do tipo têm valor na prévia fictícia', async () => {
		const dados = await producao.ficticio();
		const faltam = Object.values(catalogo.variaveis(TIPO)).filter((v) => v.tipo !== 'pagina').filter((v) => {
			const [grupo, campo] = v.fonte.split('.');
			const base = v.lista ? dados[v.lista][0] : dados[grupo];
			return !base || !(campo in base);
		}).map((v) => v.chave);
		expect(faltam).toEqual([]);
	});

	test('montarDados: datas, tempos, produzido da última operação, características e recursos sem repetir', () => {
		const d = producao.montarDados({
			op: { codigo: 5, produto: 1, quantidade: '3.5', situacao: 'E', situacao_calc: 'A', inicio: '2026-12-01 08:05', termino: '1899-12-30 00:00', urgente: 'S' },
			produto: { custo_medio: 10, aplicacao: Buffer.from('Portão', 'latin1') },
			operacoes: [{ sequencia: 1, segundos_previstos: 90000, produzido: 9, perdido: 1 }, { sequencia: 2, segundos_previstos: 1800, produzido: 7, perdido: 2 }],
			caracteristicas: [{ tipo: 'TEXTO', valor_texto: 'Preto', unidade: 'UND' }, { tipo: 'NUMERO', valor: '1190.5000000', unidade: 'MM' }],
			recursos: [{ tipo: 'M', codigo: 1, nome: 'Serra', cadastro: 0 }, { tipo: 'M', codigo: 1, nome: 'Serra', cadastro: 0 }, { tipo: 'O', codigo: 9, nome: 'Montador', cadastro: 2, cadastro_nome: 'Ana' }],
		});
		expect(d.ordem).toMatchObject({ situacao: 'Encerrada', urgente: 'Sim', inicio_completo: '01/12/2026 08:05', termino_completo: '', tempo_previsto: '25:30', produzido: 7, perdido: 3 });
		expect(d.produto).toMatchObject({ aplicacao: 'Portão', custo_medio_total: 35 });
		expect(d.caracteristicas_op.map((c) => c.valor_unidade)).toEqual(['Preto', '1.190,5 MM']);
		expect(d.maquinas_op).toEqual([{ codigo: 1, nome: 'Serra' }]);
		expect(d.operadores_op).toEqual([{ codigo: 2, nome: 'Ana' }]);
	});

	test('código de barras só é gerado quando o modelo usa', async () => {
		const d = producao.montarDados({ op: { codigo: 5 }, operacoes: [{ cod_barras: '123' }] });
		await producao.completar(d, '{{operacao.codigo_barras}}');
		expect(d.operacoes_op[0].barras).toBe('');
		await producao.completar(d, '<img src="{{operacao.barras}}">');
		expect(d.operacoes_op[0].barras).toMatch(/^data:image\/png;base64,/);
	});
});

describe('importação dos modelos PR do desktop', () => {
	const converter = (linhas) => importacao.converter(linhas.join('\n'), { tipoDoc: 'PR', tipoWeb: TIPO });

	test('códigos próprios da ordem, repetição e linha do produto sem repetir', () => {
		const r = converter([
			'<P>OP »A0[000] - »A2[000] - »R1[000]</P>', '<TABLE BORDER=1>', '»»[PROD]', '<TR><TD>»F1[000]</TD><TD>»F5[040]</TD></TR>',
			'»[COMP]', '<TR><TD>»J3[000]</TD><TD>»J9[000]</TD></TR>', '»»[OPER]', '<TR><TD>»N6[000]</TD><TD>»N1[000]</TD></TR>', '</TABLE>',
		]);
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toContain('OP {{ordem.codigo}} - {{ordem.inicio_completo}} - {{usuario.nome}}');
		expect(r.conteudo).toMatch(/<tr><td>\{\{produto\.codigo\}\}/i);
		expect(r.conteudo).toMatch(/<tr data-repetir="componentes_op"><td>\{\{material\.descricao\}\}/i);
		expect(r.conteudo).toMatch(/<tr data-repetir="operacoes_op"><td>\{\{operacao\.sequencia\}\}/i);
		expect(r.conteudo).not.toContain('[PROD]');
		expect(motor.validar(r.conteudo, TIPO)).toEqual([]);
	});

	test('o que o desktop imprime em branco sai do modelo com aviso, também na linha repetida', () => {
		const r = converter(['<p>»B2[000]»A0[000]</p>', '»»[COMP]', '<p>»J3[000]»K0[000]</p>']);
		expect(r.pendentes).toEqual([]);
		expect(r.avisos.filter((a) => /em branco/.test(a))).toHaveLength(2);
		expect(r.conteudo).not.toContain('»');
	});

	test('código de lista fora da linha repetida fica para revisar', () => {
		const r = converter(['<p>»J3[000]</p>', '»»[OPER]', '<p>»J3[000] »N1[000]</p>']);
		expect(r.pendentes).toEqual([expect.objectContaining({ marcador: '»J3[000]', motivo: 'fora da linha repetida', vezes: 2 })]);
	});

	test('todo marcador da ordem tem tradução existente ou sai em branco', () => {
		const rotulos = require('../../services/documentos/marcadores_desktop.json').PR;
		const traducao = { ...importacao.SO_PR, ...Object.assign({}, ...Object.values(importacao.NA_REPETICAO_PR)) };
		expect(Object.keys(rotulos).filter((c) => !(c in traducao) && !(c in importacao.EM_BRANCO.PR))).toEqual([]);
		const vars = catalogo.variaveis(TIPO);
		expect(Object.values(traducao).filter((v) => !vars[v])).toEqual([]);
		for (const [lista, campos] of Object.entries(importacao.NA_REPETICAO_PR)) for (const v of Object.values(campos)) expect(vars[v].lista).toBe(lista);
	});
});

describe('imprimir', () => {
	const corpo = { tipo: TIPO, registro: 1080 };

	test('monta, registra a emissão e o histórico da ordem', async () => {
		const r = await pedir(controller.render, { body: corpo });
		expect(r.status).toBe(200);
		expect(r.corpo.html).toContain('OP 1080 Portão');
		expect(r.corpo.nome_arquivo).toBe('ordem_producao-1080');
		expect(gravados).toEqual([expect.objectContaining({ registro: '1080', usuario: 5, descricao: 'MaestriaTech - Ordem de produção (modelo Ficha da fábrica)' })]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'producoes', registroId: 1080, depois: { impressao: 'Impressa com o modelo "Ficha da fábrica"' } }));
	});

	test('sem 424.04: 403, nada registrado', async () => {
		negar('424.04');
		const r = await pedir(controller.render, { body: corpo });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toContain('424.04');
		expect(gravados).toEqual([]);
	});

	test('reimpressão: exige 424.10; com ela, o histórico diz que foi reimpressa', async () => {
		jaEmitida = 1;
		negar('424.10');
		const negado = await pedir(controller.render, { body: corpo });
		expect(negado.status).toBe(403);
		expect(negado.corpo.message).toContain('424.10');
		expect(gravados).toEqual([]);
		helper.verificarPermissao.mockImplementation(async () => true);
		expect((await pedir(controller.render, { body: corpo })).status).toBe(200);
		expect(auditoria.registrar.mock.calls[0][1].depois.impressao).toMatch(/^Reimpressa/);
	});

	test('ordem fora da visibilidade: 404 em render, disponiveis e previa', async () => {
		const registro = 999;
		expect((await pedir(controller.render, { body: { tipo: TIPO, registro } })).status).toBe(404);
		expect((await pedir(controller.disponiveis, { query: { tipo: TIPO, registro } })).status).toBe(404);
		expect((await pedir(controller.previa, { body: { tipo: TIPO, registro, conteudo: '<p>x</p>' } })).status).toBe(404);
	});

	test('disponiveis e previa com a ordem: não contam como impressão', async () => {
		const d = await pedir(controller.disponiveis, { query: { tipo: TIPO, registro: 1080 } });
		expect(d.corpo).toMatchObject({ tipo: TIPO, data: [{ codigo: 7, descricao: 'Ficha da fábrica' }] });
		const p = await pedir(controller.previa, { body: { tipo: TIPO, registro: 1080, conteudo: '<p>{{ordem.codigo}}</p>' } });
		expect(p.corpo).toMatchObject({ ficticio: false, titulo: 'Prévia - Ordem de produção 1080', avisos: [] });
		expect(gravados).toEqual([]);
	});
});
