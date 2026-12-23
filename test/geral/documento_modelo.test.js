/*
 * Modelos de documentos (services/documentos/*, controllers/geral/documento_modelo.js), sem banco:
 *   - motor: variáveis do catálogo e formatação, repetição (data-repetir), condições (data-se), escape dos valores,
 *     limpeza do HTML (scripts, eventos, links e imagens externas), validação (variável fora do catálogo, de lista fora
 *     da linha repetida), página X de Y e o documento para o Dompdf;
 *   - formatação: valor por extenso, CPF/CNPJ, telefone, datas;
 *   - importação do desktop: »XX[nnn] pela lista do tipo (LIST_OUTROS × LIST_OS), »»[PROD] na linha seguinte, logomarca,
 *     marcadores sem tradução para revisar, ¤ e ¥;
 *   - catálogo: grupos por tipo e blocos prontos válidos;
 *   - controller: 403 por função (1034.02/.03/.04/.06/.07 e a impressão 017.09), 422 com a lista, 409 ao excluir o padrão,
 *     404 de empresa não liberada, auditoria.
 * Com MODELOS_DESKTOP_DIR=<pasta com os .html exportados de config_impressao> roda também a conversão dos modelos reais
 * (só local; os arquivos não vão para o repositório).
 * Rodar: npx jest test/geral/documento_modelo
 */
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn('tx')),
}));
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: (s) => s === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1, 2]),
	liberada: jest.fn(async (req, f) => Number(f) !== 9),
	condicao: jest.fn(async () => ' AND FILIAL IN (1,2)'),
}));
jest.mock('../../services/compras/setor', () => ({ getEstoqueReal: jest.fn(async () => 42) }));
jest.mock('../../services/documentos/provedores/venda', () => {
	const real = jest.requireActual('../../services/documentos/provedores/venda');
	return { ...real, carregar: jest.fn() };
});

const fs = require('fs');
const path = require('path');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const html = require('../../services/documentos/html_seguro');
const motor = require('../../services/documentos/motor');
const formatar = require('../../services/documentos/formatar');
const catalogo = require('../../services/documentos/catalogo');
const importacao = require('../../services/documentos/importacao_desktop');
const venda = require('../../services/documentos/provedores/venda');
const controller = require('../../controllers/geral/documento_modelo');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const gravacoes = () => executados.filter((e) => /^\s*(INSERT|UPDATE|DELETE)/.test(e.sql));

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, ...req }, res));
	});
}

const LINHA = (id, extra = {}) => ({
	id, tipo: 'pedido_venda', descricao: `Modelo ${id}`, filial: 1, padrao: 'N', ativo: 'S', todos: 'N', versao: 1, origem: 'web', origem_id: null,
	criado_em: '2026-11-15 10:00', atualizado_em: '2026-11-15 10:00', atualizado_por: 'ana', criado_por: 'ana', empresa_nome: 'Loja Exemplo', usuarios: 0,
	conteudo: '<p>{{cliente.nome}}</p>', cabecalho: '', rodape: '', pagina: '{}', ...extra,
});

beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, repl: opcoes.replacements || {} });
		for (const [padrao, resposta] of regras) if (padrao.test(sql)) return typeof resposta === 'function' ? resposta(opcoes.replacements || {}) : resposta;
		if (/^\s*INSERT/.test(sql)) return [77, 1];
		return [];
	});
});

// ======================================================================================================== motor

describe('motor: variáveis, formatação e escape', () => {
	const dados = {
		cliente: { nome: 'Ana <b>& Cia</b>', documento: '11222333000181', telefone: '44999998888', email: '' },
		totais: { geral: 1234.56, descontos: 0, frete: 80 },
		documento: { data_emissao: '2026-11-15', observacoes: 'linha 1\nlinha 2' },
		itens: [{ descricao: 'Cadeira', quantidade: 2, total: 100 }, { descricao: 'Mesa', quantidade: 1.5, total: 2000 }],
	};
	test('troca a variável pelo valor formatado e escapa o HTML do cadastro', () => {
		const r = motor.renderizar('<p>{{cliente.nome}} - {{cliente.documento}} - {{cliente.telefone}}</p>', 'pedido_venda', dados);
		expect(r).toBe('<p>Ana &lt;b&gt;&amp; Cia&lt;/b&gt; - 11.222.333/0001-81 - (44) 99999-8888</p>');
	});
	test('valor por extenso, moeda com R$, data por extenso e formato pedido na variável', () => {
		const r = motor.renderizar('{{totais.geral_extenso}}|{{totais.geral_rs}}|{{documento.data_emissao_extenso}}|{{totais.geral|extenso}}|{{documento.data_emissao}}', 'pedido_venda', dados);
		expect(r).toBe('mil duzentos e trinta e quatro reais e cinquenta e seis centavos|R$ 1.234,56|15 de novembro de 2026|mil duzentos e trinta e quatro reais e cinquenta e seis centavos|15/11/2026');
	});
	test('quebra de linha do texto vira <br>', () => {
		expect(motor.renderizar('<p>{{documento.observacoes}}</p>', 'pedido_venda', dados)).toBe('<p>linha 1<br>linha 2</p>');
	});
	test('linha repetida para cada item, com as variáveis do item', () => {
		const r = motor.renderizar('<table><tbody><tr data-repetir="itens"><td>{{item.descricao}}</td><td>{{item.quantidade}}</td><td>{{item.total}}</td></tr></tbody></table>', 'pedido_venda', dados);
		expect(r).toBe('<table><tbody><tr><td>Cadeira</td><td>2</td><td>100,00</td></tr><tr><td>Mesa</td><td>1,5</td><td>2.000,00</td></tr></tbody></table>');
	});
	test('lista vazia: a linha some', () => {
		expect(motor.renderizar('<table><tbody><tr data-repetir="parcelas"><td>{{parcela.valor}}</td></tr></tbody></table>', 'pedido_venda', dados)).toBe('<table><tbody></tbody></table>');
	});
	test.each([
		['cliente.email', 'preenchido', '', false], ['cliente.email', 'vazio', '', true], ['cliente.nome', 'preenchido', '', true],
		['totais.descontos', 'preenchido', '', false], ['totais.frete', 'maior', '0', true], ['totais.frete', 'menor', '50', false],
		['totais.geral', 'igual', '1234,56', true], ['totais.geral', 'diferente', '1234.56', false],
		['documento.data_emissao', 'maior', '01/11/2026', true], ['cliente.nome', 'igual', 'ana <B>& cia</B>', true],
	])('condição %s %s %s → %s', (variavel, op, valor, mostra) => {
		const r = motor.renderizar(`<p data-se="${variavel}" data-se-op="${op}" data-se-valor="${html.escapar(valor)}">X</p>`, 'pedido_venda', dados);
		expect(r).toBe(mostra ? '<p>X</p>' : '');
	});
	test('marcador do desktop a revisar e imagem sem logomarca não saem no documento', () => {
		expect(motor.renderizar('<p>a<span data-revisar="»C7[000]">»C7[000]</span>b<img src="{{empresa.logo}}"></p>', 'pedido_venda', { empresa: { logo: '' } })).toBe('<p>ab</p>');
		const logo = 'data:image/png;base64,iVBORw0KGgo=';
		expect(motor.renderizar('<img src="{{empresa.logo}}">', 'pedido_venda', { empresa: { logo } })).toBe(`<img src="${logo}">`);
	});
	test('página X de Y vira os contadores do Dompdf', () => {
		expect(motor.renderizar('<p>{{pagina.numero}}/{{pagina.total}}</p>', 'pedido_venda', {})).toBe('<p><span class="doc-pag-num"></span>/<span class="doc-pag-total"></span></p>');
	});
	test('variável fora do catálogo não é trocada por nada do servidor', () => {
		expect(motor.renderizar('{{processo.env}}{{cliente.constructor}}', 'pedido_venda', dados)).toBe('');
	});
	test('documento completo: A4, margens, cabeçalho e rodapé fixos', () => {
		const { html: doc, orientacao } = motor.montar({ conteudo: '<p>Corpo</p>', cabecalho: '<p>Cab</p>', rodape: '<p>{{pagina.numero}}</p>', pagina: { orientacao: 'paisagem', altura_cabecalho: 20, altura_rodape: 10, margem_superior: 10 } }, 'pedido_venda', {}, 'T');
		expect(orientacao).toBe('paisagem');
		expect(doc).toContain('size: A4 landscape; margin: 30mm');
		expect(doc).toContain('<div id="doc-cabecalho"><p>Cab</p></div>');
		expect(doc).toContain('counter(pages)');
	});
	test('página: limites aplicados', () => {
		expect(motor.pagina({ margem_esquerda: 200, fonte_tamanho: 2, orientacao: 'x' })).toMatchObject({ margem_esquerda: 50, fonte_tamanho: 7, orientacao: 'retrato' });
	});
});

