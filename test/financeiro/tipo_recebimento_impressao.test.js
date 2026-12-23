/*
 * Tipos de recebimento > Configuração de impressão de cobrança: troca das variáveis do texto do boleto como o SAX desktop,
 * texto no recibo do pagador e regras da gravação (sem banco).
 */
const catalogo = require('../../services/financeiro/cobranca/texto_boleto/catalogo');
const motor = require('../../services/financeiro/cobranca/texto_boleto/motor');
const valores = require('../../services/financeiro/cobranca/texto_boleto/valores');
const exemplo = require('../../services/financeiro/cobranca/texto_boleto/exemplo');
const texto = require('../../services/financeiro/cobranca/texto_boleto');
const { ordenar } = require('../../services/financeiro/cobranca/texto_boleto/dados');
const dados = require('../../services/financeiro/cobranca/dados');
const boletoPdf = require('../../services/financeiro/cobranca/boleto_pdf');
const { regras } = require('../../controllers/financeiro/tipo_recebimento_impressao');

const rec = (t) => motor.trocar('RECEBIMENTO', t, valores.montar('RECEBIMENTO', exemplo));
const fat = (t) => motor.trocar('FATURAMENTO', t, valores.montar('FATURAMENTO', exemplo));
const plano = (r) => r.linhas.map((l) => l.map((x) => x.t).join(''));

describe('variáveis do recebimento', () => {
	test('a variável ocupa a largura dela, como no desktop', () => {
		expect(rec('Vence em A1        fim')).toBe('Vence em 10/02/2027fim');
		expect(rec('[A4          ]')).toBe('[    1.250,00]');
		expect(rec('A0   |')).toBe('01/02|');
	});

	test('não apaga a variável nem a formatação que vem depois', () => {
		expect(rec('A1 A4')).toBe('10/02/2027    1.250,00');
		expect(rec('<b>A1</b> x')).toBe('<b>10/02/2027</b> x');
	});

	test('juros e multa em R$ e valor por extenso completado com asteriscos', () => {
		expect(rec('A5').trim()).toBe('Após o vencimento cobrar juros/dia de R$ 0,42');
		expect(rec('A6').trim()).toBe('Após o vencimento cobrar multa de     R$ 25,00');
		expect(rec('B5')).toMatch(/^MIL DUZENTOS E CINQUENTA REAIS\*+$/);
	});

	test('dados da empresa que o desktop corta em 2 caracteres saem inteiros', () => {
		expect(rec('CNPJ M4.')).toBe('CNPJ 00.000.000/0001-00.');
	});

	test('emissão da nota; sem nota fica em branco', () => {
		expect(rec('C0 C1        C3  ')).toBe('11 janeiro   2027');
		expect(motor.trocar('RECEBIMENTO', 'B9', valores.montar('RECEBIMENTO', { ...exemplo, nota: null })).trim()).toBe('');
	});
});

describe('variáveis do faturamento', () => {
	test('[000] traz o valor inteiro e [nnn] completa ou corta', () => {
		expect(fat('Nota »H9[000] de »I2[000]')).toBe('Nota 000001234 de 11/01/2027');
		expect(fat('|»A1[007]|')).toBe('|Cliente|');
		expect(fat('|»L5[012]    |')).toBe('|    2.500,00|');
		expect(fat('»I10[00]')).toBe('01/2027');
	});

	test('as linhas depois de »PROD, »SERV e »PARC se repetem', () => {
		expect(fat('Itens:\n»PROD[1]\n»D2[000] »D6[000] »E0[000] x »E1[000] = »E5[000]\n»PARC[1]\n»G1[000]: »G2[000] em »G3[000]\nfim').split('\n')).toEqual([
			'Itens:', '001 Produto de exemplo A 10 x 150,00 = 1.400,00', '002 Produto de exemplo B 2 x 350,00 = 700,00', '01: 1.250,00 em 10/02/2027', '02: 1.250,00 em 12/03/2027', 'fim',
		]);
		expect(fat('»SERV[2]\n»F0[000]\n  »F9[000]\nfim').split('\n')).toEqual(['Serviço de instalação', '  400,00', 'fim']);
	});

	test('título sem nota não imprime variáveis nem linhas de itens', () => {
		const r = motor.trocar('FATURAMENTO', 'a»A1[000]b\n»PROD[1]\n»D6[000]', valores.montar('FATURAMENTO', { ...exemplo, nota: null }));
		expect(r).toBe('ab');
	});

	test('ordem dos produtos', () => {
		const lista = [{ produto: 10, descricao: 'B' }, { produto: 9, descricao: 'C' }, { produto: 30, descricao: 'A' }];
		expect(ordenar(lista, 'C').map((p) => p.produto)).toEqual([9, 10, 30]);
		expect(ordenar(lista, 'D').map((p) => p.produto)).toEqual([30, 10, 9]);
		expect(ordenar(lista, 'I')).toBe(lista);
	});

	test('avisa as variáveis que só o desktop preenche, inclusive as que não conhece', () => {
		expect(motor.soNoDesktop('FATURAMENTO', '»A1[000] »B5[000]\n»PROD[1]\n»W7[000]\n»T00[20]').map((x) => x.codigo)).toEqual(['B5', 'W7', 'T00']);
		expect(motor.soNoDesktop('RECEBIMENTO', 'A1 D3')).toEqual([{ codigo: 'D3', rotulo: 'Banco (fornecedor)' }]);
	});
});

