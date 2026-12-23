/*
 * Testes do cadastro de MDF-e (services/vendas/mdfe_cadastro e controllers/vendas/mdfe_cadastro.js), sem banco:
 * regras da tela (as do btnGravarClick do desktop e as correções), numeração pela série, inclusão com as filhas,
 * alteração só de não transmitido/rejeitado sem protocolo, 403 sem a 033.01, 422 com a lista dos problemas, 409 com
 * número repetido, empresa não liberada e auditoria.
 * Rodar: npx jest test/vendas/mdfe_cadastro
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({
	consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(),
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', agora: () => ({ data: '2026-12-03', hora: '10:11:12' }),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: () => { const c = {}; return () => c; } }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ liberadasAoVendedor: jest.fn(async () => null) }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => '') }));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const transacoes = require('../../services/fiscal/tributacao/transacao_venda');
const regras = require('../../services/vendas/mdfe_cadastro/regras');
const gravacao = require('../../services/vendas/mdfe_cadastro/gravacao');
const consulta = require('../../services/vendas/mdfe_cadastro/consulta');
const controller = require('../../controllers/vendas/mdfe_cadastro');

// Chave de acesso com o dígito verificador certo (modelo 55 ou 57)
function chave(modelo, numero) {
	const base = `4126111122233300018${'1'}${modelo}001${String(numero).padStart(9, '0')}1${'12345678'}`.slice(0, 43);
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) {
		soma += Number(base[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	return base + (resto < 2 ? 0 : 11 - resto);
}
const NFE1 = chave('55', 101);
const NFE2 = chave('55', 102);
const CTE1 = chave('57', 7);

const corpo = (extra = {}) => ({
	filial: 1, transacao: 6, serie: 21, data_emissao: '2026-12-03', vendedor: 0,
	emitente: '2', transportador: '2', unidade_carga: '3', modal: '1', rntrc: '12345678',
	carregamento: { uf: 'SC', municipio: 4211306, cep: '88300-000' }, descarregamento: { uf: 'PR', municipio: 4115200 },
	trajeto: [],
	veiculo: { placa: 'abc1d23', uf: 'SC', renavam: '123456789', tara: 7000, peso: 14000, carroceria: '02', rodado: '01', eixos: '02', proprio: true },
	condutores: [{ codigo: 9, nome: 'Motorista Teste', cpf: '529.982.247-25' }],
	documentos: [{ tipo: 'NFE', codigo: 0, chave: NFE1 }],
	carga: { valor: 1500.5, peso: 820, unidade: '01', tipo: '05', produto: 'Pallets' },
	seguros: [], ciots: [],
	...extra,
});

/** Prestador de serviço (carga de terceiros) com um CT-e, CIOT e NCM. */
const prestador = (extra = {}) => ({
	emitente: '1', documentos: [{ tipo: 'CTE', codigo: 0, chave: CTE1 }], carga: { ...corpo().carga, ncm: '85444900' },
	ciots: [{ numero: '123456789012', responsavel: 'R', cpf_cnpj: '52998224725' }], ...extra,
});