describe('limpeza do HTML (nada executa nem carrega de fora)', () => {
	test('scripts, estilos, eventos, iframes e links javascript somem', () => {
		const r = html.limpar('<p onclick="x()" style="color:red;background:url(http://x)">a<script>alert(1)</script><style>p{}</style></p><iframe src="x"></iframe><a href="javascript:alert(1)">l</a><a href="https://x.com">k</a>');
		expect(r).toBe('<p style="color: red">a</p><a>l</a><a href="https://x.com">k</a>');
	});
	test('imagem só embutida ou variável de imagem', () => {
		expect(html.limpar('<img src="http://x/a.png"><img src="data:image/png;base64,AAAA" onerror="x"><img src="{{empresa.logo}}">')).toBe('<img src="data:image/png;base64,AAAA"><img src="{{empresa.logo}}">');
	});
	test('atributos com aspas e entidades são reescritos escapados', () => {
		expect(html.limpar('<p data-se="cliente.nome" data-se-op="igual" data-se-valor="a&quot;&gt;<b>">x &lt; y</p>')).toBe('<p data-se="cliente.nome" data-se-op="igual" data-se-valor="a&quot;&gt;&lt;b&gt;">x &lt; y</p>');
	});
	test('HTML antigo: font, center, células sem fechamento e texto solto na tabela', () => {
		expect(html.limpar('<CENTER><FONT COLOR="#ff0000" SIZE=4>T</FONT></CENTER><TABLE><SMALL><TR><TD>a<TD>b</TABLE>'))
			.toBe('<div style="text-align: center"><span style="color: #ff0000; font-size: 12pt">T</span></div><table><tr><td>a</td><td>b</td></tr></table>');
	});
	test('classes: só as do documento (doc-*)', () => {
		expect(html.limpar('<table class="doc-sem-borda jodit x"><tr><td>a</td></tr></table>')).toBe('<table class="doc-sem-borda"><tr><td>a</td></tr></table>');
	});
});

describe('validação do modelo', () => {
	test('variável inexistente, de lista fora da repetição e formato inválido', () => {
		const p = motor.validar('<p>{{x.y}} {{item.total}} {{cliente.nome|zz}} {{ nada }}</p>', 'pedido_venda');
		expect(p).toHaveLength(4);
		expect(p.join(' ')).toMatch(/\{\{x\.y\}\} não existe/);
		expect(p.join(' ')).toMatch(/item\.total.*só vale dentro/);
	});
	test('contrato só existe no tipo contrato', () => {
		expect(motor.validar('{{contrato.fim_vigencia}}', 'pedido_venda')).toHaveLength(1);
		expect(motor.validar('{{contrato.fim_vigencia}}', 'contrato_venda')).toHaveLength(0);
	});
	test('condição de comparação sem valor', () => {
		expect(motor.validar('<p data-se="totais.geral" data-se-op="maior">x</p>', 'pedido_venda')[0]).toMatch(/precisa de um valor/);
	});
	test.each(Object.keys(catalogo.TIPOS))('blocos prontos do tipo %s são válidos', (tipo) => {
		for (const b of catalogo.blocos(tipo)) expect([b.chave, motor.validar(b.html, tipo)]).toEqual([b.chave, []]);
	});
});

describe('formatação', () => {
	test.each([[1, 'um real'], [0.01, 'um centavo'], [1000, 'mil reais'], [1100, 'mil e cem reais'], [2500000, 'dois milhões e quinhentos mil reais'], [1234567, 'um milhão duzentos e trinta e quatro mil quinhentos e sessenta e sete reais'], [1000000, 'um milhão de reais'], [21.5, 'vinte e um reais e cinquenta centavos']])(
		'%s por extenso', (v, e) => expect(formatar.moedaExtenso(v)).toBe(e));
	test('vazios e datas zeradas do desktop', () => {
		expect(formatar.formatar('1899-12-30', 'data')).toBe('');
		expect(formatar.formatar(null, 'moeda')).toBe('');
		expect(formatar.formatar('(00)0000-0000', 'telefone')).toBe('');
		expect(formatar.formatar('2026-11-01', 'data_extenso')).toBe('1º de novembro de 2026');
		expect(formatar.formatar('52998224725', 'documento')).toBe('529.982.247-25');
		expect(formatar.formatar(12.5, 'percentual')).toBe('12,5%');
	});
});

// ================================================================================================== importação

describe('importação dos modelos HTML do desktop', () => {
	const MODELO = [
		'<HTML><HEAD><TITLE>Pedido »F0[000]</TITLE></HEAD><BODY>',
		'<TABLE><TR><TD><IMG SRC="logo.jpg"></TD><TD>»H4[000] - ¤Fone¤ »I1[040]</TD></TR></TABLE>',
		'<P>Cliente: »A1[000] (»A8[000]) - »S0[000]</P>',
		'<TABLE BORDER=1>',
		'»»[PROD]',
		'<TR><TD>»C5[000]</TD><TD>»C9[000]</TD><TD>»D1[000]</TD><TD>»N4[000]</TD><TD>»C7[000]</TD></TR>',
		'</TABLE>',
		'»»[PARC]',
		'<P>»E6[000] - »E8[000] - »E7[000]</P>',
		'»»[CHEC]',
		'<P>check</P>',
		'<P>Total: »H2[000] (»Z9[000]) ¥ »C9[000]</P>',
		'</BODY></HTML>',
	].join('\r\n');

	test('pedido de venda (LIST_OS): traduz, repete a linha seguinte e marca o que não tem tradução', () => {
		const r = importacao.converter(MODELO, { tipoDoc: 'PV', tipoWeb: 'pedido_venda' });
		expect(r.lista).toBe('OS');
		expect(r.conteudo).toContain('<img src="{{empresa.logo}}">');
		expect(r.conteudo).toContain('{{empresa.razao_social}} - "Fone" {{empresa.telefone}}');
		expect(r.conteudo).toContain('<tr data-repetir="itens"><td>{{item.sequencia}}</td><td>{{item.descricao}}</td><td>{{item.quantidade}}</td><td>{{item.total}}</td>');
		expect(r.conteudo).toContain('<div data-repetir="parcelas"><p>{{parcela.numero}} - {{parcela.vencimento}} - {{parcela.valor}}</p></div>');
		expect(r.conteudo).toContain('{{totais.geral}} ({{totais.geral_extenso}}) \\ ');
		// Tabela sem BORDER continua sem borda; a com BORDER=1 fica com
		expect(r.conteudo).toMatch(/<table class="doc-sem-borda"><tr><td><img/);
		expect(r.conteudo).toContain('<table><tr data-repetir');
		const marcadores = r.pendentes.map((p) => p.marcador);
		// S0 no LIST_OS é "Série do produto" (sem equivalente); »»[CHEC] fora da OS; C9 fora da linha repetida
		expect(marcadores).toEqual(expect.arrayContaining(['»S0[000]', '»»[CHEC]', '»C9[000]']));
		// C7 na linha do produto é o código de barras
		expect(marcadores).not.toContain('»C7[000]');
		expect(r.conteudo).toContain('<td>{{item.codigo_barras}}</td>');
		expect(r.pendentes.find((p) => p.marcador === '»S0[000]').rotulo).toMatch(/Série do produto/);
		expect(r.avisos.join(' ')).toMatch(/largura fixa/);
		expect(motor.validar(r.conteudo, 'pedido_venda')).toEqual([]);
	});
	test('o mesmo código muda de sentido pela lista (S0 em LIST_OUTROS é o solicitante, que o desktop imprime em branco)', () => {
		const r = importacao.converter('<p>»S0[000]</p>', { tipoDoc: 'OV', tipoWeb: 'orcamento_venda' });
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toBe('<p></p>');
		expect(r.avisos.join(' ')).toMatch(/»S0 \(Código do solicitante\) sai em branco/);
	});
	test('contrato: representante, testemunhas e vigência', () => {
		const r = importacao.converter('<p>»Z6[000] »Y5[000] »Z2[000] »V5[000] »CX3[000]</p>', { tipoDoc: 'C', tipoWeb: 'contrato_venda' });
		expect(r.conteudo).toBe('<p>{{contrato.representante_nome}} {{contrato.testemunha1_nome}} {{contrato.testemunha1_cpf}} {{contrato.inicio_vigencia}} {{contrato.meses_vigencia}}</p>');
		expect(r.pendentes).toEqual([]);
	});
	test('variável de contrato num orçamento fica para revisar', () => {
		const r = importacao.converter('<p>»V5[000]</p>', { tipoDoc: 'OV', tipoWeb: 'orcamento_venda' });
		expect(r.pendentes[0].motivo).toMatch(/não existe neste tipo/);
	});

	const DIR = process.env.MODELOS_DESKTOP_DIR;
	(DIR ? test : test.skip)('modelos reais exportados (local): todos convertem e passam na validação', () => {
		let traduzidos = 0;
		let pendentes = 0;
		for (const arquivo of fs.readdirSync(DIR).filter((f) => f.endsWith('.html'))) {
			const tipoDoc = arquivo.replace(/\.html$/, '').split('_')[1];
			const tipoWeb = { OV: 'orcamento_venda', PV: 'pedido_venda', C: 'contrato_venda' }[tipoDoc] || 'pedido_venda';
			const r = importacao.converter(fs.readFileSync(path.join(DIR, arquivo), 'utf8'), { tipoDoc, tipoWeb });
			expect([arquivo, motor.validar(r.conteudo, tipoWeb)]).toEqual([arquivo, []]);
			traduzidos += r.traduzidos;
			pendentes += r.pendentes.reduce((s, p) => s + p.vezes, 0);
		}
		console.log(`Modelos do desktop: ${traduzidos} marcadores traduzidos, ${pendentes} para revisar`);
		expect(traduzidos).toBeGreaterThan(0);
	});
});

