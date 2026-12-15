jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
const leitura = require('../../utils/leitura_comprovante');
const despesa = require('../../services/ppcp/retrabalho_despesa');
const f = require('../../controllers/ppcp/retrabalho_filtros');

// Documentos fictícios gerados para o teste (dígitos verificadores válidos)
const CNPJ = '11222333000181';
const CHAVE = '42261211222333000181650010000043211123456782';

describe('Retrabalhos: leitura do comprovante', () => {
	test('CNPJ, CPF e chave de acesso conferem o dígito verificador', () => {
		expect(leitura.cnpjValido(CNPJ)).toBe(true);
		expect(leitura.cnpjValido('11222333000182')).toBe(false);
		expect(leitura.cpfValido('52998224725')).toBe(true);
		expect(leitura.cpfValido('52998224726')).toBe(false);
		expect(leitura.chaveValida(CHAVE)).toBe(true);
		expect(leitura.chaveValida(CHAVE.slice(0, 43) + '0')).toBe(false);
	});

	test('a chave dá CNPJ do emitente, modelo, série e número', () => {
		expect(leitura.dadosDaChave(CHAVE)).toEqual(expect.objectContaining({ cnpj: CNPJ, modelo: '65', serie: '1', numero: '4321', ano_mes: '2026-12' }));
	});

	test('texto de cupom: valor total, data, documento, CNPJ e nome do emitente', () => {
		const texto = ['POSTO ESTRELA DO SUL LTDA', 'CNPJ: 11.222.333/0001-81 IE: 255.123.456', 'Documento Auxiliar da NFC-e',
			'001 GASOLINA 32,500 L 198,25', '002 AGUA 1 4,50', 'Valor aproximado dos tributos R$ 50,00', 'VALOR TOTAL R$ 202,75',
			'VALOR PAGO R$ 202,75', 'NFC-e n 000004321 Serie 001', 'Emissao 12/12/2026 09:41:12'].join('\n');
		const r = leitura.interpretarTexto(texto, new Date('2026-12-15T12:00:00'));
		expect(r.cnpjs).toEqual([CNPJ]);
		expect(r.valor).toBe(202.75);
		expect(r.data).toBe('2026-12-12');
		expect(r.documento).toBe('4321');
		expect(r.nome).toBe('POSTO ESTRELA DO SUL LTDA');
	});

	test('recibo: nome na linha do CNPJ, data futura ou antiga demais é ignorada', () => {
		const texto = ['RECIBO', 'Recebi a importancia de R$ 350,00', 'Transportes Rapido Ltda CNPJ 11.222.333/0001-81', 'Valido ate 10/12/2030', 'Joinville, 10/12/2026'].join('\n');
		const r = leitura.interpretarTexto(texto, new Date('2026-12-15T12:00:00'));
		expect(r.valor).toBe(350);
		expect(r.data).toBe('2026-12-10');
		expect(r.nome).toBe('Transportes Rapido Ltda');
	});

	test('PDF não é lido (o usuário digita)', async () => {
		const r = await leitura.ler(Buffer.from('%PDF-1.4'), 'application/pdf');
		expect(r.lido).toBe(false);
		expect(r.motivo).toMatch(/PDF/);
	});
});

describe('Retrabalhos: despesas', () => {
	const pendente = { id: 7, retrabalho: 3, filial: 1, data: '2026-12-10', descricao: 'Frete da devolução', valor: 350, fornecedor: 0, vencimento: null, plano: 0, centro: 0, documento: '', situacao: 'P' };

	test('aprovação lista tudo o que falta, por despesa', () => {
		const { erros } = despesa.montarTitulo(pendente, {});
		expect(erros).toEqual([
			'Despesa 7 (Frete da devolução, R$ 350,00): informe o fornecedor.',
			'Despesa 7 (Frete da devolução, R$ 350,00): informe o vencimento.',
			'Despesa 7 (Frete da devolução, R$ 350,00): informe o plano financeiro.',
			'Despesa 7 (Frete da devolução, R$ 350,00): informe o centro de custo.',
		]);
	});

	test('dados da aprovação completam a despesa e montam o título em aberto', () => {
		const { erros, titulo } = despesa.montarTitulo({ ...pendente, fornecedor: 12 }, { fornecedor: 99, vencimento: '2027-01-05', plano: 5, centro: 2 });
		expect(erros).toEqual([]);
		expect(titulo).toEqual(expect.objectContaining({
			filial: 1, fornecedor: 12, vencimento: '2027-01-05', centro_custo: 5, depart: 2, valor: 350, documento: 'RET3-7',
			historico: 'Retrabalho 3 - despesa 7: Frete da devolução', competencia: '01/2027', valor_pago: 0,
		}));
	});

	test('aprovada e recusada não se aprovam de novo; aprovada não se altera nem exclui', () => {
		expect(despesa.montarTitulo({ ...pendente, situacao: 'A' }, { fornecedor: 1, vencimento: '2027-01-05', plano: 1, centro: 1 }).erros[0]).toMatch(/aprovada/);
		expect(despesa.travada({ ...pendente, situacao: 'A', titulo: 55 }, 'excluir')).toMatch(/título 55/);
		expect(despesa.travada({ ...pendente, situacao: 'R' }, 'alterar')).toMatch(/recusada/);
		expect(despesa.travada({ ...pendente, situacao: 'R' }, 'excluir')).toBe('');
		expect(despesa.travada(pendente, 'alterar')).toBe('');
	});

	test('custo total soma as despesas (sem as recusadas) e catálogos têm as colunas novas', () => {
		expect(f.SQL.despesas()).toMatch(/SITUACAO <> 'R'/);
		expect(f.SQL.total()).toContain('retrabalho_despesa');
		expect(Object.keys(f.colunas())).toEqual(expect.arrayContaining(['despesas', 'despesas_pendentes']));
		expect(Object.keys(f.colunas())).not.toContain('outros_custos');
		expect(Object.keys(f.campos())).toEqual(expect.arrayContaining(['despesas', 'despesas_pendentes', 'tem_despesa_pendente']));
		expect(f.ATALHOS.map((a) => a.nome)).toContain('Com despesas a aprovar');
	});
});