describe('catálogo', () => {
	test.each(['RECEBIMENTO', 'FATURAMENTO'])('%s: códigos únicos, e toda variável da web tem valor', (origem) => {
		const codigos = catalogo.LISTAS[origem].flatMap((g) => g.variaveis.map((v) => v.codigo));
		expect(new Set(codigos).size).toBe(codigos.length);
		const v = valores.montar(origem, exemplo);
		const prontos = { ...v.geral, ...(v.produtos || [])[0], ...(v.servicos || [])[0], ...(v.parcelas || [])[0] };
		expect([...catalogo.porCodigo[origem].values()].filter((x) => x.web !== false && prontos[x.codigo] === undefined)).toEqual([]);
		expect([...catalogo.porCodigo[origem].values()].filter((x) => x.web === false && prontos[x.codigo] !== undefined)).toEqual([]);
	});
});

describe('texto para impressão', () => {
	test('aproveita quebra de linha e negrito e ignora o resto do HTML', () => {
		const r = motor.emLinhas('<style>p{}</style><p>Um <b>dois</b></p>\n<table><tr><td>três &amp; Á&ccedil;</td></tr></table><br>fim');
		expect(r.linhas[0]).toEqual([{ t: 'Um ', b: false }, { t: 'dois', b: true }]);
		expect(plano(r)).toEqual(['Um dois', 'três & Áç', '', 'fim']);
	});

	test('valor com < e & não vira formatação', () => {
		const r = motor.trocar('FATURAMENTO', '»A1[000]', { geral: { A1: 'A <b> & Cia &lt;' } });
		expect(plano(motor.emLinhas(r))).toEqual(['A <b> & Cia &lt;']);
	});

	test('quebra a linha longa no espaço e corta o que passa da área', () => {
		const r = motor.emLinhas('aaaa bbbb cccc\n1\n2\n3', { colunas: 10, linhas: 3 });
		expect(plano(r)).toEqual(['aaaa bbbb', 'cccc', '1']);
		expect(r.cortadas).toBe(2);
		expect(plano(motor.emLinhas('x'.repeat(25), { colunas: 10, linhas: 9 }))).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
	});

	test('"Sem configuração!!!" do desktop conta como vazio', () => {
		expect(motor.limpar('Sem configuração!!!\r\n')).toBe('');
		expect(texto.temTexto({ tipo_impr: 'A', configuracao: 'Sem configuração!!!' })).toBe(false);
		expect(texto.temTexto({ tipo_impr: 'A', configuracao: 'A1' })).toBe(true);
		expect(texto.temTexto({ tipo_impr: 'P', configuracao: 'A1' })).toBe(false);
	});

	test('sem texto configurado não consulta o banco', async () => {
		expect((await texto.dosTitulos([{ codigo: 1, tipo_recebimento: 5 }], new Map([[5, { tipo_impr: 'A', configuracao: '' }]]))).size).toBe(0);
	});

	test('o boleto sai em uma página, com e sem o texto', async () => {
		const linha = '00190500954014481606906809350314337370000000100';
		const titulo = { codigo: 9, linha_digitavel: linha, valor: 1, vencimento: '2027-02-10', tipo_recebimento: 5 };
		const apoio = { empresas: new Map(), clientes: new Map(), tipos: new Map() };
		const cheio = texto.montar('RECEBIMENTO', Array(40).fill('<b>A7</b> linha').join('\n'), exemplo);
		expect(cheio.linhas).toHaveLength(motor.LINHAS);
		const semTexto = dados.montarBoleto(titulo, apoio);
		expect(semTexto.texto_livre).toEqual([]);
		const com = dados.montarBoleto(titulo, { ...apoio, textos: new Map([[9, cheio]]) });
		expect(com.texto_livre).toBe(cheio.linhas);
		const paginas = async (b) => ((await boletoPdf.gerar([b])).toString('latin1').match(/\/Type \/Page\b/g) || []).length;
		expect(await paginas(semTexto)).toBe(1);
		expect(await paginas(com)).toBe(1);
	});
});

describe('gravação', () => {
	const atual = regras.configuracao({ tipo_impr: 'P', configuracao: 'Sem configuração!!!', ordem_prod: 'I' });

	test('lê o modelo dos campos do desktop', () => {
		expect(atual).toMatchObject({ modelo: 'MATRICIAL', texto: '' });
		expect(texto.modeloDe({ tipo_impr: 'A', tipo_impressao_acbr: null })).toBe('RECEBIMENTO');
		expect(texto.modeloDe({ tipo_impr: 'A', tipo_impressao_acbr: 'FATURAMENTO' })).toBe('FATURAMENTO');
		expect(texto.modeloDe({ tipo_impr: 'F' })).toBe('FATURAMENTO');
	});

	test('grava o modelo nos campos do desktop e mantém o boleto antigo', () => {
		expect(regras.gravacaoDoModelo('FATURAMENTO', { tipo_impr: 'P' })).toEqual({ TIPO_IMPR: 'A', TIPO_IMPRESSAO_ACBR: 'FATURAMENTO' });
		expect(regras.gravacaoDoModelo('RECEBIMENTO', { tipo_impr: 'F' })).toEqual({ TIPO_IMPR: 'B' });
		expect(regras.gravacaoDoModelo('MATRICIAL', { tipo_impr: 'A' })).toEqual({ TIPO_IMPR: 'P' });
	});

	test('valida o local da matricial, as opções e os caracteres', () => {
		expect(regras.conferir({}, atual).problemas).toEqual(['Informe o local de impressão da matricial']);
		expect(regras.conferir({ modelo: 'RECEBIMENTO', texto: 'Ação “ok” – R$ 1' }, atual).problemas).toEqual([]);
		expect(regras.conferir({ modelo: 'toString', ordem_prod: 'Z', texto: 'oi 😀' }, { ...atual, modelo: 'RECEBIMENTO' }).problemas).toHaveLength(3);
	});
});
