/*
 * Exportação dos cheques recebidos no layout RGBsys (services/financeiro/cheque_recebido/rgbsys.js e
 * controllers/financeiro/cheque_recebido.js → exportarRgbsys), sem banco:
 *   - layout: linha de exatamente 264 posições, posição de cada campo, cabeçalho, CRLF e Windows-1252;
 *   - CPF/CNPJ só quando o nome do cliente é igual ao emitente (sem diferenciar maiúsculas, acentos e espaços), cheque
 *     sem cliente com CPF zero, nota com chave de NF-e escolhida entre os títulos;
 *   - conferência: limite de 500, situações aceitas (C, X, T; as outras 422 com a lista), cheque fora das empresas
 *     liberadas (404), exportações anteriores pela auditoria, cabeçalho de uma ou de várias empresas;
 *   - controller: 403 sem 103.09 (nada consultado, sem auditoria), seleção inválida ou sem filtros (422, nunca os
 *     filtrados), auditoria em lote de cada cheque com o nome do arquivo;
 *   - data vazia como o desktop (30121899), cabeçalho da empresa do login primeiro, acento decomposto (NFD).
 * Rodar: npx jest test/financeiro/cheque_rgbsys.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub', xlog: 'xlog' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		agora: () => ({ data: '2026-12-06', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: () => false,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`),
}));
jest.mock('../../utils/parametros_cliente', () => ({
	colunasExistentes: jest.fn(async (tabela, lista) => lista), empresaDoLogin: jest.fn(async () => ({ filial: 1, MSG_EXPORTACAO_DUPLICATAS: 'MENSAGEM DO LOGIN' })),
}));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametros = require('../../utils/parametros_cliente');
const rgbsys = require('../../services/financeiro/cheque_recebido/rgbsys');
const regras = require('../../services/financeiro/cheque_recebido/regras');
const controller = require('../../controllers/financeiro/cheque_recebido');

const falso = b.__falso;
const ACESSO = { usuario: 7, todos: false, filiais: [1] };

/** Cheque como a consulta da exportação devolve. */
const cheque = (x = {}) => ({
	codigo: 12, numero: '000912', situacao: 'C', valor: 1234.56, cadastro: '2026-11-03', vencimento: '2026-12-20',
	banco: '001-9', agencia: '1234-5', conta: '56.789-0', emitente: 'José  da Silva', alinea: 0,
	cliente: 10, cliente_nome: 'JOSE DA SILVA', cliente_cpf: '123.456.789-09', filial_deposito: 0, filial_origem: 1, ...x,
});
const NOTA = { numero: '4567', total: 2500.1, chave: '41261212345678000199550010000045671000045678', serie: '1' };

/** Recorta a posição (1-based, inclusiva) da linha. */
const pos = (linha, de, ate) => linha.slice(de - 1, ate);

