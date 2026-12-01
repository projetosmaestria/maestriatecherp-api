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
		// S0 no LIST_OS é "Série do produto" (sem equivalente); C7 (código de barras); »»[CHEC]; C9 fora da linha repetida
		expect(marcadores).toEqual(expect.arrayContaining(['»S0[000]', '»C7[000]', '»»[CHEC]', '»C9[000]']));
		expect(r.pendentes.find((p) => p.marcador === '»S0[000]').rotulo).toMatch(/Série do produto/);
		expect(r.avisos.join(' ')).toMatch(/largura fixa/);
		expect(motor.validar(r.conteudo, 'pedido_venda')).toEqual([]);
	});
	test('o mesmo código muda de sentido pela lista (S0 em LIST_OUTROS é o solicitante)', () => {
		const r = importacao.converter('<p>»S0[000]</p>', { tipoDoc: 'OV', tipoWeb: 'orcamento_venda' });
		expect(r.pendentes[0].rotulo).toMatch(/Solicitante/);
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