describe('regras da tela', () => {
	test('corpo completo: sem problemas, placa com hífen e CPF formatado', () => {
		const { dados, problemas } = regras.normalizar(corpo());
		expect(problemas).toEqual([]);
		expect(dados.veiculo.placa).toBe('ABC-1D23');
		expect(dados.condutores[0].cpf).toBe('529.982.247-25');
		expect(regras.totaisDocumentos(dados.documentos)).toEqual({ nfe: 1, cte: 0 });
	});

	test('lista todos os obrigatórios do desktop de uma vez', () => {
		const { problemas } = regras.normalizar({});
		expect(problemas).toEqual(expect.arrayContaining([
			'Escolha a empresa.', 'Escolha a transação.', 'Escolha a série.', 'Escolha o tipo de emitente.', 'Escolha o tipo de transportador.',
			'Escolha a unidade de carga.', 'Escolha o tipo de transporte (modal).', 'O RNTRC deve ter 8 dígitos.', 'Informe a UF de carregamento.',
			'Informe a placa do veículo (ABC1234 ou ABC1D23).', 'O RENAVAM do veículo deve ter de 9 a 11 dígitos.', 'Informe o tipo de rodado do veículo.',
			'Informe o valor total da carga.', 'Informe o peso bruto total da carga.', 'Informe o produto predominante.', 'Informe ao menos um condutor.',
		]));
	});

	test('chave conferida pelo dígito; o tipo vem do modelo da chave e precisa casar com o emitente', () => {
		const ruim = `${NFE1.slice(0, 43)}${(Number(NFE1[43]) + 1) % 10}`;
		expect(regras.normalizar(corpo({ documentos: [{ tipo: 'NFE', chave: ruim }] })).problemas[0]).toMatch(/inválida/);
		// CT-e gravado como NF-e pelo desktop vira CT-e
		const { dados, problemas } = regras.normalizar(corpo({ ...prestador(), documentos: [{ tipo: 'NFE', chave: CTE1 }] }));
		expect(problemas).toEqual([]);
		expect(dados.documentos[0].tipo).toBe('CTE');
		expect(regras.normalizar(corpo(prestador({ documentos: [{ chave: NFE1 }] }))).problemas).toEqual([expect.stringMatching(/só pode ter CT-e/)]);
		expect(regras.normalizar(corpo({ documentos: [{ chave: NFE1 }, { chave: NFE1 }] })).problemas).toEqual([expect.stringMatching(/repetido/)]);
	});

	test('reboque e proprietário de terceiro: exigências do desktop, IE pela UF e RNTRC do reboque', () => {
		const { dados, problemas } = regras.normalizar(corpo({
			veiculo: { ...corpo().veiculo, proprio: false, proprietario: { nome: 'Transportes X', cpf_cnpj: '11.222.333/0001-81', ie: 'ISENTO', uf: 'PR', tipo: '1' } },
			reboque: { placa: 'ABC1D23', uf: 'SC', renavam: '987654321', tara: 3000, capacidade: 0, proprio: false, proprietario: { nome: 'Y', cpf_cnpj: '123', ie: '1', uf: 'SC' } },
		}));
		expect(dados.veiculo.proprietario.documento).toBe('11222333000181');
		expect(problemas).toEqual(expect.arrayContaining([
			'O reboque não pode ter a mesma placa do veículo.', 'Informe a capacidade do reboque em kg (até 999.999).',
			'O CPF/CNPJ do proprietário do reboque é inválido.', 'A inscrição estadual do proprietário do reboque é inválida para SC.',
			'Informe o RNTRC do proprietário do reboque com 8 dígitos.',
		]));
	});

	test('carga fracionada: só granel sólido/pressurizada, e a cidade principal entra na lista', () => {
		const { problemas } = regras.normalizar(corpo({ carga_fracionada: true }));
		expect(problemas).toEqual([expect.stringMatching(/Granel sólido ou 12/)]);
		const ok = regras.normalizar(corpo({ carga_fracionada: true, municipios_descarga: [4106902, 4115200], carga: { ...corpo().carga, tipo: '01' } }));
		expect(ok.problemas).toEqual([]);
		expect(ok.dados.municipios_descarga).toEqual([4115200, 4106902]);
		expect(regras.normalizar(corpo({ carga_fracionada: true, carga: { ...corpo().carga, tipo: '01' } }), { colunas: { carga_fracionada: false } }).problemas)
			.toEqual([expect.stringMatching(/ainda não tem a carga fracionada/)]);
	});

	test('vale-pedágio só com o CNPJ do fornecedor (zeros valem vazio, como o desktop transmitia)', () => {
		expect(regras.normalizar(corpo({ pedagio: { fornecedor: '00000000000000', responsavel: '000.000.000-00', comprovante: '0' } })).problemas).toEqual([]);
		expect(regras.normalizar(corpo({ pedagio: { fornecedor: '11222333000180', responsavel: 'abc' } })).problemas)
			.toEqual(['O CNPJ do fornecedor do vale-pedágio é inválido.']);
	});

	test('condutor com CPF inválido ou repetido, CIOT com 12 dígitos e percurso sem UF repetida', () => {
		const { problemas } = regras.normalizar(corpo({
			condutores: [{ nome: 'A', cpf: '529.982.247-25' }, { nome: 'B', cpf: '529.982.247-25' }, { nome: 'C', cpf: '111.111.111-11' }],
			ciots: [{ numero: '123', responsavel: 'R', cpf_cnpj: '52998224725' }], trajeto: ['SP', 'sp', 'XX'],
		}));
		expect(problemas).toEqual(expect.arrayContaining([
			'O condutor B está repetido.', 'O CPF do condutor C é inválido.', 'O 1º CIOT deve ter 12 dígitos.', 'A UF SP está repetida no percurso.', 'UF XX inválida no percurso.',
		]));
	});
});