const resposta = () => {
	const res = { statusCode: 200, corpo: null, cabecalhos: {} };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.set = (h) => { Object.assign(res.cabecalhos, h); return res; };
	res.send = (c) => { res.corpo = c; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 5, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};

beforeEach(() => {
	jest.clearAllMocks();
	falso.limpar();
	helper.verificarPermissao.mockImplementation(async () => true);
	parametros.empresaDoLogin.mockImplementation(async () => ({ filial: 1, MSG_EXPORTACAO_DUPLICATAS: 'MENSAGEM DO LOGIN' }));
});

describe('layout da linha (264 posições)', () => {
	test('cada campo na sua posição', () => {
		const l = rgbsys.linha({ ...cheque({ alinea: 11 }), nota: NOTA });
		expect(l).toHaveLength(264);
		expect(pos(l, 1, 3)).toBe('001'); // banco só com números, cortado em 3
		expect(pos(l, 4, 8)).toBe('12345'); // agência só com números
		expect(pos(l, 9, 18)).toBe('0000567890'); // conta só com números, zeros à esquerda
		expect(pos(l, 19, 24)).toBe('000912');
		expect(pos(l, 25, 37)).toBe('0000000123456'); // valor em centavos
		expect(pos(l, 38, 47)).toBe('0003112026'); // 00 + ddmmaaaa do cadastro
		expect(pos(l, 48, 61)).toBe('00012345678909'); // CPF: cliente = emitente (sem acento, maiúsculas e espaços repetidos)
		expect(pos(l, 62, 63)).toBe('PR');
		expect(pos(l, 64, 103)).toBe('0020122026'.repeat(4));
		expect(pos(l, 104, 106)).toBe('011');
		expect(pos(l, 107, 146)).toBe(' '.repeat(40));
		expect(pos(l, 147, 176)).toBe('José  da Silva'.padEnd(30, ' '));
		expect(pos(l, 177, 188)).toBe(' '.repeat(12));
		expect(pos(l, 189, 202)).toBe('4567'.padEnd(14, ' ')); // número da nota com brancos à direita
		expect(pos(l, 203, 217)).toBe('000000000250010'); // total da nota em centavos
		expect(pos(l, 218, 261)).toBe(NOTA.chave);
		expect(pos(l, 262, 264)).toBe('1  ');
	});

	test('nome do cliente diferente do emitente: CPF zero', () => {
		const l = rgbsys.linha({ ...cheque({ emitente: 'Outra Pessoa' }), nota: null });
		expect(pos(l, 48, 61)).toBe('0'.repeat(14));
	});

	test('cheque sem cliente: CPF zero (no desktop dava erro)', () => {
		const l = rgbsys.linha({ ...cheque({ cliente: 0, cliente_nome: null, cliente_cpf: null }), nota: null });
		expect(l).toHaveLength(264);
		expect(pos(l, 48, 61)).toBe('0'.repeat(14));
	});

	test('sem título ou sem nota: campos da nota em branco e valor zerado', () => {
		const l = rgbsys.linha({ ...cheque(), nota: null });
		expect(pos(l, 189, 202)).toBe(' '.repeat(14));
		expect(pos(l, 203, 217)).toBe('0'.repeat(15));
		expect(pos(l, 218, 264)).toBe(' '.repeat(47));
	});

	test('data vazia ou inválida sai como o desktop grava: 30121899 (data zero do Delphi)', () => {
		const l = rgbsys.linha({ ...cheque({ cadastro: null, vencimento: '0000-00-00' }), nota: null });
		expect(l).toHaveLength(264);
		expect(pos(l, 38, 47)).toBe('0030121899');
		expect(pos(l, 64, 103)).toBe('0030121899'.repeat(4));
	});

	test('acento decomposto (NFD) é recomposto: não vira "?" e ocupa uma posição', () => {
		const nfd = 'José'.normalize('NFD');
		expect(nfd).toHaveLength(5);
		const l = rgbsys.linha({ ...cheque({ emitente: nfd }), nota: null });
		expect(l).toHaveLength(264);
		expect(pos(l, 147, 150)).toBe('José');
		const buf = rgbsys.paraWindows1252(nfd);
		expect([...buf]).toEqual([0x4A, 0x6F, 0x73, 0xE9]);
		expect(rgbsys.arquivo('', [{ ...cheque({ emitente: nfd }), nota: null }])).toHaveLength(266);
	});

	test('excesso cortado: emitente com mais de 30 caracteres e número com mais de 6', () => {
		const l = rgbsys.linha({ ...cheque({ emitente: 'A'.repeat(29) + 'BCDEF', numero: '12345678' }), nota: null });
		expect(l).toHaveLength(264);
		expect(pos(l, 19, 24)).toBe('123456');
		expect(pos(l, 147, 176)).toBe('A'.repeat(29) + 'B');
	});

	test('quebra de linha no emitente vira espaço (a linha continua com 264 posições)', () => {
		const l = rgbsys.linha({ ...cheque({ emitente: 'Linha\r\nDois' }), nota: null });
		expect(l).toHaveLength(264);
		expect(pos(l, 147, 157)).toBe('Linha  Dois');
	});
});

describe('arquivo (cabeçalho, CRLF e Windows-1252)', () => {
	test('cabeçalho na primeira linha, CRLF em todas e acento em um byte (É = 0xC9)', () => {
		const buf = rgbsys.arquivo('CABECALHO RGB', [{ ...cheque({ emitente: 'JOSÉ' }), nota: null }, { ...cheque({ codigo: 13 }), nota: null }]);
		const texto = buf.toString('latin1');
		const linhas = texto.split('\r\n');
		expect(linhas).toHaveLength(4); // cabeçalho, 2 cheques e o vazio depois do último CRLF
		expect(linhas[0]).toBe('CABECALHO RGB');
		expect(linhas[3]).toBe('');
		expect(Buffer.byteLength(linhas[1], 'latin1')).toBe(264);
		expect(texto.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
		const i = buf.indexOf(Buffer.from('JOS', 'latin1'));
		expect(buf[i + 3]).toBe(0xC9);
		expect(buf.length).toBe('CABECALHO RGB'.length + 2 + 2 * (264 + 2));
	});

	test('cabeçalho em branco: o arquivo começa pelos cheques', () => {
		const buf = rgbsys.arquivo('   ', [{ ...cheque(), nota: null }]);
		expect(buf.length).toBe(266);
		expect(buf.toString('latin1').startsWith('001')).toBe(true);
	});

	test('caracteres especiais do Windows-1252 e sem representação', () => {
		expect([...rgbsys.paraWindows1252('€“”')]).toEqual([0x80, 0x93, 0x94]);
		expect([...rgbsys.paraWindows1252('ç漢')]).toEqual([0xE7, 0x3F]);
	});

	test('nome do arquivo CHEQUES<ddmmaa>.txt', () => {
		expect(rgbsys.nomeArquivo('2026-12-06')).toBe('CHEQUES061226.txt');
	});
});

describe('conferência dos cheques pedidos', () => {
	test('situação fora de C, X e T: 422 com a lista dos cheques', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque(), cheque({ codigo: 13, numero: '000913', situacao: 'D' }), cheque({ codigo: 14, numero: '000914', situacao: 'S' })]);
		await expect(rgbsys.preparar({ codigos: [12, 13, 14] }, ACESSO)).rejects.toMatchObject({
			status: 422, detalhes: ['Cheque nº 000913 (código 13): Depositado', 'Cheque nº 000914 (código 14): Substituído'],
		});
	});

	test('cheque fora das empresas liberadas: 404 (a consulta usa as empresas do usuário)', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque()]);
		await expect(rgbsys.preparar({ codigos: [12, 99] }, ACESSO)).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/código 99/) });
		const sql = falso.consultar.mock.calls.map((c) => c[0]).find((s) => /ch\.CODIGO IN/.test(s));
		expect(sql).toMatch(/R\.FILIAL IN \(1\)/);
	});

	test('mais de 500 selecionados: 422 sem consultar', async () => {
		const codigos = Array.from({ length: 501 }, (_, i) => i + 1);
		await expect(rgbsys.preparar({ codigos }, ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/até 500/) });
		expect(falso.consultar).not.toHaveBeenCalled();
	});

	test('selecionados repetidos contam uma vez e mantêm a ordem da seleção', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque({ codigo: 12 }), cheque({ codigo: 13, situacao: 'T' })]);
		const r = await rgbsys.preparar({ codigos: [13, 12, 13] }, ACESSO);
		expect(r.cheques.map((c) => c.codigo)).toEqual([13, 12]);
		expect(r.quantidade).toBe(2);
	});

	test('sem seleção: os filtrados, até 500', async () => {
		falso.quando(/SELECT COUNT\(\*\) AS total/, [{ total: 501 }]);
		await expect(rgbsys.preparar({ filtros: { situacoes: 'C,X' } }, ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/501 cheques/) });
		falso.quando(/SELECT COUNT\(\*\) AS total/, [{ total: 2 }]);
		falso.quando(/ORDER BY/, [cheque(), cheque({ codigo: 13 })]);
		const r = await rgbsys.preparar({ filtros: { situacoes: 'C,X' } }, ACESSO);
		expect(r.quantidade).toBe(2);
	});

	test('exportações anteriores pela auditoria (a última de cada cheque)', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque(), cheque({ codigo: 13 })]);
		falso.quando(/xlog\.log_alteracao/, (r) => {
			expect(r.registros).toEqual(['12', '13']);
			return [
				{ registro: '12', data_hora: '2026-12-01 09:00:00', usuario: 'ANA', alteracoes: JSON.stringify([{ campo: 'exportacao_rgbsys', para: 'CHEQUES011226.txt' }]) },
				{ registro: '12', data_hora: '2026-12-02 09:00:00', usuario: 'BIA', alteracoes: JSON.stringify([{ campo: 'exportacao_rgbsys', para: 'CHEQUES021226.txt' }]) },
			];
		});
		const r = await rgbsys.preparar({ codigos: [12, 13] }, ACESSO);
		expect(r.ja_exportados).toEqual([{ codigo: 12, numero: '000912', data_hora: '2026-12-02 09:00:00', usuario: 'BIA', arquivo: 'CHEQUES021226.txt' }]);
		expect(r.conteudo).toBeUndefined();
	});

	test('nota escolhida: a primeira com chave de NF-e pela ordem do título; sem chave, a primeira', async () => {
		falso.quando(/fin\.contas_cheques CC/, [
			{ cheque: 12, titulo: 5, filial: 1, nota: 50, numero: '100', total: 10, chave: '', serie: '2' },
			{ cheque: 12, titulo: 6, filial: 1, nota: 60, numero: '200', total: 20, chave: 'C'.repeat(44), serie: '1' },
			{ cheque: 13, titulo: 7, filial: 1, nota: 70, numero: '300', total: 30, chave: '', serie: '3' },
			{ cheque: 13, titulo: 8, filial: 1, nota: null },
		]);
		const notas = await rgbsys.notasDe([12, 13]);
		expect(notas.get(12).nota).toMatchObject({ numero: '200', chave: 'C'.repeat(44) });
		expect(notas.get(13).nota).toMatchObject({ numero: '300', chave: '' });
		const sql = falso.consultar.mock.calls[0][0];
		expect(sql).toMatch(/COALESCE\(N\.CANCELADA, 'N'\)/);
		expect(sql).toMatch(/ORDER BY CC\.CHEQ_EMIT_RECEB, CC\.CT_PAGAR_RECEB/);
		expect(sql).toMatch(/pri\.cad_nf N ON N\.CODIGO = R\.CHAVE_MVTO/);
	});
});

