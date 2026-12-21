/*
 * Previsão de viagem, etapa 3 (chamado 51693): conta a pagar do frete gerada ao faturar o pedido.
 */
jest.mock('../../services/vendas/previsao_viagem/banco', () => ({
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', FIN: () => 'dp_financeiro',
	consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), r2: (v) => Math.round((Number(v) || 0) * 100) / 100, moeda: (v) => String(v), agora: () => ({}),
}));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ _cadastro: { validar: jest.fn(async () => []), LOG: { tabela: 'ct_pagar' } } }));

const b = require('../../services/vendas/previsao_viagem/banco');
const cadastroPagar = require('../../controllers/financeiro/contas_pagar')._cadastro;
const fp = require('../../services/vendas/previsao_viagem/frete_pagar');

const situacao = (extra = {}) => ({
	pedido: 186, modalidade: 'CIF', veiculo: { codigo: 2, placa: 'ELG-5P98', tipo: 2, tipo_descricao: 'TRUCK' },
	viagens: [{ tipo: 1, descricao: 'CARRETA', previstas: 1, faturadas: 0, valor_viagem: 900 }, { tipo: 2, descricao: 'TRUCK', previstas: 2, faturadas: 0, valor_viagem: 450.5 }],
	...extra,
});

/** Banco de mentira: parâmetros, plano, veículo, fornecedores e empresa. */
function banco({ par = { plano: 31, dias: 30 }, veic = { proprietario: 50, transportadora: 60 }, forn = {}, empresa = '11.222.333/0001-81', plano = { codigo: 31, descricao: 'Fretes', ativo: 'S' } } = {}) {
	const fornecedores = {
		50: { codigo: 50, razao: 'Transportes Exemplo Ltda', fantasia: 'Exemplo', cnpj: '44.555.666/0001-00', ativo: 'S' },
		60: { codigo: 60, razao: 'Rápido Fictício', fantasia: '', cnpj: '77.888.999/0001-00', ativo: 'S' },
		70: { codigo: 70, razao: 'Transportadora do pedido', fantasia: '', cnpj: '', ativo: 'S' },
		...forn,
	};
	b.consultar.mockImplementation(async (sql, rep) => {
		if (sql.includes('empresa_parametros')) return par ? [par] : [];
		if (sql.includes('plano_financeiro')) return plano ? [plano] : [];
		if (sql.includes('cad_veic')) return veic ? [veic] : [];
		if (sql.includes('cad_forn')) return fornecedores[rep.c] ? [fornecedores[rep.c]] : [];
		if (sql.includes('empresas')) return [{ cnpj: empresa }];
		return [];
	});
}
const args = (extra = {}) => ({ situacoes: [situacao()], filial: 1, centro: 4, transportadoraPedido: 70, emissao: '2026-12-19', ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	cadastroPagar.validar.mockResolvedValue([]);
});

