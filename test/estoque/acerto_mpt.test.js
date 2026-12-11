/*
 * Acertos MPT (Compras > Estoque > Acertos MPT, controllers/compra/acerto_mpt.js), sem banco:
 *   - Novo acerto: permissão 324.02 (403 sem gravar), 422 com a lista de todos os problemas (cliente inexistente, data
 *     futura, histórico, quantidade, unidade não fracionável, produto repetido), ITEM sequencial a partir do maior dos
 *     acertos do cliente (CHAVE_MVTO 0), custo médio × índice, avisos (saldo negativo, sem "Movimenta M.P.T.") e auditoria;
 *   - "Acertar também o estoque": 049.02 exigida, produto com lote recusado, acerto de estoque na mesma transação;
 *   - Estorno: 403, movimento de nota (409), já estornado (409), estorno de um estorno (409), motivo (422), sentido oposto;
 *   - Leitura e listagem: 404 fora das empresas liberadas, condição de empresa só nos movimentos de nota, filtro avançado
 *     inválido (422).
 * Rodar: npx jest test/estoque/acerto_mpt
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/estoque/acerto', () => ({
	gravar: jest.fn(async (linhas) => linhas.map((l, i) => ({ item: 70 + i, avisos: [] }))),
	historicoGravado: (t, es) => `${t} ${es === 'S' ? 'SAÍDA' : 'ENTRADA'}`,
}));
jest.mock('../../services/estoque/balanco', () => ({ bloqueio: jest.fn(async () => null) }));
jest.mock('../../controllers/compra/acerto_estoque', () => {
	class ErroAcerto extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
	return {
		compartilhado: {
			ErroAcerto, ROTULOS: {}, CAMINHO_PERMISSAO: 'Estoque &gt; 049 - Acertos de estoque',
			setorDoAcerto: jest.fn(async (req, s) => {
				if (!Number(s)) throw new ErroAcerto(422, 'Escolha o setor do acerto.');
				return { codigo: Number(s), nome: 'Depósito', filial: 1 };
			}),
			indiceSistema: jest.fn(async () => 2),
		},
	};
});

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const acerto = require('../../services/estoque/acerto');
const acertoEstoque = require('../../controllers/compra/acerto_estoque');
const controller = require('../../controllers/compra/acerto_mpt');

/* ------------------------------------------------------------------ banco falso */

const PRODUTOS = {
	10: { codigo: 10, descricao: 'Furadeira de impacto', ativo: 'S', mov_saldo: 'S', controla_lote: 'N', referencia: null, marca: 1, grupo: 1, custo_medio: 100, ult_custo: 110, indexado: 'N' },
	20: { codigo: 20, descricao: 'Cimento 50 kg', ativo: 'S', mov_saldo: 'N', controla_lote: 'N', referencia: null, marca: 1, grupo: 2, custo_medio: 30, ult_custo: 31, indexado: 'S' },
	30: { codigo: 30, descricao: 'Tinta com lote', ativo: 'S', mov_saldo: 'S', controla_lote: 'S', referencia: null, marca: 2, grupo: 3, custo_medio: 50, ult_custo: 50, indexado: 'N' },
};
const UNIDADES = {
	10: { PRODUTO: 10, ITEM: 1, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1, FRACIONAVEL: 'N', PADR_ENT: 'S', PADR_SAI: 'S' },
	20: { PRODUTO: 20, ITEM: 1, SIGLA: 'KG', FATOR_QTDE: 1, FATOR_VAL: 1, FRACIONAVEL: 'S', PADR_ENT: 'S', PADR_SAI: 'S' },
	30: { PRODUTO: 30, ITEM: 1, SIGLA: 'GL', FATOR_QTDE: 1, FATOR_VAL: 1, FRACIONAVEL: 'S', PADR_ENT: 'S', PADR_SAI: 'S' },
};

