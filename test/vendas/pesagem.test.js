/*
 * Testes da Pesagem (services/vendas/pesagem): regras puras (placa, filtros, campos, peso, plano de cada pesagem,
 * peso líquido e datas) e a gravação com o banco simulado (título do ticket uma vez, pesagem manual, tara de hoje,
 * múltiplas entradas, tara do veículo, datas da finalizada e exclusão). Leitura e gravação também foram testadas nos
 * bancos reais (gravação só com pesagens TESTE, em transação desfeita).
 * Rodar: npx jest test/vendas/pesagem
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/pesagem/regras');
const t = require('../../services/vendas/pesagem/tabelas');

const AGORA = { data: '2026-11-27', hora: '10:15:42' };

describe('placa e filtros', () => {
	test('placa no formato do desktop (AAA-9A99) e vazia', () => {
		expect(regras.placa('abc1d23')).toBe('ABC-1D23');
		expect(regras.placa(' ABC-1234 ')).toBe('ABC-1234');
		expect(regras.placa('   -    ')).toBe('');
		expect(regras.placa('XY12')).toBe('XY12');
	});
	test('período padrão de 30 dias, sem período, situações e ordem', () => {
		const f = regras.normalizarFiltros({}, '2026-11-27');
		expect(f.de).toBe('2026-10-28');
		expect(f.ate).toBe('');
		expect(f.situacoes).toEqual(Object.keys(t.SITUACOES));
		expect(regras.normalizarFiltros({ sem_periodo: 'S', de: '2026-01-01' }, '2026-11-27').de).toBe('');
		expect(regras.normalizarFiltros({ ate: '2026-11-01' }, '2026-11-27').de).toBe('');
		const g = regras.normalizarFiltros({ situacoes: 'entrada,xyz,TARA', ordem: '[{"campo":"peso","ordem":"asc"}]', limit: '9999' }, '2026-11-27');
		expect(g.situacoes).toEqual(['ENTRADA', 'TARA']);
		expect(regras.ordenacao(g)).toBe('ABS(p.PESO) ASC, p.ID ASC');
		expect(g.limit).toBe(500);
		expect(regras.normalizarFiltros({ limit: '-1' }, '2026-11-27').limit).toBe(-1);
	});
	test('condições: termos da placa (e código), período que mantém as em aberto e filtros do relatório', () => {
		const f = regras.normalizarFiltros({ texto: 'abc 123', de: '2026-11-01', ate: '2026-11-30', situacoes: 'ENTRADA_SAIDA', produto: '7', contato: '3' }, '2026-11-27');
		const { where, params } = regras.condicoes(f);
		expect(where).toMatch(/p.PLACA_VEICULO LIKE :t0/);
		expect(where).toMatch(/p.ID = :n1/);
		expect(where).toMatch(/OR p.ENTRADASAIDA IN \('ENTRADA', 'SAIDA'\)/);
		expect(params).toMatchObject({ t0: '%ABC%', t1: '%123%', n1: 123, de: '2026-11-01', ate: '2026-11-30', situacoes: ['ENTRADA_SAIDA'], produto: 7, contato: 3 });
		const r = regras.condicoes(regras.normalizarFiltros({ de: '2026-11-01', abertas_sempre: 'N' }, '2026-11-27'));
		expect(r.where).not.toMatch(/ENTRADASAIDA IN \('ENTRADA'/);
	});
});

describe('campos e peso', () => {
	test('campos limpos: maiúsculas, motorista digitado só sem código, contato só com cliente', () => {
		const { campos, erros } = regras.lerCampos({ placa: 'abc1234', motorista_nome: 'joão', revisao: 'r1', peso_nota: '1500,5', tara_desconto: '20', contato: 4 });
		expect(erros).toEqual([]);
		expect(campos).toMatchObject({ placa: 'ABC-1234', motorista_nome: 'JOÃO', revisao: 'R1', peso_nota: 1500.5, tara_desconto: 20, contato: 0 });
		expect(regras.lerCampos({ motorista: 5, motorista_nome: 'x' }).campos.motorista_nome).toBe('');
		expect(regras.lerCampos({ peso_nota: '-1', valor_ticket: 'abc', temperatura: 5000 }).erros).toHaveLength(3);
	});
	test('obrigatórios dos parâmetros', () => {
		const ob = { placa: true, motorista: true, produto: false, cliente: true };
		expect(regras.conferirObrigatorios({ placa: '', motorista: 0, cliente: 3 }, ob)).toEqual(['Informe um veículo.', 'Informe um motorista.']);
	});
	test('peso: maior que zero, automático só com balança, manual com balança exige a 203.02', () => {
		const bal = { ip: '1.2.3.4', porta: '90' };
		expect(regras.lerPeso({ peso: '12.340', tipo_peso: 'AUTOMATICO' }, { balanca: bal, podeManual: false })).toEqual({ peso: 12.34, tipo: 'AUTOMATICO' });
		expect(regras.lerPeso({ peso: 0 }, { balanca: null, podeManual: true }).erro).toMatch(/maior que zero/);
		expect(regras.lerPeso({ peso: 10, tipo_peso: 'AUTOMATICO' }, { balanca: null, podeManual: true }).erro).toMatch(/manual/);
		expect(regras.lerPeso({ peso: 10, tipo_peso: 'MANUAL' }, { balanca: bal, podeManual: false }).erro).toBe('manual');
		expect(regras.lerPeso({ peso: 10, tipo_peso: 'MANUAL' }, { balanca: null, podeManual: false })).toEqual({ peso: 10, tipo: 'MANUAL' });
	});
});

describe('plano de cada pesagem (gravaPesagem do desktop)', () => {
	const pes = { peso: 30000, tipo: 'MANUAL' };
	test('nova entrada, saída e tara', () => {
		expect(regras.planejar({ etapa: 'ENTRADA', pesagem: pes, agora: AGORA })).toMatchObject({ peso_1: 30000, peso_2: 0, tipo_peso_1: 'MANUAL', data_ent: '2026-11-27', hora_ent: '10:15', data_sai: '0000-00-00', situacao: 'ENTRADA' });
		expect(regras.planejar({ etapa: 'SAIDA', pesagem: pes, agora: AGORA })).toMatchObject({ peso_1: 0, peso_2: 30000, tipo_peso_2: 'MANUAL', data_sai: '2026-11-27', data_ent: '0000-00-00', situacao: 'SAIDA' });
		expect(regras.planejar({ etapa: 'TARA', pesagem: pes, agora: AGORA })).toMatchObject({ peso_1: 30000, situacao: 'TARA', tara_veiculo: true });
	});
	test('entrada com tara na entrada: já finalizada, tara vira o peso 2 manual', () => {
		const p = regras.planejar({ etapa: 'ENTRADA', pesagem: { peso: 30000, tipo: 'AUTOMATICO' }, agora: AGORA, taraNaEntrada: true, taraDesconto: 11200 });
		expect(p).toMatchObject({ peso_1: 30000, tipo_peso_1: 'AUTOMATICO', peso_2: 11200, tipo_peso_2: 'MANUAL', tara_desconto: 0, situacao: 'ENTRADA_SAIDA' });
		expect(regras.calcular({ ...p, peso_nota: 0 }).peso).toBe(18800);
		// sem o parâmetro, a tara é desconto
		const q = regras.planejar({ etapa: 'ENTRADA', pesagem: pes, agora: AGORA, taraDesconto: 200 });
		expect(q).toMatchObject({ situacao: 'ENTRADA', tara_desconto: 200 });
	});
	test('saída com a tara de hoje: entrada = tara (com a data e hora da tara)', () => {
		const p = regras.planejar({ etapa: 'SAIDA', pesagem: pes, agora: AGORA, taraHoje: { id: 9, peso: 11200, tipo: 'AUTOMATICO', data: '2026-11-27', hora: '07:02' } });
		expect(p).toMatchObject({ peso_1: 11200, tipo_peso_1: 'AUTOMATICO', data_ent: '2026-11-27', hora_ent: '07:02', peso_2: 30000, situacao: 'ENTRADA_SAIDA', tara_de: 9 });
		expect(regras.calcular({ ...p, peso_nota: 18700 })).toEqual({ peso: -18800, diferenca: 100 });
	});
	test('próxima pesagem do registro em aberto e da tara', () => {
		const ent = { situacao: 'ENTRADA', peso_1: 30000, peso_2: 0, tipo_peso_1: 'MANUAL', tipo_peso_2: 'AUTOMATICO', data_ent: '2026-11-26', hora_ent: '16:00', data_sai: '', hora_sai: '' };
		expect(regras.planejar({ atual: ent, pesagem: { peso: 11000, tipo: 'AUTOMATICO' }, agora: AGORA }))
			.toMatchObject({ peso_1: 30000, data_ent: '2026-11-26', peso_2: 11000, tipo_peso_2: 'AUTOMATICO', data_sai: '2026-11-27', hora_sai: '10:15', situacao: 'ENTRADA_SAIDA' });
		const sai = { ...ent, situacao: 'SAIDA', peso_1: 0, peso_2: 11000, data_ent: '', hora_ent: '', data_sai: '2026-11-26', hora_sai: '16:00' };
		expect(regras.planejar({ atual: sai, pesagem: pes, agora: AGORA })).toMatchObject({ peso_1: 30000, data_ent: '2026-11-27', peso_2: 11000, data_sai: '2026-11-26', situacao: 'ENTRADA_SAIDA' });
		const tara = { ...ent, situacao: 'TARA' };
		expect(regras.planejar({ atual: tara, pesagem: pes, agora: AGORA })).toMatchObject({ peso_1: 30000, situacao: 'TARA', tara_veiculo: true });
	});
	test('finalizada: pesos mantidos, datas só quando digitadas', () => {
		const fin = { situacao: 'ENTRADA_SAIDA', peso_1: 30000, peso_2: 11000, tipo_peso_1: 'MANUAL', tipo_peso_2: 'MANUAL', data_ent: '2026-11-26', hora_ent: '16:00', data_sai: '2026-11-26', hora_sai: '17:00' };
		expect(regras.planejar({ atual: fin, agora: AGORA, taraDesconto: 50 })).toMatchObject({ peso_1: 30000, peso_2: 11000, data_ent: '2026-11-26', tara_desconto: 50, situacao: 'ENTRADA_SAIDA' });
		const datas = { data_ent: '2026-11-25', hora_ent: '08:00', data_sai: '2026-11-25', hora_sai: '09:00' };
		expect(regras.planejar({ atual: fin, agora: AGORA, datas })).toMatchObject(datas);
	});
	test('próxima etapa por situação', () => {
		expect(regras.proximaEtapa('ENTRADA')).toBe('SAIDA');
		expect(regras.proximaEtapa('SAIDA')).toBe('ENTRADA');
		expect(regras.proximaEtapa('TARA')).toBe('TARA');
		expect(regras.proximaEtapa('ENTRADA_SAIDA')).toBeNull();
	});
	test('peso líquido com desconto e diferença só com peso da nota', () => {
		expect(regras.calcular({ peso_1: 30000, peso_2: 11000, tara_desconto: 200, peso_nota: 0 })).toEqual({ peso: 18800, diferenca: 0 });
		expect(regras.calcular({ peso_1: 30000, peso_2: 11000, tara_desconto: 0, peso_nota: 19100 })).toEqual({ peso: 19000, diferenca: -100 });
	});
	test('datas da finalizada', () => {
		expect(regras.lerDatas({ data_ent: '2026-11-25', hora_ent: '8:00' }).erro).toMatch(/entrada/);
		expect(regras.lerDatas({ data_ent: '2026-11-25', hora_ent: '08:00', data_sai: '2026-11-25' }).erro).toMatch(/saída/);
		expect(regras.lerDatas({ data_ent: '2026-11-25', hora_ent: '08:00', data_sai: '2026-11-24', hora_sai: '09:00' }).erro).toMatch(/antes da entrada/);
		expect(regras.lerDatas({ data_ent: '2026-11-25', hora_ent: '08:00' }).datas).toEqual({ data_ent: '2026-11-25', hora_ent: '08:00', data_sai: '0000-00-00', hora_sai: '0' });
	});
});

// ---------------------------------------------------------------- gravação com o banco simulado

describe('gravação', () => {
	let consulta;
	let gravacao;
	let b;
	let titulo;
	let estado;

	const PAR = {
		balanca: null, multiplas_entradas: true, tara_na_entrada: false, ticket_gera_recebimento: false, tipo_recebimento_ticket: 0,
		obrigatorios: { placa: false, motorista: false, produto: false, cliente: false }, campos: {},
	};
	const usuario = (pode = {}) => ({ codigo: 7, pode: { manual: true, alterar_data: true, excluir: true, ...pode } });

	beforeEach(() => {
		jest.resetModules();
		jest.doMock('../../services/vendas/pesagem/consulta', () => ({
			exigirTabela: jest.fn(async () => ({ pesagem: new Set(['USUARIO_ID', 'PLACA_VEICULO', 'VEICULO_ID', 'PESO_1', 'PESO_2', 'PESO', 'ENTRADASAIDA', 'VALOR_TIKET', 'CLIENTE_ID', 'TIPO_PESO_1', 'TIPO_PESO_2', 'DATA_PESAGEM_ENT', 'HORA_PESAGEM_ENT']) })),
			parametros: jest.fn(async () => estado.par),
			estrutura: jest.fn(async () => ({ tamanhoDocumento: estado.tamanhoDocumento })),
			ler: jest.fn(async (id) => (estado.registros[id] ? { ...estado.registros[id], id: Number(id) } : { id: Number(id), situacao: 'ENTRADA', proxima_etapa: 'SAIDA' })),
			nome: jest.fn(async (tipo, cod) => (estado.nomes[`${tipo}:${cod}`] === undefined ? `NOME ${cod}` : estado.nomes[`${tipo}:${cod}`])),
			veiculo: jest.fn(async ({ codigo, placa }) => estado.veiculo({ codigo, placa })),
			tituloTicket: jest.fn(async (id) => estado.titulos[id] || null),
		}));
		jest.doMock('../../services/financeiro/baixa/titulo', () => ({ inserirReceber: jest.fn(async () => 555) }));
		consulta = require('../../services/vendas/pesagem/consulta');
		titulo = require('../../services/financeiro/baixa/titulo');
		b = require('../../services/financeiro/baixa/banco');
		jest.spyOn(b, 'agora').mockReturnValue(AGORA);
		estado = {
			par: { ...PAR }, registros: {}, nomes: {}, titulos: {}, sql: [], inseridos: [], tipRece: true, tamanhoDocumento: 50,
			veiculo: ({ codigo }) => ({ veiculo: codigo ? { codigo, placa: 'ABC-1234' } : null, tara_hoje: null, aberta: null }),
		};
		jest.spyOn(b, 'consultar').mockImplementation(async (sql) => { estado.sql.push(sql); return /tip_rece/.test(sql) && estado.tipRece ? [{ CODIGO: 1 }] : []; });
		jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { estado.sql.push(sql); estado.executados = [...(estado.executados || []), { sql, p }]; return 1; });
		jest.spyOn(b, 'inserir').mockImplementation(async (sql, p) => { estado.inseridos.push({ sql, p }); return 101; });
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		gravacao = require('../../services/vendas/pesagem/gravacao');
	});

	test('nova entrada manual: só as colunas que o banco tem, operador = usuário', async () => {
		const r = await gravacao.gravar(null, { etapa: 'ENTRADA', peso: 25000, tipo_peso: 'MANUAL', placa: 'abc1234' }, usuario(), { empresas: [1] });
		expect(r.id).toBe(101);
		const ins = estado.inseridos[0];
		expect(ins.p).toMatchObject({ NOTA_ID: 0, ORCAMENTO_ID: 0, USUARIO_ID: 7, PLACA_VEICULO: 'ABC-1234', PESO_1: 25000, PESO_2: 0, PESO: 25000, ENTRADASAIDA: 'ENTRADA', TIPO_PESO_1: 'MANUAL' });
		expect(ins.p).not.toHaveProperty('FORNECEDOR_ID');
		expect(ins.sql).not.toMatch(/FORNECEDOR_ID/);
	});

	test('manual com balança configurada exige a 203.02', async () => {
		estado.par.balanca = { ip: '10.0.0.5', porta: '90' };
		await expect(gravacao.gravar(null, { peso: 100, tipo_peso: 'MANUAL' }, usuario({ manual: false }), {})).rejects.toMatchObject({ status: 403 });
		await expect(gravacao.gravar(null, { peso: 100, tipo_peso: 'AUTOMATICO' }, usuario({ manual: false }), {})).resolves.toMatchObject({ id: 101 });
	});

	test('veículo com tara de hoje: a nova vira saída com a tara; a tara atualiza o veículo', async () => {
		estado.veiculo = ({ codigo }) => ({ veiculo: { codigo: codigo || 3, placa: 'ABC-1234' }, tara_hoje: { id: 9, peso: 11200, tipo: 'MANUAL', data: '2026-11-27', hora: '07:00' }, aberta: null });
		const r = await gravacao.gravar(null, { etapa: 'ENTRADA', peso: 30000, placa: 'ABC1234' }, usuario(), {});
		expect(r.plano).toMatchObject({ situacao: 'ENTRADA_SAIDA', peso_1: 11200, peso_2: 30000, tara_de: 9 });
		const t2 = await gravacao.gravar(null, { etapa: 'TARA', peso: 11300, placa: 'ABC1234' }, usuario(), {});
		expect(t2.plano.situacao).toBe('TARA');
		expect(estado.executados.some((x) => /cad_veic SET PESO_TARA/.test(x.sql) && x.p.peso === 11300 && x.p.v === 3)).toBe(true);
	});

	test('tara sem veículo cadastrado é recusada', async () => {
		await expect(gravacao.gravar(null, { etapa: 'TARA', peso: 11300, placa: 'XYZ9999' }, usuario(), {})).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/veículo cadastrado/) });
	});

	test('múltiplas entradas desligado: placa com pesagem em aberto barra só a nova', async () => {
		estado.par.multiplas_entradas = false;
		estado.veiculo = () => ({ veiculo: null, tara_hoje: null, aberta: { id: 44, situacao: 'ENTRADA', situacao_nome: 'Entrada' } });
		await expect(gravacao.gravar(null, { peso: 30000, placa: 'ABC1234' }, usuario(), {})).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/pesagem 44/) });
		estado.registros[44] = { situacao: 'ENTRADA', peso_1: 30000, peso_2: 0, tipo_peso_1: 'MANUAL', tipo_peso_2: 'AUTOMATICO', data_ent: '2026-11-27', hora_ent: '08:00', data_sai: '', hora_sai: '' };
		await expect(gravacao.gravar(44, { peso: 11000, placa: 'ABC1234' }, usuario(), {})).resolves.toMatchObject({ id: 44, plano: { situacao: 'ENTRADA_SAIDA' } });
	});

	test('título do ticket: gerado uma vez, com a empresa liberada e o tipo de recebimento dela', async () => {
		estado.par = { ...PAR, ticket_gera_recebimento: true, tipo_recebimento_ticket: 1 };
		const corpo = { peso: 30000, cliente: 5, valor_ticket: 25 };
		await expect(gravacao.gravar(null, corpo, usuario(), { empresas: [1, 2] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/empresa do título/) });
		await expect(gravacao.gravar(null, { ...corpo, empresa: 3 }, usuario(), { empresas: [1, 2] })).rejects.toMatchObject({ status: 403 });
		const r = await gravacao.gravar(null, { ...corpo, empresa: 2 }, usuario(), { empresas: [1, 2] });
		expect(r.titulo).toMatchObject({ codigo: 555, novo: true, empresa: 2 });
		expect(titulo.inserirReceber).toHaveBeenCalledWith('TR', expect.objectContaining({ filial: 2, documento: 'TIKET-PESAGEM-000000101', cliente: 5, valor: 25, tipoRecebimento: 1, tamanhoDocumento: 50 }));
		// alteração da mesma pesagem: o título já existe e não é gerado de novo
		estado.titulos[101] = { codigo: 555, valor: 25, recebido: false, empresa: 2 };
		estado.registros[101] = { situacao: 'ENTRADA_SAIDA', peso_1: 30000, peso_2: 1, tipo_peso_1: 'MANUAL', tipo_peso_2: 'MANUAL', data_ent: '2026-11-27', hora_ent: '08:00', data_sai: '2026-11-27', hora_sai: '09:00' };
		const a = await gravacao.gravar(101, { ...corpo, valor_ticket: 30 }, usuario(), { empresas: [1, 2] });
		expect(a.titulo).toMatchObject({ codigo: 555, novo: false });
		expect(titulo.inserirReceber).toHaveBeenCalledTimes(1);
		// banco com ct_receb.DOCUMENTO de 20: documento curto, que ainda identifica a pesagem
		estado.titulos = {};
		estado.tamanhoDocumento = 20;
		await gravacao.gravar(null, { ...corpo, empresa: 1 }, usuario(), { empresas: [1] });
		expect(titulo.inserirReceber).toHaveBeenLastCalledWith('TR', expect.objectContaining({ documento: 'PESAGEM-000000101', tamanhoDocumento: 20 }));
		expect(t.documentoTicket(7, 20).length).toBeLessThanOrEqual(20);
		// tipo de recebimento que não existe na empresa
		estado.tipRece = false;
		estado.titulos = {};
		await expect(gravacao.gravar(null, { ...corpo, empresa: 1 }, usuario(), { empresas: [1] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tipo de recebimento 1/) });
	});

	test('finalizada: datas só com a 203.03; cadastros inexistentes recusados', async () => {
		estado.registros[7] = { situacao: 'ENTRADA_SAIDA', peso_1: 30000, peso_2: 11000, tipo_peso_1: 'MANUAL', tipo_peso_2: 'MANUAL', data_ent: '2026-11-26', hora_ent: '08:00', data_sai: '2026-11-26', hora_sai: '09:00' };
		const datas = { data_ent: '2026-11-25', hora_ent: '08:00', data_sai: '2026-11-25', hora_sai: '09:30' };
		await expect(gravacao.gravar(7, datas, usuario({ alterar_data: false }), {})).rejects.toMatchObject({ status: 403 });
		const r = await gravacao.gravar(7, datas, usuario(), {});
		expect(r.plano).toMatchObject({ ...datas, peso_1: 30000, peso_2: 11000 });
		// sem datas no corpo, a finalizada só muda os dados
		await expect(gravacao.gravar(7, { produto: 3 }, usuario({ alterar_data: false }), {})).resolves.toMatchObject({ id: 7 });
		estado.nomes['produto:99'] = '';
		await expect(gravacao.gravar(7, { produto: 99 }, usuario(), {})).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Produto 99/) });
	});

	test('obrigatórios dos parâmetros barram a gravação', async () => {
		estado.par.obrigatorios = { placa: true, motorista: false, produto: true, cliente: false };
		await expect(gravacao.gravar(null, { peso: 1 }, usuario(), {})).rejects.toMatchObject({ status: 422, message: 'Informe um veículo. Informe um produto.' });
	});

	test('exclusão: ligada a nota que existe é recusada; nota apagada não impede', async () => {
		estado.registros[5] = { situacao: 'ENTRADA_SAIDA', nota_id: 12, numero_nf: 3456 };
		await expect(gravacao.excluir(5)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/nota 3456/) });
		estado.registros[6] = { situacao: 'ENTRADA_SAIDA', nota_id: 12, numero_nf: 0 };
		await expect(gravacao.excluir(6)).resolves.toMatchObject([{ antes: { id: 6 } }]);
		expect(estado.executados.some((x) => /DELETE FROM principal.cad_pesagem/.test(x.sql) && x.p.id === 6)).toBe(true);
	});

	test('exclusão em lote é tudo ou nada', async () => {
		estado.registros[5] = { situacao: 'ENTRADA_SAIDA', nota_id: 12, numero_nf: 3456 };
		await expect(gravacao.excluir('7,5,8')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Nenhuma pesagem foi excluída/), detalhes: ['Pesagem 5 (nota 3456)'] });
		expect((estado.executados || []).some((x) => /DELETE/.test(x.sql))).toBe(false);
		const r = await gravacao.excluir('8,7,7,abc');
		expect(r.map((x) => x.antes.id)).toEqual([7, 8]);
		await expect(gravacao.excluir('abc')).rejects.toMatchObject({ status: 422 });
	});

	describe('origem/destino nova', () => {
		let criar;
		beforeEach(() => {
			criar = jest.fn(async () => ({ codigo: 77 }));
			jest.doMock('../../services/geral/cliente_contato', () => ({ create: criar }));
			consulta.contatos = jest.fn(async () => [{ codigo: 1, texto: 'OBRA 1 / Portaria' }]);
		});
		test('grava o contato do cliente', async () => {
			await expect(gravacao.novoContato({ cliente: 3, identificador: ' Obra 2 ', nome: 'Pátio norte' })).resolves.toMatchObject({ codigo: 77, texto: 'Obra 2 / Pátio norte' });
			expect(criar).toHaveBeenCalledWith({ cliente_id: 3, identificador: 'Obra 2', nome: 'Pátio norte', telefone: '' });
		});
		test('sem cliente, sem nome, longa demais ou repetida não grava', async () => {
			await expect(gravacao.novoContato({})).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/cliente.*nome/) });
			await expect(gravacao.novoContato({ cliente: 3, nome: 'x'.repeat(51) })).rejects.toMatchObject({ status: 422 });
			await expect(gravacao.novoContato({ cliente: 3, identificador: 'obra 1', nome: 'portaria' })).rejects.toMatchObject({ status: 409 });
			expect(criar).not.toHaveBeenCalled();
		});
	});
});
