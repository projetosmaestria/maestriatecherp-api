/*
 * CFOP relacional e grupos de serviço aceitos do cadastro de transações (services/geral/transacao_relacoes.js, gravados
 * por controllers/geral/transacoes.js no mesmo POST/PUT), sem banco: 422 de cada validação, gravação junto com a
 * transação (mesma transação do banco, final de 3 dígitos, item renumerado), lista ausente não mexe, "Aceita serviços"
 * = N limpa os grupos, tipo Complemento não muda o CFOP relacional, excluir apaga os grupos, auditoria com os textos,
 * leitura com conflitos e relações sem regra, GET /transacoes/cfop_documento e os catálogos do filtro/colunas.
 * Rodar: npx jest test/geral/transacoes_relacoes.test.js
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
const filtros = require('../../controllers/geral/transacoes_filtros');
const relacoes = require('../../services/geral/transacao_relacoes');
const regras = require('../../utils/transacao_regras');
const { compilar } = require('../../utils/filtro_avancado');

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

// Compra da filial 1 (código 12) com as regras 539 (1.102) e 540 (1.556), que aceita serviços
// (já com as regras do tipo aplicadas, para um PUT sem mudança não alterar colunas)
const linhaCompra = (extra = {}) => {
	const bruta = {
		...regras.novo(), ID: 7, FILIAL: 1, CODIGO: 12, NOME: 'Compra para revenda', NATUREZA: 'Compra', TIPO: 'C', ENT_SAI: 'E', CLI_FOR: 'F',
		SERIE1: 1, CFOP01: 539, CFOP02: 540, SERVICOS: 'S', ...extra,
	};
	return regras.montar(bruta, {}, { regime: 'N' }).registro;
};
const REGRAS = { 539: { codigo: 539, cfop: '102', ent_sai: 'E', descricao: 'Compra para comercialização' }, 540: { codigo: 540, cfop: '556', ent_sai: 'E', descricao: 'Compra de material de uso e consumo' } };
const FINAIS = { 101: 'Compra para industrialização', 102: 'Compra para comercialização', 403: 'Compra com ST', 556: 'Uso e consumo', 202: 'Devolução' };
const GRUPOS = { 3: 'Instalação', 8: 'Manutenção' };

let linha;
let banco; // estado simulado das duas tabelas
function simular() {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		const t = sql.trim();
		if (/^SELECT \* FROM transacoes WHERE ID/.test(t)) return [linha];
		if (/REGIME_TRIBUT/.test(t)) return [{ regime: 'N' }];
		if (/FATURAR_AUTOMATICO valor FROM parametros/.test(t)) return [{ valor: 'N' }];
		if (/LOWER\(TRIM\(NOME\)\)/.test(t)) return [];
		if (/MAX\(CODIGO\)/.test(t)) return [{ proximo: 31 }];
		if (/^INSERT INTO transacoes \(/.test(t)) return [99, 1];
		if (/regras_cfop WHERE CODIGO IN/.test(t)) return r.lista.filter((c) => REGRAS[c]).map((c) => REGRAS[c]);
		if (/regras_cfop WHERE CFOP IN/.test(t)) return r.lista.filter((s) => FINAIS[s]).map((s) => ({ sufixo: s, descricao: FINAIS[s] }));
		if (/cad_sgru WHERE CODIGO IN/.test(t)) return r.lista.filter((c) => GRUPOS[c]).map((c) => ({ codigo: c }));
		if (/SELECT DISTINCT CFOP_ORIGEM regra/.test(t)) return [...new Map(banco.relacoes.map((x) => [`${x.regra}:${x.cfop}`, x])).values()];
		if (/FROM transacoes_grupos_servico g/.test(t) && /^SELECT/.test(t)) return banco.grupos.map((g, i) => ({ codigo: g, item: i + 1, nome: GRUPOS[g] }));
		if (/^DELETE FROM relacao_cfop_transacao/.test(t)) { banco.relacoes = []; return []; }
		if (/^DELETE FROM transacoes_grupos_servico/.test(t)) { banco.grupos = []; return []; }
		if (/^INSERT INTO relacao_cfop_transacao/.test(t)) {
			Object.keys(r).filter((k) => /^o\d+$/.test(k)).forEach((k) => banco.relacoes.push({ regra: r[k], cfop: r[`d${k.slice(1)}`] }));
			return [];
		}
		if (/^INSERT INTO transacoes_grupos_servico/.test(t)) {
			Object.keys(r).filter((k) => /^g\d+$/.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).forEach((k) => banco.grupos.push(r[k]));
			return [];
		}
		if (/COUNT\(\*\) qtd/.test(t)) return [{ qtd: /cad_nf|cad_orca|cad_mdfe|ordens_fatur|config_pdv|prenota|faturamento_pedido|sped_fiscal/.test(t) ? 0 : 1 }];
		return [];
	});
}
const chamadas = (re) => principal.query.mock.calls.filter(([sql]) => re.test(sql.trim()));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	linha = linhaCompra();
	banco = { relacoes: [{ regra: 539, cfop: 102 }], grupos: [8] };
	Transacao.findOne.mockImplementation(async () => ({ id: linha.ID, filial: linha.FILIAL, codigo: linha.CODIGO, nome: linha.NOME, get: () => ({ id: linha.ID, filial: linha.FILIAL, codigo: linha.CODIGO, nome: linha.NOME, tipo: linha.TIPO, servicos: linha.SERVICOS }) }));
	simular();
});

describe('Validação (422 com a lista, nada gravado)', () => {
	const casos = [
		['regra que não é da transação', { relacoes_cfop: [{ regra: 77, cfop: '5102' }] }, /a regra 77 \(CFOP x\.102\) não é uma das regras de CFOP desta transação/],
		['relação sem regra (origem 0)', { relacoes_cfop: [{ regra: 0, cfop: '5102' }] }, /x\.102 está sem regra/],
		['final de CFOP que não existe nas regras de CFOP', { relacoes_cfop: [{ regra: 539, cfop: '5999' }] }, /não há regra de CFOP terminada em 999/],
		['um final em duas regras', { relacoes_cfop: [{ regra: 539, cfop: '5102' }, { regra: 540, cfop: '6102' }] }, /x\.102 está em mais de uma regra \(Regra 539 \(1\.102\) e Regra 540 \(1\.556\)\)/],
		['repetido na mesma regra', { relacoes_cfop: [{ regra: 539, cfop: '5102' }, { regra: 539, cfop: '6102' }] }, /x\.102 está repetido na regra 539/],
		['CFOP inválido', { relacoes_cfop: [{ regra: 539, cfop: 'abc' }] }, /"abc" não é um CFOP válido/],
		['lista que não é lista', { relacoes_cfop: 'x' }, /CFOP relacional: lista inválida/],
		['grupo inexistente', { grupos_servico: [3, 55] }, /Grupo de serviço 55 não encontrado/],
		['grupo repetido', { grupos_servico: [3, 3] }, /o grupo 3 está repetido/],
		['grupo com código inválido', { grupos_servico: ['x'] }, /Grupos de serviço: código inválido/],
	];
	test.each(casos)('%s', async (nome, corpo, mensagem) => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: corpo });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' | ')).toMatch(mensagem);
		expect(chamadas(/^(DELETE|INSERT)/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a regra conferida é a do registro já montado (regra trocada no mesmo PUT)', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { cfop02: 0, relacoes_cfop: [{ regra: 540, cfop: '5556' }] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join()).toMatch(/a regra 540/);
	});
});

describe('Gravação junto com a transação', () => {
	test('PUT grava o final de 3 dígitos e os grupos com o item 1..n, tudo na mesma transação do banco', async () => {
		const res = await pedir(controller.update, {
			params: { id: 7 },
			body: { relacoes_cfop: [{ regra: 539, cfop: '5.102' }, { regra: 539, cfop: '6101' }, { regra: 540, cfop: '556' }], grupos_servico: [8, 3] },
		});
		expect(res.statusCode).toBe(200);
		const [ins] = chamadas(/^INSERT INTO relacao_cfop_transacao/);
		expect(ins[1].replacements).toMatchObject({ filial: 1, codigo: 12, o0: 539, d0: 102, o1: 539, d1: 101, o2: 540, d2: 556 });
		expect(ins[1].transaction).toBe('trx');
		const [del] = chamadas(/^DELETE FROM relacao_cfop_transacao/);
		expect(del[1]).toMatchObject({ replacements: { filial: 1, codigo: 12 }, transaction: 'trx' });
		const [grp] = chamadas(/^INSERT INTO transacoes_grupos_servico/);
		expect(grp[0]).toMatch(/\(:filial, :codigo, 1, :g0\), \(:filial, :codigo, 2, :g1\)/);
		expect(grp[1].replacements).toMatchObject({ g0: 8, g1: 3 });
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(banco.grupos).toEqual([8, 3]);
	});

	test('lista ausente no corpo: CFOP relacional e grupos ficam como estão', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { natureza: 'Compra de mercadoria' } });
		expect(res.statusCode).toBe(200);
		expect(chamadas(/relacao_cfop_transacao|transacoes_grupos_servico/).filter(([sql]) => /^(DELETE|INSERT)/.test(sql.trim()))).toHaveLength(0);
		expect(banco).toEqual({ relacoes: [{ regra: 539, cfop: 102 }], grupos: [8] });
	});

	test('"Aceita serviços" = N limpa a lista de grupos (mesmo sem a lista no corpo)', async () => {
		const res = await pedir(controller.update, { params: { id: 7 }, body: { servicos: 'N' } });
		expect(res.statusCode).toBe(200);
		expect(chamadas(/^DELETE FROM transacoes_grupos_servico/)).toHaveLength(1);
		expect(chamadas(/^INSERT INTO transacoes_grupos_servico/)).toHaveLength(0);
		expect(banco.grupos).toEqual([]);
	});

	test('tipo Complemento: o CFOP relacional enviado é ignorado (como o desktop, que desabilita)', async () => {
		linha = linhaCompra({ TIPO: 'L', ENT_SAI: 'S', CLI_FOR: 'C', SERVICOS: 'N' });
		const res = await pedir(controller.update, { params: { id: 7 }, body: { relacoes_cfop: [{ regra: 77, cfop: 'x' }] } });
		expect(res.statusCode).toBe(200);
		expect(chamadas(/relacao_cfop_transacao/).filter(([sql]) => /^(DELETE|INSERT)/.test(sql.trim()))).toHaveLength(0);
	});

	test('lista vazia apaga todas as relações (inclusive repetidas e sem regra gravadas pelo desktop)', async () => {
		banco.relacoes = [{ regra: 0, cfop: 202 }, { regra: 539, cfop: 102 }, { regra: 539, cfop: 102 }];
		const res = await pedir(controller.update, { params: { id: 7 }, body: { relacoes_cfop: [] } });
		expect(res.statusCode).toBe(200);
		expect(chamadas(/^DELETE FROM relacao_cfop_transacao/)).toHaveLength(1);
		expect(chamadas(/^INSERT INTO relacao_cfop_transacao/)).toHaveLength(0);
	});

	test('POST em branco grava as listas com o código novo da transação', async () => {
		const res = await pedir(controller.create, {
			body: { filial: 1, nome: 'Compra nova', natureza: 'Compra', tipo: 'C', serie1: 1, cfop01: 539, servicos: 'S', relacoes_cfop: [{ regra: 539, cfop: '5102' }], grupos_servico: [3] },
		});
		expect(res.statusCode).toBe(200);
		const [ins] = chamadas(/^INSERT INTO relacao_cfop_transacao/);
		expect(ins[1].replacements).toMatchObject({ filial: 1, codigo: 31, o0: 539, d0: 102 });
		const [grp] = chamadas(/^INSERT INTO transacoes_grupos_servico/);
		expect(grp[1].replacements).toMatchObject({ filial: 1, codigo: 31, g0: 3 });
	});

	test('sem a permissão Alterar (035.03): 403 e nada gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '035.03');
		const res = await pedir(controller.update, { params: { id: 7 }, body: { grupos_servico: [3] } });
		expect(res.statusCode).toBe(403);
		expect(chamadas(/^(DELETE|INSERT)/)).toHaveLength(0);
	});
});

describe('Auditoria', () => {
	test('o histórico da transação mostra o CFOP relacional e os grupos (antes → depois)', async () => {
		await pedir(controller.update, { params: { id: 7 }, body: { relacoes_cfop: [{ regra: 539, cfop: '5101' }, { regra: 539, cfop: '5102' }, { regra: 539, cfop: '5403' }], grupos_servico: [3, 8] } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.rotulos).toMatchObject({ relacoes_cfop: 'CFOP relacional', grupos_servico: 'Grupos de serviço' });
		expect(log.antes).toMatchObject({ relacoes_cfop: 'Regra 539 (1.102): 102', grupos_servico: 'Manutenção' });
		expect(log.depois).toMatchObject({ relacoes_cfop: 'Regra 539 (1.102): 101, 102, 403', grupos_servico: 'Instalação, Manutenção' });
	});

	test('só as listas mudaram: registra a alteração mesmo sem coluna alterada', async () => {
		await pedir(controller.update, { params: { id: 7 }, body: { grupos_servico: [] } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar.mock.calls[0][1].depois.grupos_servico).toBe('');
	});

	test('nada mudou: não registra', async () => {
		await pedir(controller.update, { params: { id: 7 }, body: { grupos_servico: [8], relacoes_cfop: [{ regra: 539, cfop: '102' }] } });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('Excluir', () => {
	test('apaga também os grupos de serviço e o CFOP relacional, com os textos no histórico', async () => {
		const destroy = jest.fn(async () => {});
		Transacao.findAll.mockResolvedValue([{ id: 7, filial: 1, codigo: 12, nome: 'Compra', destroy }]);
		const res = await pedir(controller.delete, { params: { id: '7' } });
		expect(res.statusCode).toBe(200);
		const del = chamadas(/^DELETE FROM transacoes_grupos_servico/);
		expect(del).toHaveLength(1);
		expect(del[0][1]).toMatchObject({ replacements: { filial: 1, codigo: 12 }, transaction: 'trx' });
		expect(chamadas(/^DELETE FROM relacao_cfop_transacao/)).toHaveLength(1);
		expect(auditoria.registrar.mock.calls[0][1].antes).toMatchObject({ relacoes_cfop: 'Regra 539 (1.102): 102', grupos_servico: 'Manutenção' });
	});
});

describe('Leitura e CFOP do documento', () => {
	test('GET /transacoes/:id traz as relações com a descrição, os conflitos e as sem regra, e os grupos', async () => {
		banco.relacoes = [{ regra: 539, cfop: 102 }, { regra: 540, cfop: 102 }, { regra: 0, cfop: 202 }, { regra: 539, cfop: 102 }];
		const res = await pedir(controller.read, { params: { id: 7 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.relacoes_cfop).toEqual(expect.arrayContaining([
			{ regra: 539, cfop: '102', descricao: 'Compra para comercialização', sem_regra: false },
			{ regra: 0, cfop: '202', descricao: 'Devolução', sem_regra: true },
		]));
		expect(res.corpo.relacoes_cfop).toHaveLength(3);
		expect(res.corpo.conflitos_cfop).toEqual([{ cfop: '102', regras: [539, 540] }]);
		expect(res.corpo.grupos_servico).toEqual([{ codigo: 8, nome: 'Manutenção' }]);
	});

	test('GET /transacoes/cfop_documento: final de 3 dígitos e descrição; 422 e 404', async () => {
		let res = await pedir(controller.cfopDocumento, { query: { cfop: '6.102' } });
		expect(res.corpo).toEqual({ sufixo: '102', descricao: 'Compra para comercialização' });
		res = await pedir(controller.cfopDocumento, { query: { cfop: 'abc' } });
		expect(res.statusCode).toBe(422);
		res = await pedir(controller.cfopDocumento, { query: { cfop: '5999' } });
		expect(res.statusCode).toBe(404);
	});

	test('sufixoDe aceita 4 dígitos com ou sem ponto e os 3 finais', () => {
		expect(relacoes.sufixoDe('5102')).toBe('102');
		expect(relacoes.sufixoDe('5.102')).toBe('102');
		expect(relacoes.sufixoDe('102')).toBe('102');
		expect(relacoes.sufixoDe('8102')).toBeNull();
		expect(relacoes.sufixoDe('51020')).toBeNull();
		expect(relacoes.sufixoDe('')).toBeNull();
	});
});

describe('Filtro avançado e colunas', () => {
	test('campos novos compilam com EXISTS e a coluna de grupos existe', () => {
		const campos = filtros.campos();
		const def = { op: 'E', itens: [
			{ campo: 'cfop_relacionado', operador: 'em', valor: ['102'] },
			{ campo: 'grupo_servico', operador: 'vazio' },
			{ campo: 'tem_cfop_relacional', operador: 'sim' },
		] };
		const { sql, repl } = compilar(def, campos);
		expect(sql).toMatch(/EXISTS \(SELECT 1 FROM teste_principal\.relacao_cfop_transacao r WHERE .* AND r\.CFOP_DESTINO IN \(:fa0\)\)/);
		expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM teste_principal\.transacoes_grupos_servico g/);
		expect(repl.fa0).toEqual([102]);
		expect(filtros.colunas().grupos_servico).toMatchObject({ rotulo: 'Grupos de serviço' });
		expect(filtros.colunas().relacoes_cfop).toBeDefined();
	});
});