test('notas canceladas só quando não há outra', async () => {
	falso.quando(/fin\.contas_cheques CC/, [
		{ cheque: 12, titulo: 5, filial: 1, nota: 50, cancelada: 1, numero: '100', total: 10, chave: 'A'.repeat(44), serie: '1' },
		{ cheque: 12, titulo: 6, filial: 1, nota: 60, cancelada: 0, numero: '200', total: 20, chave: '', serie: '1' },
		{ cheque: 13, titulo: 7, filial: 1, nota: 70, cancelada: 1, numero: '300', total: 30, chave: 'B'.repeat(44), serie: '1' },
	]);
	const notas = await rgbsys.notasDe([12, 13]);
	expect(notas.get(12).nota).toEqual({ numero: '200', total: 20, chave: '', serie: '1' });
	expect(notas.get(13).nota).toMatchObject({ numero: '300' });
});

describe('cabeçalho por empresa', () => {
	test('uma empresa só: vale primeiro o parâmetro da empresa do login (como o desktop)', async () => {
		falso.quando(/pri\.empresas WHERE FILIAL IN/, [{ filial: 2, msg: 'MSG DA 2' }]);
		expect(await rgbsys.cabecalho([2, 2])).toBe('MENSAGEM DO LOGIN');
		expect(falso.consultar).not.toHaveBeenCalled();
	});

	test('uma empresa só com o login em branco: o parâmetro da empresa dos cheques', async () => {
		parametros.empresaDoLogin.mockImplementation(async () => ({ filial: 1, MSG_EXPORTACAO_DUPLICATAS: null }));
		falso.quando(/pri\.empresas WHERE FILIAL IN/, [{ filial: 2, msg: 'MSG DA 2' }]);
		expect(await rgbsys.cabecalho([2, 2])).toBe('MSG DA 2');
	});

	test('login e empresas em branco: sem cabeçalho', async () => {
		parametros.empresaDoLogin.mockImplementation(async () => ({ filial: 1, MSG_EXPORTACAO_DUPLICATAS: '' }));
		falso.quando(/pri\.empresas WHERE FILIAL IN/, [{ filial: 2, msg: '' }]);
		expect(await rgbsys.cabecalho([2])).toBe('');
	});

	test('várias empresas: o da empresa do login; em branco, o primeiro não vazio', async () => {
		falso.quando(/pri\.empresas WHERE FILIAL IN/, [{ filial: 2, msg: '' }, { filial: 3, msg: 'MSG DA 3' }]);
		expect(await rgbsys.cabecalho([3, 2])).toBe('MENSAGEM DO LOGIN');
		parametros.empresaDoLogin.mockImplementation(async () => ({ filial: 1, MSG_EXPORTACAO_DUPLICATAS: '  ' }));
		expect(await rgbsys.cabecalho([3, 2])).toBe('MSG DA 3');
	});
});