describe('proposta (decisões 1 a 5)', () => {
	test('parâmetro vazio, sem previsão ou só "Outro": null (nada muda)', async () => {
		banco({ par: { plano: 0, dias: 30 } });
		expect(await fp.proposta(args())).toBeNull();
		banco({ par: null });
		expect(await fp.proposta(args())).toBeNull();
		banco();
		expect(await fp.proposta(args({ situacoes: [] }))).toBeNull();
		expect(await fp.proposta(args({ situacoes: [situacao({ modalidade: 'OUTRO' })] }))).toBeNull();
	});

	test('proprietário do veículo, valor da viagem do tipo, vencimento pela emissão + dias, plano e centro', async () => {
		banco();
		const p = await fp.proposta(args());
		expect(p).toMatchObject({
			gerar: true, motivo: '', proprio: false, pedidos: [186], placa: 'ELG-5P98', tipo: { codigo: 2, descricao: 'TRUCK' },
			fornecedor: { codigo: 50, nome: 'Exemplo' }, origem: 'proprietario', valor: 450.5, vencimento: '2027-01-18', dias: 30,
			plano: { codigo: 31, descricao: 'Fretes' }, centro: 4,
		});
		expect(fp.historico(p, 1234)).toBe('Frete da NF 1234 - pedido 186 - placa ELG-5P98 (TRUCK)');
	});

	test('FOB também gera', async () => {
		banco();
		expect((await fp.proposta(args({ situacoes: [situacao({ modalidade: 'FOB' })] }))).gerar).toBe(true);
	});

	test('sem proprietário: transportadora do veículo; sem ela, a do pedido', async () => {
		banco({ veic: { proprietario: 0, transportadora: 60 } });
		expect(await fp.proposta(args())).toMatchObject({ fornecedor: { codigo: 60, nome: 'Rápido Fictício' }, origem: 'transportadora_veiculo' });
		banco({ veic: { proprietario: 0, transportadora: 0 } });
		expect(await fp.proposta(args())).toMatchObject({ fornecedor: { codigo: 70 }, origem: 'transportadora_pedido', gerar: true });
		banco({ veic: { proprietario: 999, transportadora: 0 } }); // proprietário que não existe: segue a ordem
		expect(await fp.proposta(args())).toMatchObject({ fornecedor: { codigo: 70 } });
	});

	test('sem fornecedor nenhum: não gera e avisa', async () => {
		banco({ veic: { proprietario: 0, transportadora: 0 } });
		const p = await fp.proposta(args({ transportadoraPedido: 0 }));
		expect(p.gerar).toBe(false);
		expect(p.motivo).toMatch(/não tem proprietário nem transportadora/);
	});

	test('veículo próprio (proprietário com a raiz do CNPJ da empresa): não gera', async () => {
		banco({ forn: { 50: { codigo: 50, razao: 'Nossa empresa', fantasia: '', cnpj: '11.222.333/0004-24', ativo: 'S' } } });
		const p = await fp.proposta(args());
		expect(p).toMatchObject({ gerar: false, proprio: true });
		expect(p.motivo).toMatch(/é próprio/);
	});

	test('sem placa, veículo sem tipo ou tipo fora da previsão: não gera e avisa', async () => {
		banco();
		let p = await fp.proposta(args({ situacoes: [situacao({ veiculo: null })] }));
		expect(p.gerar).toBe(false);
		expect(p.motivo).toMatch(/não tem a placa/);
		p = await fp.proposta(args({ situacoes: [situacao({ veiculo: { codigo: 3, placa: 'MNQ-0W43', tipo: 0, tipo_descricao: '' } })] }));
		expect(p.motivo).toMatch(/não tem o tipo de veículo/);
		p = await fp.proposta(args({ situacoes: [situacao({ veiculo: { codigo: 9, placa: 'IBJ-3P30', tipo: 5, tipo_descricao: 'TOCO' } })] }));
		expect(p).toMatchObject({ gerar: false, valor: 0 });
		expect(p.motivo).toMatch(/não está na previsão/);
	});

	test('dias zero: vence na emissão', async () => {
		banco({ par: { plano: 31, dias: 0 } });
		expect((await fp.proposta(args())).vencimento).toBe('2026-12-19');
	});
});

