/*
 * Ferramenta das amostras anonimizadas do relatório da validação da CBS (decisão 2 da segunda entrega,
 * scripts/cbs/amostras_do_relatorio.js): troca consistente, dígitos verificadores válidos, estrutura e valores mantidos e
 * nada do original sobrando. Rodar: npx jest test/fiscal/credencial_cbs_amostras
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const amostras = require('../../scripts/cbs/amostras_do_relatorio');

const RAIZ = '47960950';
const CNPJ_EMPRESA = amostras.cnpjComDv(`${RAIZ}0001`);
const CNPJ_FILIAL = amostras.cnpjComDv(`${RAIZ}0003`);
const CNPJ_FORNECEDOR = amostras.cnpjComDv('076130330001');
const CPF = amostras.cpfComDv('529982247');
const CPF_MASCARA = CPF.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
const FORNECEDOR_MASCARA = CNPJ_FORNECEDOR.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
const chaveDe = (uf, aamm, cnpj, mod, serie, numero, cnf) => { const c = `${uf}${aamm}${cnpj}${mod}${serie}${numero}1${cnf}`; return `${c}${amostras.dvChave(c)}`; };
const CHAVE_COMPRA = chaveDe('41', '2612', CNPJ_FORNECEDOR, '55', '001', '000123456', '87654321');
const CHAVE_VENDA = chaveDe('35', '2611', CNPJ_FILIAL, '65', '002', '000009999', '11223344');
const DARF = '07181234567890123';
const BARRAS = `8580000001${'0'.repeat(9)}${DARF}${'5'.repeat(12)}`;
const PIX = '00020101021226860014br.gov.bcb.pix2564qrpix.receita/v2/ABCDEF1234567890ZZ5204000053039865406150.005802BR5915RECEITA FEDERAL6008BRASILIA62070503***6304ABCD';

const relatorio = () => ({
	relatorio: 'Validação da integração da CBS com a Receita', base: RAIZ, nome: 'MaestriaTech Sistemas Ltda', modo: 'PRODUCAO_RESTRITA', validacao: { id: 12, modo: 'PRODUCAO_RESTRITA' },
	passos: [
		{ passo: 'token', resposta: null },
		{
			passo: 'creditos', resposta: {
				tiqueteSolicitacao: 'b3c1.ABCD', ni: RAIZ, niConsumidor: CNPJ_EMPRESA, geradoEm: '2026-12-22T10:00:00Z',
				apuracao: [{ pa: '202611', creditos: [
					{ chave: CHAVE_COMPRA, documento: 1, emissao: '2026-11-03', origem: 1, cbs: { apurado: 150.25, apropriacao: { aApropriar: 150.25 } }, nomeEmitente: 'Fornecedor Real SA' },
					{ chave: CHAVE_VENDA, documento: 2, emissao: '2026-11-04', origem: 3, cbs: { apurado: 0.9 }, observacao: `Nota ${CHAVE_COMPRA} de ${FORNECEDOR_MASCARA}` },
				] }],
			},
		},
		{ passo: 'debitos', resposta: { ni: RAIZ, apuracao: [{ pa: '202611', debitos: [{ chave: CHAVE_VENDA, cbs: { saldoDevedor: 12.5 } }] }] } },
		{
			passo: 'pagamentos', resposta: { ni: RAIZ, apuracao: [{ dataArrecadacao: '2026-12-01', pagamentos: [{
				numeroDARF: DARF, tipo: 2, niAdquirente: RAIZ, niContribuinte: CNPJ_FORNECEDOR,
				composicao: [{ sequencial: 1, pa: '202611', niFornecedor: CNPJ_FORNECEDOR, chaveDFE: CHAVE_COMPRA, principal: 10, multa: 0, juros: 0, total: 10 }],
			}] }] },
		},
		{ passo: 'recolhimentos', resposta: { ni: RAIZ, apuracao: [] } },
		{
			passo: 'darf_pcont', resposta: {
				ni: CNPJ_EMPRESA, cpfResponsavel: CPF_MASCARA, cpf: CPF, nomeEmpresarial: 'MaestriaTech Sistemas Ltda',
				darf: { numeroDocumento: DARF, codigoBarras: BARRAS, linhaDigitavel: `${BARRAS.slice(0, 11)} ${BARRAS.slice(11, 22)} ${BARRAS.slice(22, 33)} ${BARRAS.slice(33)}`, chavePIX: PIX, linkDarfPDF: '[endereço omitido]' },
				informacoesPagamento: { dataMaximaPagamento: '2026-12-20', valorDarfTotal: 12.5 },
			},
		},
		{ passo: 'darf_rad', situacao: 'PULADO', resposta: null },
	],
});

const ORIGINAIS = [RAIZ, CNPJ_EMPRESA, CNPJ_FILIAL, CNPJ_FORNECEDOR, CPF, CPF_MASCARA, FORNECEDOR_MASCARA, CHAVE_COMPRA, CHAVE_VENDA, DARF, BARRAS, 'MaestriaTech', 'Fornecedor Real', 'RECEITA FEDERAL', 'ABCDEF1234567890ZZ', CNPJ_FORNECEDOR.slice(0, 8)];

describe('dígitos verificadores', () => {
	test('CNPJ, CPF e chave de exemplo', () => {
		expect(amostras.cnpjValido('11222333000181')).toBe(true);
		expect(amostras.cnpjValido(CNPJ_EMPRESA)).toBe(true);
		expect(amostras.cpfValido(CPF)).toBe(true);
		expect(amostras.chaveValida(CHAVE_COMPRA)).toBe(true);
	});
});

describe('amostras do relatório', () => {
	const { arquivos } = amostras.gerar(relatorio(), '/nao/grava', { gravar: false });
	const por = (passo) => arquivos.find((a) => a.passo === passo).json;
	const tudo = JSON.stringify(arquivos.map((a) => a.json));

	test('uma amostra por passo com resposta, na pasta da API', () => {
		expect(arquivos.map((a) => [a.api, a.passo])).toEqual([['creditos', 'creditos'], ['debitos', 'debitos'], ['pagamentos', 'pagamentos'], ['recolhimentos', 'recolhimentos'], ['pcont', 'darf_pcont']]);
		expect(arquivos[0].arquivo).toBe(path.join('/nao/grava', 'creditos', 'creditos-v12.json'));
		expect(arquivos.map((a) => a.documentos)).toEqual([2, 1, 1, 0, 1]);
		expect(arquivos[0].campos).toEqual(expect.arrayContaining(['apuracao[].creditos[].cbs.apurado', 'apuracao[].creditos[].chave', 'niConsumidor']));
	});

	test('nada do original sobra', () => {
		for (const o of ORIGINAIS) expect(tudo).not.toContain(o);
	});

	test('empresa vira 11222333 (matriz 11222333000181), filial com DV válido', () => {
		const c = por('creditos');
		expect(c.ni).toBe('11222333');
		expect(c.niConsumidor).toBe('11222333000181');
		const venda = c.apuracao[0].creditos[1].chave;
		expect(venda.slice(6, 20)).toBe(amostras.cnpjComDv('112223330003'));
		expect(por('darf_pcont').ni).toBe('11222333000181');
	});

	test('chaves fictícias consistentes: mesmo UF, mês, modelo e série, emitente trocado e DV válido', () => {
		const compra = por('creditos').apuracao[0].creditos[0].chave;
		expect(amostras.chaveValida(compra)).toBe(true);
		expect(compra.slice(0, 6)).toBe('412612');
		expect(compra.slice(20, 25)).toBe('55001');
		expect(amostras.cnpjValido(compra.slice(6, 20))).toBe(true);
		// A mesma chave no texto, na composição do pagamento e no outro arquivo
		expect(por('creditos').apuracao[0].creditos[1].observacao).toContain(compra);
		expect(por('pagamentos').apuracao[0].pagamentos[0].composicao[0].chaveDFE).toBe(compra);
		expect(por('debitos').apuracao[0].debitos[0].chave).toBe(por('creditos').apuracao[0].creditos[1].chave);
		// O CNPJ do fornecedor é o mesmo do emitente da chave, com a máscara mantida no texto
		const fornecedor = por('pagamentos').apuracao[0].pagamentos[0].niContribuinte;
		expect(fornecedor).toBe(compra.slice(6, 20));
		expect(por('creditos').apuracao[0].creditos[1].observacao).toContain(fornecedor.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'));
	});

	test('CPF fictício válido, com e sem máscara; nomes trocados de forma consistente', () => {
		const d = por('darf_pcont');
		expect(amostras.cpfValido(d.cpf)).toBe(true);
		expect(d.cpfResponsavel).toBe(d.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'));
		expect(d.nomeEmpresarial).toMatch(/^Empresa fictícia \d+$/);
		expect(por('creditos').apuracao[0].creditos[0].nomeEmitente).toMatch(/^Empresa fictícia \d+$/);
		expect(d.nomeEmpresarial).not.toBe(por('creditos').apuracao[0].creditos[0].nomeEmitente);
	});

	test('DARF: número e código de barras do mesmo tamanho, o número fictício dentro do código; PIX com o mesmo tamanho', () => {
		const d = por('darf_pcont').darf;
		const numero = por('pagamentos').apuracao[0].pagamentos[0].numeroDARF;
		expect(d.numeroDocumento).toBe(numero);
		expect(numero).toHaveLength(17);
		expect(d.codigoBarras).toHaveLength(BARRAS.length);
		expect(d.codigoBarras.indexOf(numero)).toBe(BARRAS.indexOf(DARF));
		expect(d.linhaDigitavel.split(' ').map((x) => x.length)).toEqual([11, 11, 11, 15]);
		expect(d.linhaDigitavel.replace(/ /g, '')).toBe(d.codigoBarras);
		expect(d.chavePIX).toHaveLength(PIX.length);
		expect(d.chavePIX.startsWith('000201')).toBe(true);
	});

	test('valores, datas, tipos e estrutura ficam', () => {
		const c = por('creditos');
		expect(c.geradoEm).toBe('2026-12-22T10:00:00Z');
		expect(c.apuracao[0].pa).toBe('202611');
		expect(c.apuracao[0].creditos[0]).toMatchObject({ documento: 1, emissao: '2026-11-03', origem: 1, cbs: { apurado: 150.25, apropriacao: { aApropriar: 150.25 } } });
		expect(por('pagamentos').apuracao[0].pagamentos[0].composicao[0]).toMatchObject({ sequencial: 1, pa: '202611', principal: 10, total: 10 });
		expect(por('darf_pcont').informacoesPagamento).toEqual({ dataMaximaPagamento: '2026-12-20', valorDarfTotal: 12.5 });
		expect(amostras.campos(c)).toEqual(amostras.campos(relatorio().passos[1].resposta));
	});

	test('grava os arquivos na pasta de saída', () => {
		const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'amostras-cbs-'));
		try {
			amostras.gerar(relatorio(), pasta);
			const lido = JSON.parse(fs.readFileSync(path.join(pasta, 'pcont', 'darf_pcont-v12.json'), 'utf8'));
			expect(lido.ni).toBe('11222333000181');
			expect(fs.existsSync(path.join(pasta, 'rad'))).toBe(false);
		} finally { fs.rmSync(pasta, { recursive: true, force: true }); }
	});

	test('arquivo que não é relatório: erro claro', () => {
		expect(() => amostras.gerar({ qualquer: 1 }, '/x', { gravar: false })).toThrow(/relatório da validação/);
	});
});