// ============================================================================================== catálogo/dados

describe('catálogo e dados', () => {
	test('grupo Contrato só no contrato; listas marcadas', () => {
		expect(catalogo.grupos('pedido_venda').map((g) => g.grupo)).not.toContain('Contrato');
		expect(catalogo.grupos('contrato_venda').map((g) => g.grupo)).toContain('Contrato');
		expect(catalogo.variaveis('pedido_venda')['item.total'].lista).toBe('itens');
	});
	test('dados fictícios montam todos os totais e o modelo inteiro sem erro', async () => {
		const d = await venda.ficticio('contrato_venda');
		expect(d.totais.geral).toBeCloseTo(d.totais.parcelas, 2);
		expect(d.contrato.meses_vigencia).toBe(12);
		const todos = catalogo.blocos('contrato_venda').map((b) => b.html).join('');
		expect(motor.renderizar(todos, 'contrato_venda', d)).not.toMatch(/\{\{/);
	});
	test('tipo pelo registro: orçamento, pedido, contrato, OS (qualquer fase) e devolução', () => {
		expect(venda.tipoDoRegistro({ tipo: 1, entidade: 'Orçamento de venda' })).toBe('orcamento_venda');
		expect(venda.tipoDoRegistro({ tipo: 2, entidade: 'Pedido de venda' })).toBe('pedido_venda');
		expect(venda.tipoDoRegistro({ tipo: 4 })).toBe('contrato_venda');
		expect(venda.tipoDoRegistro({ tipo: 3, entidade: 'Pedido de venda' })).toBe('ordem_servico');
		expect(venda.tipoDoRegistro({ tipo: 5 })).toBe('devolucao_venda');
		expect(venda.tipoDoRegistro({ tipo: 9 })).toBeNull();
	});
});

// ================================================================================================= controller

const LER = /WHERE m\.ID = :id/;
describe('controller: permissões, validação, vínculo e auditoria', () => {
	const negar = (codigo) => helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
	const CORPO = { descricao: 'Pedido padrão', tipo: 'pedido_venda', filial: 1, conteudo: '<p>{{cliente.nome}}</p>' };

	test.each([
		['create', '1034.02', { body: CORPO }], ['update', '1034.03', { params: { id: '1' }, body: CORPO }], ['delete', '1034.04', { params: { id: '1' } }],
		['padrao', '1034.07', { params: { id: '1' } }], ['desktop', '1034.06', {}], ['desktopConverter', '1034.06', { params: { codigo: '1' } }],
		['restaurar', '1034.03', { params: { id: '1', versao: '1' } }], ['index', '1034.01', {}],
	])('%s sem %s: 403 com o caminho e nada gravado', async (acao, codigo, req) => {
		negar(codigo);
		const r = await pedir(controller[acao], req);
		expect(r.status).toBe(403);
		expect(r.corpo.message).toContain(codigo);
		expect(r.corpo.message).toContain('1034 - Modelos de documentos');
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('importado do desktop precisa também da 1034.06', async () => {
		negar('1034.06');
		const r = await pedir(controller.create, { body: { ...CORPO, origem: 'desktop', origem_id: 3 } });
		expect(r.status).toBe(403);
	});

	test('422 com todos os problemas de uma vez', async () => {
		const r = await pedir(controller.create, { body: { descricao: '', tipo: 'nada', filial: 9, conteudo: '' } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros).toEqual(expect.arrayContaining([
			'Informe a descrição do modelo.', expect.stringMatching(/tipo de documento/), expect.stringMatching(/A empresa 9 não existe/), 'Escreva o texto do documento.',
		]));
		expect(gravacoes()).toHaveLength(0);
	});

	test('422: variável fora do catálogo e descrição repetida (sem diferenciar maiúsculas)', async () => {
		quando(/FROM dp_principal\.empresas WHERE FILIAL/, [{ FILIAL: 1 }]);
		let r = await pedir(controller.create, { body: { ...CORPO, conteudo: '<p>{{cliente.senha}}</p>' } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros[0]).toMatch(/cliente\.senha/);
		quando(/UPPER\(TRIM\(DESCRICAO\)\) = UPPER/, [{ id: 4 }]);
		r = await pedir(controller.create, { body: CORPO });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/Já existe o modelo "Pedido padrão"/);
	});

	test('cadastra limpo, entra como padrão e registra a auditoria', async () => {
		quando(/FROM dp_principal\.empresas WHERE FILIAL/, [{ FILIAL: 1 }]);
		quando(LER, [LINHA(77, { padrao: 'S' })]);
		quando(/SELECT COUNT\(\*\) versoes/, [{ versoes: 0 }]);
		quando(/SELECT CODIGO c FROM dp_publico\.cad_vend/, [{ c: 3 }]);
		const r = await pedir(controller.create, { body: { ...CORPO, conteudo: '<p onclick="x">{{cliente.nome}}<script>x</script></p>', usuarios: [3] } });
		expect(r.status).toBe(201);
		const insert = gravacoes().find((g) => /INSERT INTO dp_principal\.documento_modelo \(/.test(g.sql));
		expect(insert.repl.conteudo).toBe('<p>{{cliente.nome}}</p>');
		expect(gravacoes().some((g) => /SET PADRAO = 'S'/.test(g.sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'documento_modelo', acao: 'I', registroId: 77 }));
	});

	test('alterar guarda a versão anterior e registra antes/depois', async () => {
		quando(/FROM dp_principal\.empresas WHERE FILIAL/, [{ FILIAL: 1 }]);
		let lido = 0;
		quando(LER, () => [LINHA(5, lido++ ? { versao: 2, conteudo: '<p>{{cliente.apelido}}</p>' } : {})]);
		quando(/SELECT VERSAO, DESCRICAO, CONTEUDO/, [{ VERSAO: 1, DESCRICAO: 'Modelo 5', CONTEUDO: '<p>{{cliente.nome}}</p>' }]);
		quando(/SELECT COUNT\(\*\) versoes/, [{ versoes: 1 }]);
		const r = await pedir(controller.update, { params: { id: '5' }, body: { ...CORPO, descricao: 'Modelo 5', conteudo: '<p>{{cliente.apelido}}</p>' } });
		expect(r.status).toBe(200);
		expect(gravacoes().some((g) => /INSERT INTO dp_principal\.documento_modelo_versao/.test(g.sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 5 }));
	});

	test('empresa não liberada: 404 ao ler, alterar e excluir', async () => {
		quando(LER, [LINHA(8, { filial: 9 })]);
		for (const [acao, req] of [['read', { params: { id: '8' } }], ['update', { params: { id: '8' }, body: CORPO }], ['delete', { params: { id: '8' } }]]) {
			const r = await pedir(controller[acao], req);
			expect([acao, r.status]).toEqual([acao, 404]);
		}
		expect(gravacoes()).toHaveLength(0);
	});

	test('excluir o padrão ativo: 409, nada excluído (tudo ou nada)', async () => {
		quando(LER, (r) => [LINHA(r.id, { padrao: r.id === 2 ? 'S' : 'N' })]);
		const r = await pedir(controller.delete, { params: { id: '1,2' } });
		expect(r.status).toBe(409);
		expect(r.corpo.bloqueados).toHaveLength(1);
		expect(r.corpo.sugestao).toBe('inativar');
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('excluir sem padrão: apaga e audita cada um depois', async () => {
		quando(LER, (r) => [LINHA(r.id)]);
		const r = await pedir(controller.delete, { params: { id: '1,2' } });
		expect(r.status).toBe(200);
		expect(gravacoes().filter((g) => /DELETE FROM dp_principal\.documento_modelo WHERE/.test(g.sql))).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});

	test('definir padrão: modelo inativo é recusado (422)', async () => {
		quando(LER, [LINHA(3, { ativo: 'N' })]);
		const r = await pedir(controller.padrao, { params: { id: '3' } });
		expect(r.status).toBe(422);
		expect(gravacoes()).toHaveLength(0);
	});

	test('imprimir (render) sem 019.08 no pedido: 403 com o caminho da permissão de imprimir', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 50, tipo: 1, entidade: 'Pedido de venda', filial: 1, situacao: 'AI' }, dados: {} });
		negar('019.08');
		const r = await pedir(controller.render, { body: { registro: 50 } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toContain('019.08');
	});

	test('imprimir: usa só os modelos liberados ao usuário e o padrão primeiro', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 50, tipo: 1, entidade: 'Orçamento de venda', filial: 1, situacao: 'EA' }, dados: { cliente: { nome: 'Cliente X' } } });
		quando(/m\.TIPO = :tipo AND m\.ATIVO = 'S'/, [LINHA(7, { tipo: 'orcamento_venda', padrao: 'S' })]);
		quando(LER, [LINHA(7, { tipo: 'orcamento_venda', conteudo: '<p>{{cliente.nome}}</p>' })]);
		const r = await pedir(controller.render, { body: { registro: 50 } });
		expect(r.status).toBe(200);
		expect(r.corpo.html).toContain('<p>Cliente X</p>');
		expect(r.corpo.modelo.codigo).toBe(7);
		const consulta = executados.find((e) => /m\.TIPO = :tipo AND m\.ATIVO = 'S'/.test(e.sql));
		expect(consulta.sql).toMatch(/LIBERADO_TODOS = 'S' OR EXISTS/);
	});

	test('imprimir sem modelo liberado: 404 explicando onde cadastrar', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 50, tipo: 4, entidade: 'Contrato', filial: 1, situacao: 'EA' }, dados: {} });
		const r = await pedir(controller.render, { body: { registro: 50 } });
		expect(r.status).toBe(404);
		expect(r.corpo.message).toMatch(/Modelos de documentos/);
	});

	test('supervisor vê todos os modelos (sem a condição de liberação)', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 50, tipo: 4, entidade: 'Contrato', filial: 1, situacao: 'EA' }, dados: {} });
		await pedir(controller.render, { supervisor: 'S', body: { registro: 50 } });
		const consulta = executados.find((e) => /m\.TIPO = :tipo AND m\.ATIVO = 'S'/.test(e.sql));
		expect(consulta.sql).not.toMatch(/LIBERADO_TODOS = 'S'/);
	});

	test('registro de outra empresa/vendedor: o 404 do pedido de venda passa adiante', async () => {
		venda.carregar.mockRejectedValue(new venda.ErroProvedor(404, 'Registro de venda não encontrado.'));
		const r = await pedir(controller.render, { body: { registro: 51 } });
		expect(r.status).toBe(404);
	});
});

