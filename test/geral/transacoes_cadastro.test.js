/*
 * Cadastro completo de transações (controllers/geral/transacoes.js + utils/transacao_regras.js), sem banco:
 * 403 sem permissão, 422 (tipo inválido, nome repetido, série 1 vazia, vínculo inexistente, faturar automático sem
 * plano de contas, permuta sem transação de venda), gravação só das colunas do catálogo que mudaram (as não editáveis
 * ficam intactas), cadastro em branco, auditoria com os rótulos da tela e as regras por tipo do desktop.
 * Rodar: npx jest test/geral/transacoes_cadastro.test.js
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn('trx')),
	query: jest.fn(async () => []),
	escape: (v) => `'${String(v).replace(/'/g, "''")}'`,
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0) }));
jest.mock('../../models/auxiliares/transacao_vendedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/geral/series', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/geral/regra_cfop', () => ({ findOne: jest.fn() }));
jest.mock('../../models/financeiro/plano_financeiro', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/setor', () => ({ findOne: jest.fn() }));
jest.mock('../../models/financeiro/centro_custo', () => ({ findOne: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async () => ''),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const principal = require('../../databases/sq_principal');
const Transacao = require('../../models/geral/transacoes');
const controller = require('../../controllers/geral/transacoes');
const regras = require('../../utils/transacao_regras');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};

// Linha gravada: venda da filial 1, com colunas que o SAX Web não edita (relatório, impressora, cortesia)
function linhaVenda(extra = {}) {
	return {
		...regras.novo(), ID: 7, FILIAL: 1, CODIGO: 12, NOME: 'Venda de mercadoria', NATUREZA: 'Venda', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C',
		SERIE1: 1, CENTRO_CUSTO: 3, CUSTO: 'N', ALT_ULT_CUSTO: 'N', ATUAL_CUSTO: 'M', BLOQ_PROD: 'N',
		CUSTO_SUBTRAIR_COFINS: 'N', CUSTO_SUBTRAIR_PIS: 'N', CUSTO_SUBTRAIR_ICMS: 'N', CUSTO_SOMAR_ICMS_RECOLHIDO: 'N', CUSTO_SOMAR_ICMS_ST: 'N',
		CUSTO_SOMAR_IPI: 'N', CUSTO_SOMAR_OUTRAS_DESPESAS: 'N', CUSTO_SOMAR_FRETE: 'N', CUSTO_SOMAR_SEGURO: 'N', CUSTO_SOMAR_DIFAL: 'N',
		ID_RELATORIO_COBRANCA: 55, IMPRESSORA_PADRAO_AUTOMATICO: 'HP', COMIS_CORTESIA_PROD: 'S', TERM_CAIXA: 'S',
		...extra,
	};
}

let linha;
let existe; // resposta das consultas de vínculo (COUNT)
let nomeRepetido;
function banco() {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/^SELECT \* FROM transacoes WHERE ID/.test(sql)) return [linha];
		if (/REGIME_TRIBUT/.test(sql)) return [{ regime: 'N' }];
		if (/FATURAR_AUTOMATICO valor FROM parametros/.test(sql)) return [{ valor: 'N' }];
		if (/LOWER\(TRIM\(NOME\)\)/.test(sql)) return nomeRepetido ? [{ codigo: 4 }] : [];
		if (/NUM_AUTO/.test(sql)) return [{ num: '0' }];
		if (/MAX\(CODIGO\)/.test(sql)) return [{ proximo: 31 }];
		if (/^INSERT INTO transacoes \(/.test(sql.trim())) return [99, 1];
		if (/COUNT\(\*\) qtd/.test(sql)) return [{ qtd: existe(sql, opcoes.replacements || {}) ? 1 : 0 }];
		return [];
	});
}
const updates = () => principal.query.mock.calls.filter(([sql]) => /^UPDATE transacoes SET/.test(sql));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	linha = linhaVenda();
	existe = () => true;
	nomeRepetido = false;
	Transacao.findOne.mockImplementation(async () => ({ id: linha.ID, filial: linha.FILIAL, codigo: linha.CODIGO, nome: linha.NOME }));
	banco();
});

describe('Permissões', () => {
	test('alterar sem 035.03 e cadastrar sem 035.02: 403 com o caminho e nada gravado', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		let res = await pedir(controller.update, { params: { id: 7 }, body: { nome: 'X' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/035 - Transações/);
		res = await pedir(controller.create, { body: { filial: 1, nome: 'X' } });
		expect(res.statusCode).toBe(403);
		expect(updates()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('Validação (422)', () => {
	test('tipo inválido', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { tipo: 'X' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Tipo: valor inválido');
	});

	test('nome repetido na empresa (sem diferenciar maiúsculas)', async () => {
		nomeRepetido = true;
		const res = await pedir(controller.update, { params: { id: 7 }, body: { nome: 'VENDA BALCÃO' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/Já existe a transação 4/);
		const consulta = principal.query.mock.calls.find(([sql]) => /LOWER\(TRIM\(NOME\)\)/.test(sql));
		expect(consulta[1].replacements).toMatchObject({ filial: 1, nome: 'VENDA BALCÃO', id: 7 });
	});

	test('série 1 vazia', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { serie1: 0 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Informe a série 1');
	});

	test('vínculo inexistente: lista cada um com o código', async () => {
		existe = (sql) => !/tab_precos|regras_cfop/.test(sql);
		const res = await pedir(controller.update, { params: { id: 7 }, body: { tab_precos: 8, cfop02: 77 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([expect.stringMatching(/Tabela de preços.*8/), expect.stringMatching(/Regra de CFOP 2.*77/)]));
		expect(updates()).toHaveLength(0);
	});

	test('regra de CFOP conferida com a entrada/saída da transação', async () => {
		await pedir(controller.update, { params: { id: 7 }, body: { cfop01: 5 } });
		const consulta = principal.query.mock.calls.find(([sql]) => /regras_cfop/.test(sql));
		expect(consulta[1].replacements).toMatchObject({ v: 5, entSai: 'S' });
	});

	test('faturar automático sem plano de contas', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { faturar_automatico: 'S', centro_custo: 0 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/plano de contas/);
	});

	test('S/N e listas fora dos valores do desktop', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { gerar_bi: 'X', calculo_guia_gnre: 'ISS' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Gerar dados para o B.I.: informe S ou N', 'Calcular a guia GNRE: valor inválido']);
	});

	test('permuta sem a transação de venda', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { tipo: 'P' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Informe a transação de venda da permuta');
	});
});

describe('Gravação', () => {
	test('grava só as colunas do catálogo que mudaram; as não editáveis ficam intactas', async () => {
		const res = await pedir(controller.update, {
			params: { id: 7 },
			body: { natureza: 'Venda de mercadoria adquirida', gerar_bi: 'S', id_relatorio_cobranca: 1, impressora_padrao_automatico: 'X', comis_cortesia_prod: 'N', term_caixa: 'N' },
		});
		expect(res.statusCode).toBe(200);
		const [sql, opcoes] = updates()[0];
		expect(sql).toBe('UPDATE transacoes SET `NATUREZA` = :v0, `GERAR_BI` = :v1 WHERE ID = :id');
		expect(opcoes.replacements).toEqual({ v0: 'Venda de mercadoria adquirida', v1: 'S', id: 7 });
		expect(sql).not.toMatch(/ID_RELATORIO_COBRANCA|IMPRESSORA|COMIS_CORTESIA|TERM_CAIXA/);
	});

	test('auditoria com os rótulos da tela e os valores por extenso', async () => {
		await pedir(controller.update, { params: { id: 7 }, body: { calculo_guia_gnre: 'DIFAL' } });
		const [, dados] = auditoria.registrar.mock.calls[0];
		expect(dados).toMatchObject({ tabela: 'transacoes', acao: 'A', registroId: 7 });
		expect(dados.rotulos.calculo_guia_gnre).toBe('Calcular a guia GNRE');
		expect(dados.antes.calculo_guia_gnre).toBe('ICMS');
	});

	test('sem nada mudado não grava nem audita', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { nome: 'Venda de mercadoria' } });
		expect(res.corpo.alteradas).toBe(0);
		expect(updates()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('cadastro em branco: código seguinte da empresa, padrões do desktop e relatório de cobrança 0', async () => {
		linha = linhaVenda({ ID: 99 });
		const res = await pedir(controller.create, { body: { filial: 1, nome: 'Venda balcão', natureza: 'Venda', tipo: 'V', serie1: 1 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ id: 99, codigo: 31, filial: 1 });
		const [sql, opcoes] = principal.query.mock.calls.find(([s]) => /^INSERT INTO transacoes \(/.test(s.trim()));
		expect(sql).toMatch(/`FILIAL`, `CODIGO`, `ID_RELATORIO_COBRANCA`/);
		const valores = Object.values(opcoes.replacements);
		expect(valores.slice(0, 3)).toEqual([1, 31, 0]);
		expect(opcoes.transaction).toBe('trx');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'I', registroId: 99 }));
	});

	test('cadastro em branco de empresa não liberada: 422', async () => {
		const res = await pedir(controller.create, { body: { filial: 2, nome: 'X', natureza: 'X', tipo: 'V', serie1: 1 } });
		expect(res.statusCode).toBe(422);
	});
});

describe('Regras por tipo (utils/transacao_regras.js)', () => {
	const base = () => ({ ...regras.novo(), NOME: 'T', NATUREZA: 'T', SERIE1: 1 });
	const montar = (corpo, contexto = { regime: 'N' }, anterior = base()) => regras.montar(anterior, corpo, contexto);

	test('compra: entrada de fornecedor, sem referenciar; custos livres', () => {
		const { registro } = montar({ tipo: 'C', ent_sai: 'S', cli_for: 'C', referenciar: 'S', custo: 'P', bloq_prod: 'N', custo_somar_frete: 'N' });
		expect(registro).toMatchObject({ ENT_SAI: 'E', CLI_FOR: 'F', REFERENCIAR: 'N', CUSTO: 'P', BLOQ_PROD: 'N', CUSTO_SOMAR_FRETE: 'N' });
	});

	test('fora da compra: custos zerados como o desktop', () => {
		const { registro } = montar({ tipo: 'V', custo: 'E', alt_ult_custo: 'S' });
		expect(registro).toMatchObject({ CUSTO: 'N', ALT_ULT_CUSTO: 'N', ATUAL_CUSTO: 'M', BLOQ_PROD: 'N', CUSTO_SOMAR_FRETE: 'N' });
	});

	test('recálculo automático sem encargos marca só outras despesas, frete e seguro; ICMS e DIFAL pelo regime', () => {
		let { registro } = montar({ tipo: 'C', custo: 'A' });
		expect(registro.CUSTO_SOMAR_FRETE).toBe('S');
		expect(registro.CUSTO_SUBTRAIR_PIS).toBe('N');
		({ registro } = montar({ tipo: 'C', custo: 'E' }, { regime: 'S' }));
		expect(registro.CUSTO_SUBTRAIR_ICMS).toBe('N');
		expect(registro.CUSTO_SOMAR_DIFAL).toBe('S');
	});

	test('faturar automático: só complemento e venda, série 2 a 5 zeradas; parâmetro ligado força Sim', () => {
		let { registro } = montar({ tipo: 'V', faturar_automatico: 'S', centro_custo: 3, serie2: 2 });
		expect(registro).toMatchObject({ FATURAR_AUTOMATICO: 'S', SERIE2: 0 });
		({ registro } = montar({ tipo: 'O', faturar_automatico: 'S' }));
		expect(registro.FATURAR_AUTOMATICO).toBe('N');
		const { problemas } = montar({ tipo: 'L', centro_custo: 0 }, { regime: 'N', faturarAutomatico: 'S' });
		expect(problemas).toContain('Com "Faturar automático", informe o plano de contas');
	});

	test('produtos: exige um tipo; sem produtos zera tipos, tabela e formato', () => {
		expect(montar({ produtos: 'S', tipos_prod: 'N'.repeat(12) }).problemas).toContain('Com "Aceita produtos", marque ao menos um tipo de produto');
		const { registro } = montar({ tipo: 'O', produtos: 'N', tab_precos: 4, decimal_prod_unit: '5' });
		expect(registro).toMatchObject({ TIPOS_PROD: 'N'.repeat(12), TAB_PRECOS: 0, DECIMAL_PROD_UNIT: 1 });
	});

	test('movimenta estoque só nos tipos aceitos', () => {
		const { registro } = montar({ tipos_prod: 'SN' + 'N'.repeat(10), mov_estoque: 'SS' + 'N'.repeat(10) });
		expect(registro.MOV_ESTOQUE).toBe('S' + 'N'.repeat(11));
	});

	test('referenciar: tributos sim e sem comissão; sem referenciar zera considerar origem e NFC-e', () => {
		let { registro } = montar({ tipo: 'D', ent_sai: 'E', referenciar: 'S', tribut: 'N', comissao: 'S' });
		expect(registro).toMatchObject({ TRIBUT: 'S', COMISSAO: 'N', EXIGIR_INDIC: 'N', PRODUTOS: 'S', GERA_FINANCEIRO: 'N', CLI_FOR: 'C' });
		({ registro } = montar({ tipo: 'O', referenciar: 'N', considerar_origem: 'S', referenciar_nfce: 'S' }));
		expect(registro).toMatchObject({ CONSIDERAR_ORIGEM: 'N', REFERENCIAR_NFCE: 'N' });
	});

	test('faturamento de entrada na empresa destino: só saída de transferência/venda e com os três campos', () => {
		expect(montar({ tipo: 'T', ent_sai: 'S', filial_destino: 2 }).problemas).toEqual(expect.arrayContaining([expect.stringMatching(/transação de entrada/), expect.stringMatching(/fornecedor/)]));
		const { registro } = montar({ tipo: 'C', filial_destino: 2, trans_destino: 3, fornec_origem: 4 });
		expect(registro).toMatchObject({ FILIAL_DESTINO: 0, TRANS_DESTINO: 0, FORNEC_ORIGEM: 0 });
	});

	test('sem o módulo Editora os campos de editora não mudam; tributos não calculados zeram ISS e crédito', () => {
		let { registro } = montar({ fatprodutos: 'CORTESIA' });
		expect(registro.FATPRODUTOS).toBe('TODOS');
		({ registro } = montar({ fatprodutos: 'CORTESIA' }, { regime: 'N', editora: true }));
		expect(registro.FATPRODUTOS).toBe('CORTESIA');
		({ registro } = montar({ tipo: 'O', tribut: 'N' }));
		expect(registro).toMatchObject({ EXIG_ISS: 'NI', CREDITAR_TRIBUTO: 'N' });
	});

	test('projeto sem vínculo grava NULL; CST da nota complementar só no complemento', () => {
		let { registro } = montar({ projeto_id: 0 });
		expect(registro.PROJETO_ID).toBeNull();
		({ registro } = montar({ cst_icms_st_nota_complemento: '10' }));
		expect(registro.CST_ICMS_ST_NOTA_COMPLEMENTO).toBe('101');
		({ registro } = montar({ tipo: 'L', cst_icms_st_nota_complemento: '10' }));
		expect(registro.CST_ICMS_ST_NOTA_COMPLEMENTO).toBe('10');
	});
});