describe('o que a situação permite', () => {
	test.each([['C', true], ['X', true], ['T', true], ['D', false], ['P', false], ['S', false]])('situação %s → exportar_rgbsys %s', (situacao, pode) => {
		expect(regras.acoes({ situacao }, 7).exportar_rgbsys.pode).toBe(pode);
	});
});

describe('controller', () => {
	test('sem 103.09: 403 com o caminho, nada consultado e sem auditoria', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '103.09');
		const res = await pedir(controller.exportarRgbsys, { body: { codigos: [12] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('103.09');
		expect(res.corpo.message).toMatch(/103 - Cheques recebidos/);
		expect(falso.consultar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('conferir: devolve a quantidade e os já exportados, sem arquivo e sem auditoria', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque()]);
		const res = await pedir(controller.exportarRgbsys, { body: { codigos: [12], conferir: 1 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ nome: 'CHEQUES061226.txt', quantidade: 1, valor: 1234.56, ja_exportados: [] });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('exportar: arquivo Windows-1252 e auditoria em cada cheque com o nome do arquivo', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque(), cheque({ codigo: 13, numero: '000913', situacao: 'T', emitente: 'Ação Ltda', cliente: 0, cliente_nome: null })]);
		falso.quando(/pri\.empresas WHERE FILIAL IN/, [{ filial: 1, msg: 'CABECALHO' }]);
		const res = await pedir(controller.exportarRgbsys, { body: { codigos: '12,13' } });
		expect(res.statusCode).toBe(200);
		expect(res.cabecalhos['Content-Type']).toBe('text/plain; charset=windows-1252');
		expect(res.cabecalhos['Content-Disposition']).toBe('attachment; filename="CHEQUES061226.txt"');
		const linhas = res.corpo.toString('latin1').split('\r\n');
		expect(linhas[0]).toBe('MENSAGEM DO LOGIN'); // empresa do login primeiro, como o desktop
		expect(linhas[1]).toHaveLength(264);
		expect(linhas[2]).toContain('Ação Ltda');
		expect(pos(linhas[2], 48, 61)).toBe('0'.repeat(14));
		expect(auditoria.registrarLote).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		const lote = auditoria.registrarLote.mock.calls[0][1];
		expect(lote).toHaveLength(2);
		const chamada = lote[0];
		expect(chamada).toMatchObject({
			tabela: 'cheques', registroId: 12, acao: 'A', antes: { exportacao_rgbsys: '' }, depois: { exportacao_rgbsys: 'CHEQUES061226.txt' },
			rotulos: { exportacao_rgbsys: 'Exportação RGBsys' },
		});
	});

	test('erro de situação chega como 422 com a lista', async () => {
		falso.quando(/ch\.CODIGO IN \(:lista\)/, [cheque({ situacao: 'P' })]);
		const res = await pedir(controller.exportarRgbsys, { body: { codigos: [12] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Cheque nº 000912 (código 12): Usado em pagamento']);
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test.each([
		['códigos inválidos', { codigos: ['abc'] }],
		['códigos inválidos com filtros', { codigos: ['abc', 'x1'], filtros: { situacoes: 'C,X' } }],
		['texto sem código válido', { codigos: 'abc,,' }],
		['código zero', { codigos: [0] }],
	])('seleção sem código válido (%s): 422 e nunca os filtrados', async (_nome, body) => {
		const res = await pedir(controller.exportarRgbsys, { body });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Nenhum cheque válido selecionado.');
		expect(falso.consultar).not.toHaveBeenCalled();
	});

	test.each([
		['corpo vazio', {}],
		['filtros como lista', { filtros: ['C'] }],
		['filtros como texto', { filtros: 'situacoes=C' }],
		['codigos vazio sem filtros', { codigos: [] }],
	])('sem seleção e sem filtros (%s): 422', async (_nome, body) => {
		const res = await pedir(controller.exportarRgbsys, { body });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/Selecione os cheques ou informe os filtros/);
		expect(falso.consultar).not.toHaveBeenCalled();
	});

	test('serviço: seleção só com códigos inválidos ou sem filtros também dá 422', async () => {
		await expect(rgbsys.preparar({ codigos: ['x', 0] }, ACESSO)).rejects.toMatchObject({ status: 422, message: 'Nenhum cheque válido selecionado.' });
		await expect(rgbsys.preparar({ codigos: [] }, ACESSO)).rejects.toMatchObject({ status: 422 });
		expect(falso.consultar).not.toHaveBeenCalled();
	});
});