// ============================================================================================ OS e devolução

describe('ordem de serviço e devolução', () => {
	test('catálogo: grupos próprios só no tipo, itens com o nome do tipo e check-lists só na OS', () => {
		const os = catalogo.grupos('ordem_servico').map((g) => g.grupo);
		expect(os).toEqual(expect.arrayContaining(['Ordem de serviço', 'Produto do cliente', 'Check-lists', 'Peças']));
		expect(os).not.toContain('Contrato');
		expect(catalogo.grupos('devolucao_venda').map((g) => g.grupo)).toEqual(expect.arrayContaining(['Itens devolvidos']));
		expect(catalogo.grupos('pedido_venda').map((g) => g.grupo)).not.toContain('Ordem de serviço');
		expect(catalogo.listas('ordem_servico').map((l) => l.chave)).toContain('checklists');
		expect(catalogo.listas('pedido_venda').map((l) => l.chave)).not.toContain('checklists');
		expect(catalogo.listas('devolucao_venda').find((l) => l.chave === 'itens').plural).toBe('Itens devolvidos');
		expect(motor.validar('{{os.tipo}}', 'pedido_venda')).toHaveLength(1);
		expect(motor.validar('<table><tbody><tr data-repetir="checklists"><td>{{checklist.itens}}</td></tr></tbody></table>', 'pedido_venda').join(' ')).toMatch(/não existe/);
	});
	test('dados fictícios da OS e da devolução preenchem os blocos do tipo', async () => {
		for (const tipo of ['ordem_servico', 'devolucao_venda']) {
			const d = await venda.ficticio(tipo);
			const html = catalogo.blocos(tipo).map((b) => b.html).join('');
			expect([tipo, motor.validar(html, tipo)]).toEqual([tipo, []]);
			expect(motor.renderizar(html, tipo, d)).not.toMatch(/\{\{/);
		}
		const os = await venda.ficticio('ordem_servico');
		const r = motor.renderizar(catalogo.blocos('ordem_servico').find((b) => b.chave === 'checklists').html, 'ordem_servico', os);
		expect(r).toContain('<td>Recebimento do equipamento</td><td>Cabo de força, Fonte, Gabinete sem trincas</td>');
		expect(motor.renderizar('{{os.local}} {{os.hora_inicio}} {{equipamento.serie}} {{os.dias_garantia}}', 'ordem_servico', os)).toBe('Interna 08:00 SN-0099812 90');
		const dv = await venda.ficticio('devolucao_venda');
		expect(motor.renderizar(catalogo.blocos('devolucao_venda').find((b) => b.chave === 'termo_devolucao').html, 'devolucao_venda', dv)).toContain('referentes ao pedido 1180');
	});
	test('montarDados da OS: horas zeradas e garantia vazia não aparecem; local E/I por extenso', () => {
		const d = venda.montarDados({ tipo: 3, itens: [], servicos: [], parcelas: [], os_local: 'E', tipo_os_nome: 'Preventiva', observacoes: 'Ruído' },
			{ complemento: { observacoes2: 'Ajuste', os: { hora_inicio: '00:00:00', hora_termino: '17:20:00' }, equipamento: {}, checklists: [] } });
		expect(d.os).toMatchObject({ local: 'Externa', hora_inicio: '', hora_termino: '17:20', defeito: 'Ruído', solucao: 'Ajuste', data_garantia: '' });
		expect(d.checklists).toEqual([]);
	});
	test('importação de OS (LIST_OS): técnico, equipamento, horas, defeito/solução e check-lists com »»[ITEN]', () => {
		const modelo = [
			'<P>OS »F0[000] - »R6[000] (»R7[000]) - Técnico »YY[000] - Início »R1[000] »R2[000]</P>',
			'<P>Equipamento »R8[000] - »R9[000] - Série »S0[000] - Modelo »T10[000] - Defeito »T16[000] - NF »S1[000]</P>',
			'<P>Defeito: »F4[000] / Solução: »N9[000]</P>',
			'<TABLE>',
			'»»[CHEC]',
			'»»[ITEN]',
			'<TR><TD>»S4[000]</TD><TD>»Q9[000]</TD></TR>',
			'</TABLE>',
		].join('\r\n');
		const r = importacao.converter(modelo, { tipoDoc: 'OS', tipoWeb: 'ordem_servico' });
		expect(r.conteudo).toContain('{{os.tipo}} ({{os.local}}) - Técnico {{os.tecnico_execucao}} - Início {{os.data_inicio}} {{os.hora_inicio}}');
		expect(r.conteudo).toContain('{{equipamento.codigo}} - {{equipamento.descricao}} - Série {{equipamento.serie}} - Modelo {{equipamento.modelo}} - Defeito {{equipamento.defeito}} - NF {{os.nf_entrada}}');
		expect(r.conteudo).toContain('Defeito: {{os.defeito}} / Solução: {{os.solucao}}');
		expect(r.conteudo).toContain('<tr data-repetir="checklists"><td>{{checklist.descricao}}</td><td>{{checklist.itens}}</td></tr>');
		expect(r.pendentes.map((p) => p.marcador)).toEqual(['»»[ITEN]']);
		expect(motor.validar(r.conteudo, 'ordem_servico')).toEqual([]);
	});
	test('importação de devolução (LIST_OUTROS): marcadores de OS não existem nela e ficam para revisar', () => {
		const r = importacao.converter('<p>»F0[000] »A1[000] »H2[000] »Í4[000]</p>', { tipoDoc: 'DV', tipoWeb: 'devolucao_venda' });
		expect(r.lista).toBe('OUTROS');
		expect(r.conteudo).toContain('{{documento.numero}} {{cliente.nome}} {{totais.geral}}');
		expect(r.pendentes.map((p) => p.marcador)).toEqual(['»Í4[000]']);
	});
	test('imprimir OS: em aberto confere 017.09; já aprovada (pedido de OS) confere 019.08', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 49, tipo: 3, entidade: 'Ordem de serviço', filial: 1, situacao: 'EA' }, dados: {} });
		helper.verificarPermissao.mockImplementation(async (c) => c !== '017.09');
		let r = await pedir(controller.render, { body: { registro: 49 } });
		expect([r.status, r.corpo.permissao]).toEqual([403, '017.09']);
		venda.carregar.mockResolvedValue({ registro: { codigo: 49, tipo: 3, entidade: 'Pedido de venda', filial: 1, situacao: 'AI' }, dados: {} });
		helper.verificarPermissao.mockImplementation(async (c) => c !== '019.08');
		r = await pedir(controller.render, { body: { registro: 49 } });
		expect([r.status, r.corpo.permissao]).toEqual([403, '019.08']);
	});
	test('imprimir devolução: escolhe entre os modelos de devolução', async () => {
		venda.carregar.mockResolvedValue({ registro: { codigo: 215, tipo: 5, entidade: 'Orçamento de venda', filial: 1, situacao: 'EA' }, dados: {} });
		quando(/m\.TIPO = :tipo AND m\.ATIVO = 'S'/, (repl) => (repl.tipo === 'devolucao_venda' ? [LINHA(30, { tipo: 'devolucao_venda', padrao: 'S' })] : []));
		quando(LER, [LINHA(30, { tipo: 'devolucao_venda', conteudo: '<p>{{documento.numero}}</p>' })]);
		const r = await pedir(controller.render, { body: { registro: 215 } });
		expect(r.status).toBe(200);
		expect(r.corpo.tipo).toBe('devolucao_venda');
	});
});