let estado;
function preparar({ maxItem = 4, saldos = {}, movimento = null, estornoExistente = null, terceiro = true } = {}) {
	estado = { inseridos: [], consultas: [], proximoCodigo: 500 };
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		const r = opcoes.replacements || {};
		estado.consultas.push(s);
		if (/FROM `teste_publico`\.cad_clie WHERE CODIGO/.test(s) || /FROM `teste_publico`\.cad_forn WHERE CODIGO/.test(s)) {
			return terceiro && Number(r.codigo) === 7 ? [{ codigo: 7, nome: 'Cliente Fictício Ltda', documento: null }] : [];
		}
		if (/DECIMAL_PROD_QTDE d FROM/.test(s)) return [{ d: 3 }];
		if (/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN/.test(s)) return r.lista.map((c) => PRODUTOS[c]).filter(Boolean);
		if (/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/.test(s)) return r.ids.map((c) => UNIDADES[c]).filter(Boolean).map((u) => ({ CODIGO: u.PRODUTO * 10, DESCRICAO: '', ...u }));
		if (/SUM\(IF\(ENT_SAI = 'E', QUANTIDADE, -QUANTIDADE\)\) saldo FROM/.test(s)) return Object.entries(saldos).map(([produto, saldo]) => ({ produto, saldo }));
		if (/IFNULL\(MAX\(ITEM\), 0\) n FROM `teste_principal`\.mvto_saldos/.test(s)) return [{ n: maxItem }];
		if (/^INSERT INTO `teste_principal`\.mvto_saldos/.test(s.trim())) {
			estado.inseridos.push({ ...r });
			return [estado.proximoCodigo++, 1];
		}
		if (/WHERE m\.CODIGO = :codigo/.test(s)) return movimento ? [movimento] : [];
		if (/FROM `teste_principal`\.mvto_saldos WHERE CODIGO = :codigo FOR UPDATE/.test(s)) return [{ CODIGO: r.codigo }];
		if (/HISTORICO LIKE :prefixo/.test(s)) return estornoExistente ? [{ CODIGO: estornoExistente }] : [];
		if (/SELECT COUNT\(\*\) total/.test(s)) return [{ total: 0 }];
		if (/^SELECT m\.CODIGO codigo/.test(s.trim())) return [];
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	principal.transaction.mockImplementation(async (fn) => fn({ id: 'transacao' }));
}

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const corpoValido = (extra = {}) => ({ cli_for: 'C', cod_cli_for: 7, historico: 'Conferência do R.M.A.', itens: [{ produto: 10, ent_sai: 'E', quantidade: 2 }], ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
	preparar();
});

/* ------------------------------------------------------------------ novo acerto */