describe('CIOT e NCM exigidos pela SEFAZ', () => {
	const problemas = (extra) => regras.normalizar(corpo(extra)).problemas;
	const semNcm = { ...corpo().carga, ncm: '' };

	test('transporte para terceiros com um documento: CIOT e NCM; com dois, só o CIOT', () => {
		expect(problemas(prestador())).toEqual([]);
		expect(problemas(prestador({ ciots: [], carga: semNcm }))).toEqual([expect.stringMatching(/CIOT.*684/), expect.stringMatching(/NCM.*301/)]);
		expect(problemas(prestador({ ciots: [], carga: semNcm, documentos: [{ chave: CTE1 }, { chave: chave('57', 8) }] }))).toEqual([expect.stringMatching(/684/)]);
	});

	test('carga própria em veículo próprio não exige nada; em veículo de terceiro, exige', () => {
		expect(problemas({ carga: semNcm })).toEqual([]);
		const terceiro = { veiculo: { ...corpo().veiculo, proprio: false, proprietario: { nome: 'Transportes X', cpf_cnpj: '11.222.333/0001-81', ie: 'ISENTO', uf: 'PR', tipo: '1' } } };
		expect(problemas({ ...terceiro, carga: semNcm })).toEqual(expect.arrayContaining([expect.stringMatching(/684/), expect.stringMatching(/301/)]));
	});
});

// ------------------------------------------------------------------ banco simulado
let regrasSql = [];
let comandos = [];
const quando = (padrao, resposta) => regrasSql.unshift([padrao, resposta]);
const COLUNAS = ['codigo', 'vendedor', 'filial', 'transacao', 'serie', 'numero_mdfe', 'data_emissao', 'hora_emissao', 'tipo_emitente', 'tipo_transportador',
	'unidade_carga', 'tipo_transporte', 'uf_carregamento', 'municipio_carregamento', 'uf_descarregamento', 'municipio_descarregamento', 'info_rodo_rntrc',
	'info_rodo_codigo_agen_porto', 'info_rodo_tipo_carroceria', 'info_rodo_tipo_rodado', 'veiculo_placa', 'veiculo_uf', 'veiculo_tara', 'veiculo_peso_kg',
	'veiculo_renavan', 'veiculo_pertence_emissor', 'possui_reboque', 'reboque_placa', 'reboque_proprietario', 'total_cte', 'total_nfe',
	'total_valor_total_carga', 'total_peso_bruto', 'total_unidade', 'numero_ciot', 'situacao_mdfe', 'ambiente_mdfe', 'NOME_PRODUTO_PREDOMINANTE',
	'QUANTIDADE_EIXOS_VEICULO', 'CARGA_FRACIONADA', 'responsavel_seguro', 'seguro_seguradora'];