// ============================================================================ variáveis do desktop (chamado 52397)

describe('variáveis do desktop sem equivalente (modelo PV): itens, serviços, transportadora e repetições', () => {
	const { tributosItem } = require('../../services/documentos/tributos_item');
	const item = (x = {}) => ({ QUANTIDADE: 10, UNITARIO: 100, DESCONTO: 50, FATOR_QTDE: 1, TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 10, CST: '010', ...x });

	test('IPI do item como a impressão do desktop (»Q1): percentual, com desconto antes do tributo e por unidade', () => {
		// Sem o desconto antes do tributo e sem subtrair o desconto da base: 1000 × 10%
		expect(tributosItem(item()).ipi).toBe(100);
		expect(tributosItem(item({ SUBTRAI_DESCONTO_BASE_IPI: 'S' })).ipi).toBe(95);
		expect(tributosItem(item(), { descontoAntesDoTributo: true }).ipi).toBe(95);
		// Frete no IPI
		expect(tributosItem(item({ FRETE_IPI: 'S', FRETE: 100 })).ipi).toBe(110);
		// IPI por unidade: quantidade × fator × valor
		const v = tributosItem(item({ TIPO_TRIBUT_IPI: 'V', ALIQ_VAL_IPI: 1.5, FATOR_QTDE: 2 }));
		expect(v.ipi).toBe(30);
		expect(v.percentual_ipi).toBe('1,5000');
		expect(tributosItem(item()).percentual_ipi).toBe('10,00%');
	});
	test('ICMS-ST do item (»Í7) e unitário (»Á5): MVA, CST 60 sem ST e CTM', () => {
		// Base = 950 + IPI 100 = 1050; MVA 40% → 1470; 18% = 264,60
		const st = tributosItem(item({ ALIQ_SUBST: 18, MARG_SUBST: 40, APLIC_MVA: 'A' }));
		expect(st.icms_st).toBe(264.6);
		expect(st.icms_st_unitario).toBe(26.46);
		// Com o ICMS próprio a subtrair (incidência 100%, 12%): 264,60 - 114,00
		expect(tributosItem(item({ ALIQ_SUBST: 18, MARG_SUBST: 40, INCID_SUBTR: 100, ALIQ_SUBTR: 12 }), { regimeNormal: true }).icms_st).toBe(150.6);
		expect(tributosItem(item({ ALIQ_SUBST: 18, MARG_SUBST: 40, CST: '060' })).icms_st).toBe(0);
		// CTM: (950 + IPI 100) × (1 + 40%) × CTM 5% do cliente
		expect(tributosItem(item({ ALIQ_SUBST: 18, MARG_SUBST: 40 }), { ctm: 'C', ctmCliente: 5 }).icms_st).toBe(73.5);
	});
	test('montarDados: total + tributos, aprovado, estoque, grupo do serviço e transportadora "O MESMO" sem transportadora', () => {
		const d = venda.montarDados({
			codigo: 1, tipo: 1, itens: [{ sequencia: 1, produto_codigo: 5, descricao: 'X', quantidade: 10, unitario: 100, desconto: 50 }],
			servicos: [{ sequencia: 1, servico_codigo: 3, descricao: 'S', quantidade: 1, unitario: 10, desconto: 0 }], parcelas: [],
		}, {
			extrasProdutos: new Map([[5, { codigo_barras: '789', identificacao_1: 'ID1' }]]),
			extrasItens: new Map([[1, { ipi: 100, icms_st: 264.6, icms_st_unitario: 26.46, percentual_ipi: '10,00%', aprovado: 'APROVADO', estoque: 7 }]]),
			extrasServicos: new Map([[1, { grupo: 'Instalação', aprovado: 'CORTESIA' }]]),
			complemento: { setor_codigo: 3, grades: [{ sequencia: 1, codigo: 15, descricao: 'Camiseta', quantidade: 2, unitario: 10, desconto: 2 }] },
		});
		expect(d.itens[0]).toMatchObject({ codigo_barras: '789', identificacao_1: 'ID1', ipi: 100, total_tributos: 1314.6, unitario_tributos: 131.46, aprovado: 'APROVADO', estoque: 7 });
		expect(d.servicos[0]).toMatchObject({ grupo: 'Instalação', aprovado: 'CORTESIA' });
		expect(d.transportadora.nome).toBe('O MESMO');
		expect(d.documento.setor_codigo).toBe('3');
		expect(d.grades[0]).toMatchObject({ total_bruto: 20, total: 18, unitario_liquido: 9, percentual_desconto: 10 });
	});
	test('importação do modelo PV: os marcadores do chamado viram variáveis e nada fica para revisar', () => {
		const modelo = [
			'<P>Transportadora: »F8[000] - »FF5[000]/»FF6[000]</P>',
			'<TABLE BORDER=1>',
			'»»[PROD]',
			'<TR><TD>»C6[000]</TD><TD>»C7[000]</TD><TD>»C8[000]</TD><TD>»Q1[000]</TD><TD>»V3[000]</TD><TD>»Á5[000]</TD><TD>»D4[000]</TD><TD>»Ê7[000]</TD></TR>',
			'»»[SERV]',
			'<TR><TD>»D6[000]</TD><TD>»D8[000]</TD><TD>»E4[000]</TD></TR>',
			'»»[GRAD]',
			'<TR><TD>»M2[000]</TD><TD>»M4[000]</TD><TD>»M7[000]</TD><TD>»O6[000]</TD></TR>',
			'»»[CONT]',
			'<TR><TD>»A20[000]</TD><TD>»A22[000]</TD><TD>»A26[000]</TD></TR>',
			'»»[SOCIO]',
			'<TR><TD>»CX5[000]</TD><TD>»CX6[000]</TD><TD>»CX7[000]</TD></TR>',
			'</TABLE>',
		].join('\r\n');
		const r = importacao.converter(modelo, { tipoDoc: 'PV', tipoWeb: 'pedido_venda' });
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toContain('{{transportadora.nome}} - {{transportadora.cidade}}/{{transportadora.uf}}');
		expect(r.conteudo).toContain('<tr data-repetir="itens"><td>{{item.codigo}}</td><td>{{item.codigo_barras}}</td><td>{{item.identificacao_1}}</td><td>{{item.ipi}}</td><td>{{item.total_tributos}}</td><td>{{item.icms_st_unitario}}</td><td>{{item.aprovado}}</td><td>{{item.estoque}}</td>');
		expect(r.conteudo).toContain('<tr data-repetir="servicos"><td>{{servico.codigo}}</td><td>{{servico.grupo}}</td><td>{{servico.aprovado}}</td>');
		expect(r.conteudo).toContain('<tr data-repetir="grades"><td>{{grade.codigo}}</td>');
		expect(r.conteudo).toContain('<tr data-repetir="contatos"><td>{{contato.nome}}</td>');
		expect(r.conteudo).toContain('<tr data-repetir="socios"><td>{{socio.nome}}</td>');
		expect(motor.validar(r.conteudo, 'pedido_venda')).toEqual([]);
		// Código do setor (»GG1) e o Ê9 do produto só na lista LIST_OUTROS
		const ov = importacao.converter('<p>»GG1[000]</p>\n»»[PROD]\n<p>»Ê9[000]</p>', { tipoDoc: 'OV', tipoWeb: 'orcamento_venda' });
		expect(ov.conteudo).toContain('{{documento.setor_codigo}}');
		expect(ov.conteudo).toContain('{{item.total_tributos}}');
		// Marcador de sócio fora da linha repetida fica para revisar
		expect(importacao.converter('<p>»CX5[000]</p>', { tipoDoc: 'PV', tipoWeb: 'pedido_venda' }).pendentes.map((p) => p.marcador)).toEqual(['»CX5[000]']);
	});
	test('OS: »»[CHEC] + linha + »»[ITEN] + linha vira o check-list com uma linha por item, e o lote (»T2)', async () => {
		const modelo = ['<P>Lote: »T2[000]</P>', '<TABLE>', '»»[CHEC]', '<TR><TD>»S4[000]</TD></TR>', '»»[ITEN]', '<TR><TD>»S5[000] - »S6[000]</TD></TR>', '</TABLE>'].join('\n');
		const r = importacao.converter(modelo, { tipoDoc: 'OS', tipoWeb: 'ordem_servico' });
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toContain('{{os.lote}}');
		expect(r.conteudo).toContain('<tbody data-repetir="checklists"><tr><td>{{checklist.descricao}}</td></tr>');
		expect(r.conteudo).toContain('<tr data-repetir="checklist_itens"><td>{{checklist_item.codigo}} - {{checklist_item.descricao}}</td></tr></tbody>');
		expect(motor.validar(r.conteudo, 'ordem_servico')).toEqual([]);
		const html = motor.renderizar(r.conteudo, 'ordem_servico', await venda.ficticio('ordem_servico'));
		expect(html).toContain('Lote: L-2026-118');
		// Cada check-list seguido dos itens dele
		expect(html.replace(/\s+/g, ' ')).toMatch(/Recebimento do equipamento.*1 - Cabo de força.*2 - Fonte.*3 - Gabinete sem trincas.*Testes finais.*1 - Impressão de teste.*2 - Corte do papel/);
		// Fora de tabela, com <div>s
		const div = importacao.converter('»»[CHEC]\n<p>»S4[000]</p>\n»»[ITEN]\n<p>»S6[000]</p>', { tipoDoc: 'OS', tipoWeb: 'ordem_servico' });
		expect(div.conteudo).toContain('<div data-repetir="checklists"><p>{{checklist.descricao}}</p>');
		expect(motor.validar(div.conteudo, 'ordem_servico')).toEqual([]);
	});
	test('validação: item do check-list só dentro do check-list; outras repetições continuam sem aninhar', () => {
		expect(motor.validar('<table><tr data-repetir="checklist_itens"><td>{{checklist_item.descricao}}</td></tr></table>', 'ordem_servico').join(' ')).toMatch(/só vale dentro do grupo de linhas que repete cada check-list/);
		expect(motor.validar('<div data-repetir="itens"><p data-repetir="contatos">{{contato.nome}}</p></div>', 'pedido_venda').join(' ')).toMatch(/dentro de outra repetição/);
		expect(catalogo.listas('ordem_servico').find((l) => l.chave === 'checklist_itens').pai).toBe('checklists');
		expect(catalogo.listas('pedido_venda').map((l) => l.chave)).toEqual(expect.arrayContaining(['grades', 'contatos', 'socios']));
	});
	test('prévia fictícia: contatos, sócios, grades e transportadora aparecem', async () => {
		const d = await venda.ficticio('pedido_venda');
		const html = motor.renderizar('<p>{{transportadora.nome}}</p><p data-repetir="contatos">{{contato.nome}}</p><p data-repetir="socios">{{socio.nome}} {{socio.quota}}</p><p data-repetir="grades">{{grade.descricao}} {{grade.total}}</p><p data-repetir="itens">{{item.total_tributos}}</p>', 'pedido_venda', d);
		expect(html).toContain('Transportes Exemplo Ltda');
		expect(html).toContain('Maria Souza');
		expect(html).toContain('Ana Sócia Exemplo 60,00');
		expect(html).toContain('Camiseta básica 478,80');
	});
});