describe('decidir (decisões 6 a 8)', () => {
	test('sem alteração: grava a proposta, validada pelas regras do Contas a pagar sem as restrições de quem fatura', async () => {
		banco();
		const p = await fp.proposta(args());
		const r = await fp.decidir(p, undefined, { podeAlterar: false, filial: 1, req: { userId: 5 } });
		expect(r.titulo).toMatchObject({ filial: 1, fornecedor: 50, valor: 450.5, vencimento: '2027-01-18', centro_custo: 31, depart: 4 });
		expect(cadastroPagar.validar).toHaveBeenCalledWith(expect.objectContaining({ fornecedor: 50 }), true, null);
	});

	test('mudar sem a 1054.01: 403 com o caminho; reenviar o mesmo valor não conta como mudança', async () => {
		banco();
		const p = await fp.proposta(args());
		await expect(fp.decidir(p, { valor: 500 }, { podeAlterar: false, filial: 1 })).rejects.toMatchObject({ status: 403, extra: { permissao: { codigo: '1054.01' } } });
		await expect(fp.decidir(p, { gerar: false }, { podeAlterar: false, filial: 1 })).rejects.toMatchObject({ status: 403 });
		const r = await fp.decidir(p, { gerar: true, fornecedor: 50, valor: 450.5, vencimento: '2027-01-18' }, { podeAlterar: false, filial: 1 });
		expect(r.titulo.valor).toBe(450.5);
	});

	test('com a 1054.01: troca valor, fornecedor e vencimento (fornecedor trocado passa pelas restrições do usuário)', async () => {
		banco();
		const p = await fp.proposta(args());
		const req = { userId: 5 };
		const r = await fp.decidir(p, { fornecedor: 60, valor: '520.10', vencimento: '2027-02-01' }, { podeAlterar: true, filial: 1, req });
		expect(r).toMatchObject({ alterado: true, titulo: { fornecedor: 60, valor: 520.1, vencimento: '2027-02-01' } });
		expect(cadastroPagar.validar).toHaveBeenCalledWith(expect.anything(), true, req);
	});

	test('com a 1054.01: não gerar naquela nota', async () => {
		banco();
		const p = await fp.proposta(args());
		const r = await fp.decidir(p, { gerar: false }, { podeAlterar: true, filial: 1 });
		expect(r).toMatchObject({ titulo: null, alterado: true });
		expect(r.aviso).toMatch(/escolhido no faturamento/);
	});

	test('com a 1054.01: gera mesmo quando a proposta não gerava (ex.: sem fornecedor), informando os dados', async () => {
		banco({ veic: { proprietario: 0, transportadora: 0 } });
		const p = await fp.proposta(args({ transportadoraPedido: 0 }));
		expect(p.gerar).toBe(false);
		const semNada = await fp.decidir(p, undefined, { podeAlterar: false, filial: 1 });
		expect(semNada.titulo).toBeNull();
		expect(semNada.aviso).toMatch(/não gerada/);
		const r = await fp.decidir(p, { gerar: true, fornecedor: 60 }, { podeAlterar: true, filial: 1 });
		expect(r.titulo.fornecedor).toBe(60);
	});

	test('título inválido: 422 com a lista, nada gravado', async () => {
		banco();
		const p = await fp.proposta(args());
		await expect(fp.decidir(p, { valor: 0, vencimento: '2027-13-40' }, { podeAlterar: true, filial: 1 })).rejects.toMatchObject({
			status: 422, erros: ['Conta a pagar do frete: Informe o valor (maior que zero).', 'Conta a pagar do frete: Informe o vencimento.'],
		});
		cadastroPagar.validar.mockResolvedValueOnce(['Informe o centro de custo (obrigatório nesta empresa).']);
		await expect(fp.decidir(p, undefined, { podeAlterar: false, filial: 1 })).rejects.toMatchObject({ status: 422, erros: ['Conta a pagar do frete: Informe o centro de custo (obrigatório nesta empresa).'] });
	});

	test('plano do parâmetro inativo ou inexistente: 422', async () => {
		banco();
		const p = await fp.proposta(args());
		banco({ plano: { codigo: 31, descricao: 'Fretes', ativo: 'N' } });
		await expect(fp.decidir(p, undefined, { podeAlterar: false, filial: 1 })).rejects.toMatchObject({ status: 422, erros: [expect.stringMatching(/está inativo/)] });
		banco({ plano: null });
		await expect(fp.decidir(p, undefined, { podeAlterar: false, filial: 1 })).rejects.toMatchObject({ status: 422, erros: [expect.stringMatching(/não existe/)] });
	});
});

describe('gravar', () => {
	test('título em aberto ligado à nota: documento = número da NF, histórico, plano, centro e competência da emissão', async () => {
		banco();
		b.inserir.mockResolvedValueOnce(777);
		const p = await fp.proposta(args());
		const { titulo } = await fp.decidir(p, undefined, { podeAlterar: false, filial: 1 });
		const r = await fp.gravar('t', { titulo, proposta: p, nf: 9001, numero: 1234, serie: 3, hoje: { data: '2026-12-19' } });
		expect(r).toEqual({ codigo: 777, historico: 'Frete da NF 1234 - pedido 186 - placa ELG-5P98 (TRUCK)' });
		const [sql, rep, t] = b.inserir.mock.calls[0];
		expect(sql).toMatch(/INSERT INTO dp_financeiro\.ct_pagar/);
		expect(rep).toMatchObject({ filial: 1, documento: '1234', fornecedor: 50, valor: 450.5, vencimento: '2027-01-18', plano: 31, centro: 4, nf: 9001, serie: 3, competencia: '12/2026' });
		expect(rep.historico.toString('latin1')).toBe('Frete da NF 1234 - pedido 186 - placa ELG-5P98 (TRUCK)');
		expect(t).toBe('t');
	});
});