function prepararBanco() {
	regrasSql = [];
	comandos = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	transacoes.liberadasAoVendedor.mockResolvedValue(null);
	b.emTransacao.mockImplementation(async (tr, rotina) => rotina('t'));
	const responder = (tipo) => async (sql, repl = {}) => {
		comandos.push({ tipo, sql, repl });
		const regra = regrasSql.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : (tipo === 'inserir' ? 1 : tipo === 'executar' ? 1 : []);
		if (typeof resposta === 'function') resposta = resposta(repl);
		return resposta;
	};
	b.consultar.mockImplementation(responder('consultar'));
	b.executar.mockImplementation(responder('executar'));
	b.inserir.mockImplementation(responder('inserir'));
	quando(/information_schema.TABLES/, [{ nome: 'cad_mdfe' }, { nome: 'cad_mdfe_mun_descarga' }, { nome: 'mdfe_seguros' }]);
	quando(/information_schema.COLUMNS/, COLUNAS.map((nome) => ({ nome })));
	quando(/FROM dp_principal.empresas WHERE FILIAL = :filial AND SITUACAO/, (r) => (r.filial === 1 ? [{ filial: 1, cnpj: '11.222.333/0001-81' }] : []));
	quando(/FROM dp_principal.transacoes WHERE FILIAL/, [{ codigo: 6, tipo: 'H', ativa: 'S', series: '21' }]);
	quando(/FROM dp_principal.series WHERE CODIGO = :serie$/, [{ codigo: 21, filial: 1, modelo: '58', num_auto: '0' }]);
	quando(/FROM dp_principal.series WHERE CODIGO = :serie FOR UPDATE/, [{ num_auto: '0', ult: 2818 }]);
	quando(/FROM dp_publico.municipios m JOIN/, [{ ibge: 4211306, nome: 'NAVEGANTES', uf: 'SC' }, { ibge: 4115200, nome: 'MARINGA', uf: 'PR' }]);
	quando(/FROM dp_principal.param_nfe/, [{ ambiente: 1 }]);
	quando(/INSERT INTO dp_principal.cad_mdfe \(/, 555);
}
const sqls = (tipo) => comandos.filter((x) => x.tipo === tipo).map((x) => x.sql.replace(/\s+/g, ' ').trim());
const liberada = async (f) => Number(f) === 1;

describe('gravação', () => {
	beforeEach(prepararBanco);

	test('inclusão: próximo número da série (pulando o já usado), cad_mdfe, filhas e último número', async () => {
		quando(/FROM dp_principal.cad_mdfe WHERE serie = :serie AND numero_mdfe = :numero/, (r) => (r.numero === 2819 ? [{ codigo: 1 }] : []));
		const r = await gravacao.salvar(corpo({ ciots: [{ numero: '123456789012', responsavel: 'R', cpf_cnpj: '52998224725' }], trajeto: ['SP'] }),
			{ req: { userId: 3 }, filialLiberada: liberada });
		expect(r).toEqual({ codigo: 555, codigoReal: 555, numero: 2820, incluido: true });
		const insert = comandos.find((x) => /INSERT INTO dp_principal.cad_mdfe \(/.test(x.sql));
		expect(insert.repl).toMatchObject({
			numero_mdfe: 2820, veiculo_placa: 'ABC-1D23', situacao_mdfe: 'N', ambiente_mdfe: 1, hora_emissao: '10:11:12', total_nfe: 1, total_cte: 0,
			numero_ciot: 123456789012, QUANTIDADE_EIXOS_VEICULO: '02', CARGA_FRACIONADA: 'N', possui_reboque: '0',
		});
		// Colunas que este banco não tem ficam de fora
		expect(insert.repl).not.toHaveProperty('NCM_PRODUTO_PREDOMINANTE');
		expect(sqls('executar')).toContain("UPDATE dp_principal.series SET ULT_NF = GREATEST(ULT_NF, :numero) WHERE CODIGO = :serie AND NUM_AUTO <> '3'");
		expect(sqls('inserir').map((s) => s.replace(/ \(.*/, ''))).toEqual([
			'INSERT INTO dp_principal.cad_mdfe', 'INSERT INTO dp_principal.cad_mdfe_condutor', 'INSERT INTO dp_principal.cad_mdfe_ciot',
			'INSERT INTO dp_principal.cad_mdfe_xml', 'INSERT INTO dp_principal.cad_mdfe_trajeto',
		]);
	});

	test('carga lotação de terceiros: exige as parcelas do CT-e e a conta com banco e agência', async () => {
		const salvar = () => gravacao.salvar(corpo(prestador()), { req: {}, filialLiberada: liberada });
		const recusa = (texto) => expect(salvar()).rejects.toMatchObject({ status: 422, detalhes: { erros: [expect.stringMatching(texto)] } });
		await recusa(/302/);                                   // CT-e de terceiro: sem parcelas
		quando(/FROM dp_principal.cad_cte C/, [{ ID_CTE: 12, NUMERO_CTE: 7, TOTAL_RECEBER: '890.00', NOME: 'Cliente', CPF: '1' }]);
		await recusa(/302/);                                   // CT-e da empresa sem parcelas
		quando(/FROM dp_principal.cte_parcelas P/, [{ PARCELA: 1, VALOR: '890.00', VENCIMENTO: '2027-01-10', BANCO: null, AGENCIA: null }]);
		await recusa(/CT-e 7 está sem banco e agência/);
		expect(sqls('inserir')).toEqual([]);
		quando(/JOIN dp_financeiro.ct_mvto M ON M.CODIGO = E.CONTA_PADRAO_PIX/, [{ BANCO: '756-0', AGENCIA: '4321' }]);
		await expect(salvar()).resolves.toMatchObject({ incluido: true });
	});

	test('carga própria não consulta o pagamento', async () => {
		await gravacao.salvar(corpo(), { req: { userId: 3 }, filialLiberada: liberada });
		expect(sqls('consultar').some((s) => /cte_parcelas/.test(s))).toBe(false);
	});

	test('MDF-e já gravado sem CIOT, NCM e pagamento continua abrindo', async () => {
		quando(/FROM dp_principal.cad_mdfe m LEFT JOIN dp_principal.series/, [{
			codigo: 40, filial: 1, serie: 21, serie_nome: 'MD', numero_mdfe: 90, transacao: 6, situacao_mdfe: 'A', protocolo_mdfe: 9, data_emissao: '2024-12-03', veiculo_placa: 'ABC-1D23',
			possui_reboque: '0', tipo_emitente: '1', tipo_transporte: '1',
		}]);
		await expect(consulta.paraEdicao(40, { filialLiberada: liberada })).resolves.toMatchObject({ emitente: '1', ciots: [] });
	});

	test('problemas da tela e do banco voltam juntos (422) e nada é gravado', async () => {
		quando(/FROM dp_principal.transacoes WHERE FILIAL/, [{ codigo: 6, tipo: 'V', ativa: 'S', series: '21' }]);
		await expect(gravacao.salvar(corpo({ rntrc: '1' }), { req: {}, filialLiberada: liberada })).rejects.toMatchObject({
			status: 422, detalhes: { erros: ['O RNTRC deve ter 8 dígitos.', 'A transação escolhida não é de MDF-e (conhecimento) desta empresa ou está inativa.'] },
		});
		expect(sqls('inserir')).toEqual([]);
	});

	test('empresa não liberada ao usuário: 422 sem gravar', async () => {
		await expect(gravacao.salvar(corpo({ filial: 2 }), { req: {}, filialLiberada: liberada })).rejects.toMatchObject({
			status: 422, detalhes: { erros: ['A empresa 2 não está ativa ou não está liberada para você.'] },
		});
		expect(sqls('inserir')).toEqual([]);
	});

	test('transação não liberada ao vendedor (transacoes_vendedor)', async () => {
		transacoes.liberadasAoVendedor.mockResolvedValue([5]);
		await expect(gravacao.salvar(corpo(), { req: {}, filialLiberada: liberada })).rejects.toMatchObject({
			status: 422, detalhes: { erros: ['A transação escolhida não está liberada para você.'] },
		});
	});

	test('série de número informado: exige o número e não aceita número já usado (409)', async () => {
		quando(/FROM dp_principal.series WHERE CODIGO = :serie FOR UPDATE/, [{ num_auto: '3', ult: 10 }]);
		await expect(gravacao.salvar(corpo(), { req: {}, filialLiberada: liberada })).rejects.toMatchObject({ status: 422 });
		quando(/FROM dp_principal.cad_mdfe WHERE serie = :serie AND numero_mdfe = :numero/, [{ codigo: 1 }]);
		await expect(gravacao.salvar(corpo({ numero: 7 }), { req: {}, filialLiberada: liberada })).rejects.toMatchObject({ status: 409, message: 'Já existe o MDF-e nº 7 nesta série.' });
	});

	test('alteração: só não transmitido/rejeitado sem protocolo; empresa e série não mudam; filhas regravadas', async () => {
		quando(/FROM dp_principal.cad_mdfe\s+WHERE codigo = :codigo FOR UPDATE/, [{ codigo: 40, filial: 1, serie: 21, numero_mdfe: 90, transacao: 6, situacao_mdfe: 'A', protocolo_mdfe: 1 }]);
		await expect(gravacao.salvar(corpo(), { req: {}, filialLiberada: liberada, id: 40 })).rejects.toMatchObject({ status: 409 });

		quando(/FROM dp_principal.cad_mdfe\s+WHERE codigo = :codigo FOR UPDATE/, [{ codigo: 40, filial: 1, serie: 21, numero_mdfe: 90, transacao: 6, situacao_mdfe: 'R', protocolo_mdfe: 0 }]);
		const r = await gravacao.salvar(corpo({ filial: 1, serie: 99, numero: 5 }), { req: {}, filialLiberada: liberada, id: 40 });
		expect(r).toMatchObject({ codigoReal: 40, numero: 90, incluido: false });
		const update = comandos.find((x) => /UPDATE dp_principal.cad_mdfe SET/.test(x.sql));
		expect(update.repl).toMatchObject({ serie: 21, numero_mdfe: 90, codigo_mdfe: 40 });
		expect(sqls('executar').filter((s) => s.startsWith('DELETE')).map((s) => s.replace(/ WHERE.*/, ''))).toEqual([
			'DELETE FROM dp_principal.cad_mdfe_condutor', 'DELETE FROM dp_principal.cad_mdfe_ciot', 'DELETE FROM dp_principal.cad_mdfe_xml',
			'DELETE FROM dp_principal.cad_mdfe_trajeto', 'DELETE FROM dp_principal.cad_mdfe_mun_descarga', 'DELETE FROM dp_principal.mdfe_seguros',
		]);
		expect(sqls('executar').some((s) => /series SET ULT_NF/.test(s))).toBe(false);
	});

	test('MDF-e de empresa não liberada: 404 ao alterar', async () => {
		quando(/FROM dp_principal.cad_mdfe\s+WHERE codigo = :codigo FOR UPDATE/, [{ codigo: 41, filial: 2, situacao_mdfe: 'N', protocolo_mdfe: 0 }]);
		await expect(gravacao.salvar(corpo(), { req: {}, filialLiberada: liberada, id: 41 })).rejects.toMatchObject({ status: 404 });
	});
});

describe('controller', () => {
	beforeEach(prepararBanco);
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = jest.fn((s) => { res.statusCode = s; return res; });
		res.json = jest.fn((c) => { res.corpo = c; return res; });
		return res;
	};

	test('sem a 033.01: 403 com o caminho, sem gravar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.create({ userId: 3, body: corpo() }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '033.01', message: expect.stringMatching(/033 - Gerenciador de faturamentos/) });
		expect(sqls('inserir')).toEqual([]);
	});

	test('inclusão: 201 e log de auditoria "I" do MDF-e', async () => {
		quando(/FROM dp_principal.cad_mdfe m LEFT JOIN dp_principal.series/, [{
			codigo: 555, filial: 1, serie: 21, serie_nome: 'MD', serie_numero: '1', numero_mdfe: 2819, transacao: 6, transacao_nome: 'MDF-E',
			situacao_mdfe: 'N', protocolo_mdfe: 0, data_emissao: '2026-12-03', veiculo_placa: 'ABC-1D23', possui_reboque: '0', tipo_emitente: '2',
		}]);
		const res = resposta();
		await controller.create({ userId: 3, body: corpo() }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ codigo: 555, numero: 2819 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_mdfe', acao: 'I', registroId: 555 }));
	});

	test('422 da gravação chega à tela com a lista em erros', async () => {
		const res = resposta();
		await controller.create({ userId: 3, body: corpo({ veiculo: {} }) }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Informe a placa do veículo (ABC1234 ou ABC1D23).']));
	});

	test('dados de empresa não liberada: 404', async () => {
		const res = resposta();
		await controller.empresa({ userId: 3, params: { filial: '2' }, query: {} }, res);
		expect(res.statusCode).toBe(404);
	});
});