describe('novo acerto MPT', () => {
	test('sem a permissão 324.02: 403 com o caminho, nada gravado nem auditado', async () => {
		negar('324.02');
		const res = await pedir(controller.criar, { body: corpoValido() });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/324 - Acertos de saldos\/R\.M\.A\..*324\.02 - Novo/);
		expect(estado.inseridos).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 lista todos os problemas do cabeçalho de uma vez', async () => {
		const res = await pedir(controller.criar, { body: { cli_for: 'C', cod_cli_for: 999, data: '2999-01-01', historico: '  ', itens: [] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas).toEqual(expect.arrayContaining([
			'O cliente 999 não existe.', 'A data do acerto não pode ser futura.', 'Informe o histórico do acerto (o motivo).',
			'Informe ao menos um produto com quantidade maior que zero.',
		]));
		expect(estado.inseridos).toHaveLength(0);
	});

	test('422 nas linhas: quantidade zero, unidade não fracionável e produto repetido', async () => {
		const res = await pedir(controller.criar, { body: corpoValido({ itens: [
			{ produto: 10, ent_sai: 'E', quantidade: 1.5 },
			{ produto: 20, ent_sai: 'S', quantidade: 0 },
			{ produto: 10, ent_sai: 'E', quantidade: 1 },
			{ produto: 99, ent_sai: 'E', quantidade: 1 },
		] }) });
		expect(res.statusCode).toBe(422);
		const texto = res.corpo.problemas.join(' | ');
		expect(texto).toMatch(/Linha 1 \(10 - Furadeira de impacto\): a quantidade deve ser um número inteiro/);
		expect(texto).toMatch(/Linha 2 \(20 - Cimento 50 kg\): a quantidade deve ser maior que zero/);
		expect(texto).toMatch(/Linha 3 .*repetido/);
		expect(texto).toMatch(/Linha 4: escolha um produto existente/);
		expect(estado.inseridos).toHaveLength(0);
	});

	test('grava um movimento por linha, com ITEM sequencial, CHAVE_MVTO 0, unidade base e custo × índice', async () => {
		preparar({ maxItem: 4, saldos: { 20: 1 } });
		const res = await pedir(controller.criar, { body: corpoValido({ itens: [{ produto: 10, ent_sai: 'E', quantidade: 2 }, { produto: 20, ent_sai: 'S', quantidade: 2.5 }] }) });
		expect(res.statusCode).toBe(201);
		expect(estado.inseridos.map((i) => [i.item, i.produto, i.ent_sai, i.quantidade, i.unidade, i.custo, i.codigo, i.tipo])).toEqual([
			[5, 10, 'E', 2, 'UN', 100, 7, 'C'],
			[6, 20, 'S', 2.5, 'KG', 60, 7, 'C'],
		]);
		expect(estado.consultas.some((s) => /INSERT INTO .*VALUES \(:codigo, :tipo, :produto, :ent_sai, :custo, :quantidade, :unidade, :fator_val, :fator_qtde, 0,/.test(s))).toBe(true);
		expect(res.corpo.acertos.map((a) => a.codigo)).toEqual([500, 501]);
		expect(res.corpo.avisos.join(' ')).toMatch(/20 - Cimento 50 kg: o saldo MPT do cliente ficou negativo \(-1\.5\)/);
		expect(res.corpo.avisos.join(' ')).toMatch(/não tem "Movimenta M\.P\.T\." marcado/);
		expect(acerto.gravar).not.toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mvto_saldos', acao: 'I', registroId: 500, entidade: 'Acerto MPT' }));
	});

	test('acertar o estoque sem a 049.02: 403 e nada gravado', async () => {
		negar('049.02');
		const res = await pedir(controller.criar, { body: corpoValido({ acertar_estoque: true, setor: 2 }) });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/049\.02/);
		expect(estado.inseridos).toHaveLength(0);
	});

	test('acertar o estoque: sem setor e produto com lote vão no 422', async () => {
		const semSetor = await pedir(controller.criar, { body: corpoValido({ acertar_estoque: true }) });
		expect(semSetor.statusCode).toBe(422);
		expect(semSetor.corpo.problemas).toContain('Escolha o setor do acerto.');
		const comLote = await pedir(controller.criar, { body: corpoValido({ acertar_estoque: true, setor: 2, itens: [{ produto: 30, ent_sai: 'S', quantidade: 1 }] }) });
		expect(comLote.statusCode).toBe(422);
		expect(comLote.corpo.message).toMatch(/controla lote\/série.*Acertos de estoque/);
		expect(estado.inseridos).toHaveLength(0);
	});

	test('acertar o estoque: acerto de estoque no mesmo sentido, na mesma transação, e auditado', async () => {
		const res = await pedir(controller.criar, { body: corpoValido({ acertar_estoque: true, setor: 2, itens: [{ produto: 10, ent_sai: 'S', quantidade: 3 }] }) });
		expect(res.statusCode).toBe(201);
		expect(acertoEstoque.compartilhado.setorDoAcerto).toHaveBeenCalledWith(expect.anything(), 2);
		const [linhas, opcoes] = acerto.gravar.mock.calls[0];
		expect(opcoes).toEqual(expect.objectContaining({ transaction: { id: 'transacao' }, setor: 2, usuario: 3 }));
		expect(linhas[0]).toEqual(expect.objectContaining({ produto: 10, entSai: 'S', quantidade: 3, historico: 'Conferência do R.M.A. - MPT cliente 7 - Cliente Fictício Ltda SAÍDA' }));
		expect(res.corpo.acertos_estoque).toEqual([70]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ace_hist', acao: 'I', registroId: 70 }));
	});
});

/* ------------------------------------------------------------------ estorno */

const movimento = (extra = {}) => ({
	codigo: 40, cli_for: 'C', cod_cli_for: 7, nota_codigo: 0, nota: null, produto: 10, produto_descricao: 'Furadeira de impacto', ent_sai: 'E', quantidade: 2,
	quantidade_base: 2, unidade: 'UN', fator: 1, fator_val: 1, custo_medio: 100, situacao: 'normal', estorno_de: null, estornado_por: null, ...extra,
});

describe('estorno do acerto MPT', () => {
	test('sem a permissão 324.02: 403 e nada gravado', async () => {
		negar('324.02');
		preparar({ movimento: movimento() });
		const res = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'erro' } });
		expect(res.statusCode).toBe(403);
		expect(estado.inseridos).toHaveLength(0);
	});

	test('fora das empresas liberadas (ou inexistente): 404', async () => {
		preparar({ movimento: null });
		const res = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'erro' } });
		expect(res.statusCode).toBe(404);
	});

	test('movimento de nota, já estornado ou estorno de outro: 409', async () => {
		preparar({ movimento: movimento({ nota_codigo: 3100, nota: 80207 }) });
		expect((await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'x' } })).corpo.message).toMatch(/nota 80207/);
		preparar({ movimento: movimento({ estornado_por: 41 }) });
		const ja = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'x' } });
		expect([ja.statusCode, ja.corpo.message]).toEqual([409, 'O acerto 40 já foi estornado pelo acerto 41.']);
		preparar({ movimento: movimento({ estorno_de: 39 }) });
		expect((await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'x' } })).statusCode).toBe(409);
		preparar({ movimento: movimento(), estornoExistente: 45 });
		const corrida = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'x' } });
		expect([corrida.statusCode, corrida.corpo.message]).toEqual([409, 'O acerto 40 já foi estornado pelo acerto 45.']);
		expect(estado.inseridos).toHaveLength(0);
	});

	test('sem motivo: 422', async () => {
		preparar({ movimento: movimento() });
		const res = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: ' ' } });
		expect(res.statusCode).toBe(422);
	});

	test('grava o sentido oposto com a mesma quantidade e custo, e audita os dois', async () => {
		preparar({ movimento: movimento(), maxItem: 8 });
		const res = await pedir(controller.estornar, { params: { codigo: 40 }, body: { motivo: 'Lançado no cliente errado' } });
		expect(res.statusCode).toBe(201);
		expect(estado.inseridos[0]).toEqual(expect.objectContaining({ ent_sai: 'S', quantidade: 2, custo: 100, item: 9, historico: 'Estorno do acerto 40: Lançado no cliente errado' }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mvto_saldos', acao: 'I', registroId: 500 }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mvto_saldos', acao: 'A', registroId: 40 }));
	});
});

/* ------------------------------------------------------------------ leitura e listagem */

describe('leitura e listagem', () => {
	test('sem a 324.01: 403 na listagem', async () => {
		negar('324.01');
		expect((await pedir(controller.index, { query: { cli_for: 'C' } })).statusCode).toBe(403);
	});

	test('empresas liberadas valem só para os movimentos de nota (acerto manual não tem empresa)', async () => {
		filiais.condicao.mockImplementation(async () => ' AND nf.FILIAL IN (1)');
		await pedir(controller.index, { query: { cli_for: 'C' } });
		expect(estado.consultas.some((s) => s.includes('AND (m.CHAVE_MVTO = 0 OR (nf.CODIGO IS NOT NULL AND nf.FILIAL IN (1)))'))).toBe(true);
		expect(estado.consultas.some((s) => s.includes('m.CLI_FOR = :tipo'))).toBe(true);
	});

	test('movimento de empresa não liberada: 404 na leitura', async () => {
		preparar({ movimento: null });
		expect((await pedir(controller.detalhe, { params: { codigo: 40 } })).statusCode).toBe(404);
	});

	test('filtro avançado inválido: 422', async () => {
		const res = await pedir(controller.index, { query: { avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' } });
		expect(res.statusCode).toBe(422);
	});
});