// ============================================================ todas as variáveis da impressão do desktop (venda_extras)

describe('variáveis da impressão do desktop: veículo, vendedores, unidades, custos, composição e séries fixas', () => {
	const extras = require('../../services/documentos/provedores/venda_extras');
	const setor = require('../../services/compras/setor');
	const MARCADORES = require('../../services/documentos/marcadores_desktop.json');

	test('todo marcador do desktop (LIST_OUTROS e LIST_OS) tem tradução ou sai em branco como no desktop', () => {
		for (const lista of ['OUTROS', 'OS']) {
			const fora = importacao.tabela(lista, lista === 'OS' ? 'pedido_venda' : 'orcamento_venda');
			const naRepeticao = new Set(Object.values(importacao.NA_REPETICAO).flatMap(Object.keys).concat(Object.keys(importacao.NA_REPETICAO_OUTROS.itens)));
			const emBranco = { ...importacao.EM_BRANCO[lista], ...importacao.EM_BRANCO.todas };
			const faltam = Object.keys(MARCADORES[lista]).filter((c) => !(c in fora) && !naRepeticao.has(c) && !(c in emBranco));
			expect({ lista, faltam }).toEqual({ lista, faltam: [] });
		}
		// Toda tradução aponta para uma variável que existe no catálogo de algum tipo
		const existentes = new Set(Object.keys(catalogo.TIPOS).flatMap((t) => Object.keys(catalogo.variaveis(t))));
		const usadas = [importacao.COMUNS, importacao.SO_OUTROS, importacao.SO_OS, importacao.SO_OS_ORDEM, importacao.SERIES_FIXAS,
			...Object.values(importacao.NA_REPETICAO), ...Object.values(importacao.NA_REPETICAO_OUTROS)].flatMap(Object.values);
		expect(usadas.filter((v) => !existentes.has(v))).toEqual([]);
	});

	test('séries de posição fixa: Q00–Q39 classificações, V00–V47 parcelas e W15–W62 parcelas de serviço', () => {
		expect(importacao.SERIES_FIXAS).toMatchObject({
			Q00: 'classificacao_fixa.p01_codigo', Q01: 'classificacao_fixa.p01_codigo', Q02: 'classificacao_fixa.p01_ncm', Q39: 'classificacao_fixa.p10_descricao',
			V00: 'parcela_fixa.p01_numero', V47: 'parcela_fixa.p12_tipo_recebimento', W15: 'parcela_servico_fixa.p01_numero', W62: 'parcela_servico_fixa.p12_tipo_recebimento',
		});
		const r = importacao.converter('<p>»Q02[000] »V01[000] »V06[000] »W16[000]</p>', { tipoDoc: 'PV', tipoWeb: 'pedido_venda' });
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toBe('<p>{{classificacao_fixa.p01_ncm}} {{parcela_fixa.p01_valor}} {{parcela_fixa.p02_vencimento}} {{parcela_servico_fixa.p01_valor}}</p>');
		const d = extras.montar({ itens: [], servicos: [], parcelas: [{ numero: 1, valor: 50, vencimento: '2027-01-10', tipo_recebimento: 'Pix' }], documento: {}, totais: {}, cliente: {}, vendedor: {}, usuario: {} }, {
			classificacoes: [{ codigo: 4, ncm: '94013000', descricao: 'Assentos' }],
		}, { tipo: 1 }, { tipoWeb: 'pedido_venda', hoje: '2026-12-07' });
		expect(d.classificacao_fixa).toMatchObject({ p01_codigo: '4', p01_ncm: '94013000', p02_codigo: '' });
		expect(d.parcela_fixa).toMatchObject({ p01_valor: 50, p01_tipo_recebimento: 'Pix', p02_valor: '' });
	});

	test('importação: vendedores, produto com a composição dentro, subprodutos, parcelas de serviço e marcadores do documento', () => {
		const modelo = [
			'<P>»B3[000] »B8[000] »Ê4[000] »L6[000] »CD[000] »J3[000] »À11[000] »W0[000] »Y00[000] »XJK[000]</P>',
			'<TABLE>',
			'»»[VEND]',
			'<TR><TD>»C0[000]</TD><TD>»L9[000]</TD></TR>',
			'»»[PROD]',
			'<TR><TD>»C9[000]</TD><TD>»Q4[000]</TD><TD>»V1[000]</TD><TD>»K5[000]</TD><TD>»S8[000]</TD><TD>»Ê3[000]</TD></TR>',
			'»»[COMP]',
			'<TR><TD>»X1[000]</TD><TD>»X6[000]</TD><TD>»L8[000]</TD></TR>',
			'»»[SUBP]',
			'<TR><TD>»U8[000]</TD><TD>»K9[000]</TD></TR>',
			'»»[PARCS]',
			'<TR><TD>»E12[000]</TD><TD>»E14[000]</TD><TD>»E16[000]</TD></TR>',
			'»»[GRAD]',
			'<TR><TD>»W6[000]</TD><TD>»Z00[000]</TD></TR>',
			'</TABLE>',
		].join('\r\n');
		const r = importacao.converter(modelo, { tipoDoc: 'PV', tipoWeb: 'pedido_venda' });
		expect(r.pendentes).toEqual([]);
		expect(r.conteudo).toContain('<p>{{veiculo.placa}} {{veiculo.quilometragem}} {{veiculo.frota}} {{vendedor.endereco}} {{vendedor.data_ativacao}} {{usuario.endereco}} {{totais.icms}} {{totais.peso_produtos}} {{documento.colunas_grade}} </p>');
		expect(r.avisos.join(' ')).toMatch(/»XJK .* sai em branco/);
		expect(r.conteudo).toContain('<tr data-repetir="vendedores"><td>{{vendedor_lista.nome}}</td><td>{{vendedor_lista.cidade}}</td></tr>');
		expect(r.conteudo).toContain('<tbody data-repetir="itens"><tr><td>{{item.descricao}}</td><td>{{item.unidade_2}}</td><td>{{item.quantidade_2}}</td><td>{{item.custo_medio_total}}</td><td>{{item.garantia_ate}}</td><td>{{item.lotes}}</td></tr>');
		expect(r.conteudo).toContain('<tr data-repetir="composicao"><td>{{componente.descricao}}</td><td>{{componente.quantidade}}</td><td>{{componente.ultimo_custo}}</td></tr></tbody>');
		expect(r.conteudo).toContain('<tr data-repetir="subprodutos"><td>{{subproduto.codigo}}</td><td>{{subproduto.custo_medio_total}}</td></tr>');
		expect(r.conteudo).toContain('<tr data-repetir="parcelas_servico"><td>{{parcela_servico.numero}}</td><td>{{parcela_servico.vencimento}}</td><td>{{parcela_servico.dias}}</td></tr>');
		expect(r.conteudo).toContain('<tr data-repetir="grades"><td>{{grade.descricao_unidade}}</td><td>{{grade.quantidades_itens}}</td></tr>');
		expect(motor.validar(r.conteudo, 'pedido_venda')).toEqual([]);
		// Ê3 fora da linha do produto é o código do responsável pela coleta (OS)
		expect(importacao.converter('<p>»Ê3[000]</p>', { tipoDoc: 'OS', tipoWeb: 'ordem_servico' }).conteudo).toBe('<p>{{documento.responsavel_coleta_codigo}}</p>');
		// Composição solta (sem a linha do produto antes) fica para revisar
		const solta = importacao.converter('<table>\n»»[COMP]\n<tr><td>»X1[000]</td></tr>\n</table>', { tipoDoc: 'PV', tipoWeb: 'pedido_venda' });
		expect(solta.pendentes.find((p) => p.marcador === '»»[COMP]').motivo).toMatch(/logo abaixo da linha repetida do produto/);
	});

	test('textoDoBanco: modelo gravado em UTF-8 é lido como UTF-8; o gravado em latin1 continua latin1', () => {
		const utf8 = Buffer.from('»»[PROD]\n<td>»C9[000] Descrição</td>', 'utf8');
		expect(importacao.textoDoBanco(utf8)).toBe('»»[PROD]\n<td>»C9[000] Descrição</td>');
		expect(importacao.textoDoBanco(utf8.toString('latin1'))).toBe('»»[PROD]\n<td>»C9[000] Descrição</td>');
		expect(importacao.textoDoBanco(Buffer.from('»A1[000] São', 'latin1'))).toBe('»A1[000] São');
		expect(importacao.textoDoBanco(null)).toBe('');
	});

	test('montar: veículo, vendedores, unidades, custos, tabela, garantia, lotes, composição, subprodutos e totais', async () => {
		const d = await venda.ficticio('orcamento_venda');
		expect(d.veiculo).toMatchObject({ placa: 'ABC1D23', quilometragem: 45230, frota: 'F-07' });
		expect(d.vendedores.map((v) => v.nome)).toEqual(['João Vendedor', 'Carla Representante']);
		const [cadeira, , cabo] = d.itens;
		expect(cadeira).toMatchObject({ custo_medio_total: 840, preco_tabela_total: 1599.6, desconto_tabela: 40, peso_total: 50, referencia_descricao: 'Preta', garantia_meses: 12 });
		expect(cadeira.garantia_ate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		// Cabo em metros com a caixa de 305 m como unidade 2
		expect(cabo).toMatchObject({ unidade_1: 'M', unidade_2: 'CX', quantidade_2: 0.1, unitario_2: 976, unidade_menor: 'M', lotes: 'L-2026-04' });
		expect(cadeira.composicao.map((c) => c.descricao)).toEqual(['Assento estofado', 'Base giratória']);
		// Subprodutos: todos os componentes do documento, somados por código
		expect(d.subprodutos.map((c) => c.codigo).sort()).toEqual(['2001', '2002', '2003', '2004']);
		expect(d.totais).toMatchObject({ custo_medio_subprodutos: 905, parcelas_servico: 360, quantidade_parcelas_servico: 2 });
		expect(d.documento).toMatchObject({ tabela_preco: 'Tabela varejo', colunas_grade: 'G | M | P', garantia: '90 dias contra defeitos de fabricação' });
		expect(d.grades[0].quantidades_itens).toBe('G: 3, M: 5, P: 4');
		const html = motor.renderizar('<table><tbody data-repetir="itens"><tr><td>{{item.descricao}}</td></tr><tr data-repetir="composicao"><td>- {{componente.descricao}} {{componente.custo_medio_total}}</td></tr></tbody></table>', 'orcamento_venda', d);
		expect(html.replace(/\s+/g, ' ')).toMatch(/Cadeira.*- Assento estofado 95,00.*- Base giratória 70,00.*Mesa.*- Tampo 2,00 m 500,00.*- Pé metálico 240,00/);
	});

	test('o modelo com todas as variáveis do catálogo monta sem erro e sem variável sobrando, em todos os tipos', async () => {
		for (const tipo of Object.keys(catalogo.TIPOS)) {
			const vars = Object.values(catalogo.variaveis(tipo)).filter((v) => v.tipo !== 'pagina');
			const soltas = vars.filter((v) => !v.lista).map((v) => (v.tipo === 'imagem' ? `<img src="{{${v.chave}}}">` : `{{${v.chave}}}`)).join(' ');
			const porLista = (l) => vars.filter((v) => v.lista === l).map((v) => (v.tipo === 'imagem' ? `<img src="{{${v.chave}}}">` : `{{${v.chave}}}`)).join(' ');
			const listas = catalogo.listas(tipo);
			const filhas = listas.filter((l) => l.pai);
			const linhas = listas.filter((l) => !l.pai).map((l) => {
				const filha = filhas.find((f) => f.pai === l.chave);
				return `<div data-repetir="${l.chave}"><p>${porLista(l.chave)}</p>${filha ? `<div data-repetir="${filha.chave}"><p>${porLista(filha.chave)}</p></div>` : ''}</div>`;
			}).join('');
			const modelo = `<p>${soltas}</p>${linhas}`;
			expect({ tipo, problemas: motor.validar(modelo, tipo) }).toEqual({ tipo, problemas: [] });
			const html = motor.renderizar(modelo, tipo, await venda.ficticio(tipo));
			expect({ tipo, sobrou: html.match(/\{\{[^}]*\}\}/g) }).toEqual({ tipo, sobrou: null });
		}
	});

	test('foto e estoque real só são lidos quando o modelo usa a variável', async () => {
		const dados = { itens: [{ codigo: '1001' }, { codigo: '1002' }] };
		const ctx = { produtos: [1001, 1002], setor: 3, filial: 1 };
		await extras.tardios(dados, ctx, '<p>{{item.descricao}}</p>');
		expect(principal.query).not.toHaveBeenCalled();
		expect(setor.getEstoqueReal).not.toHaveBeenCalled();
		const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
		quando(/fotos_prod/, [{ produto: 1001, foto: png }]);
		await extras.tardios(dados, ctx, '<p>{{ item.foto }} {{item.estoque_real|quantidade}}</p>');
		expect(dados.itens[0].foto).toMatch(/^data:image\/png;base64,/);
		expect(dados.itens[1].foto).toBeUndefined();
		expect(setor.getEstoqueReal).toHaveBeenCalledWith(1001, 3, 1);
		expect(dados.itens.map((i) => i.estoque_real)).toEqual([42, 42]);
	});

	test('carregar: falha numa consulta das variáveis do desktop não impede o documento', async () => {
		principal.query.mockImplementation(async () => { throw new Error('tabela não existe'); });
		const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
		const b = await extras.carregar(10, { codigo: 10, tipo: 1, filial: 1, itens: [], servicos: [] }, { usuario: 5 });
		espiao.mockRestore();
		expect(b).toMatchObject({ itens: [], contexto: { codigo: 10 } });
		const d = extras.montar({ itens: [], servicos: [], parcelas: [], documento: {}, totais: {}, cliente: {}, vendedor: {}, usuario: {} }, b, { tipo: 1 }, { tipoWeb: 'orcamento_venda', hoje: '2026-12-07' });
		expect(d.vendedores).toEqual([]);
		expect(d.veiculo).toBeDefined();
	});

	test('prévia fictícia com "Todas as empresas" (filial 0) busca empresa liberada com logomarca', async () => {
		const jpg = Buffer.from('ffd8ffdb00430001010101010101', 'hex');
		quando(/tem_logo/, [{ filial: 1, cnpj: '11222333000181', tem_logo: 0 }, { filial: 2, cnpj: '22333444000199', tem_logo: 1 }]);
		quando(/FROM dp_principal\.empresas WHERE FILIAL = :filial/, (r) => (r.filial === 2 ? [{
			filial: 2, razao_social: 'Empresa Filial Logo Ltda', nome_fantasia: 'Filial Logo', cnpj: '22333444000199', LOGOMARCA: jpg, LOGONFE: null,
		}] : []));
		const d = await venda.ficticio('pedido_venda', { userId: 5, supervisor: 'N' }, 0);
		expect(d.empresa.razao_social).toBe('Empresa Filial Logo Ltda');
		expect(d.empresa.logo).toBe(`data:image/jpeg;base64,${jpg.toString('base64')}`);
		const renderizado = motor.renderizar('<img src="{{empresa.logo}}" alt="Logomarca">', 'pedido_venda', d);
		expect(renderizado).toContain(`src="data:image/jpeg;base64,${jpg.toString('base64')}"`);
	});

	test('dados da empresa funcionam mesmo quando a tabela empresas não possui coluna opcional (ex.: LOGONFE)', async () => {
		const jpg = Buffer.from('ffd8ffdb00430001010101010101', 'hex');
		quando(/information_schema\.COLUMNS/, [{ c: 'FILIAL' }, { c: 'RAZAO_SOCIAL' }, { c: 'LOGOMARCA' }]);
		quando(/LOGONFE/, () => { const e = new Error("Unknown column 'LOGONFE' in 'field list'"); e.parent = { errno: 1054 }; throw e; });
		quando(/FROM dp_principal\.empresas WHERE FILIAL = :filial/, [{ filial: 1, razao_social: 'Empresa Base Antiga', LOGOMARCA: jpg }]);
		const d = await venda.ficticio('pedido_venda', { userId: 5, supervisor: 'N' }, 1);
		expect(d.empresa.razao_social).toBe('Empresa Base Antiga');
		expect(d.empresa.logo).toBe(`data:image/jpeg;base64,${jpg.toString('base64')}`);
	});
});
