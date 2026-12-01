/* Rotina única da troca de status do pedido (services/vendas/status_pedido.js) e a trava contra troca fora dela. */
const fs = require('fs');
const path = require('path');

jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo' }));
const chamadas = [];
let mockStatusAtual = 3;
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		chamadas.push({ sql: String(sql), r: opcoes.replacements || {}, t: opcoes.transaction });
		if (/FROM demo_principal\.cad_orca/.test(sql)) return [{ status: mockStatusAtual }];
		if (/FROM demo_publico\.cad_status/.test(sql)) return [{ d: { 3: 'Em separação', 5: 'Separado' }[opcoes.replacements.c] || '' }];
		return [];
	}),
}));
const status = require('../../services/vendas/status_pedido');

beforeEach(() => { chamadas.length = 0; mockStatusAtual = 3; });

describe('texto do log de status', () => {
	test('formato do desktop com o status anterior e a origem', () => {
		expect(status.textoHistorico({ codigo: 123, de: 3, para: 5, descricaoDe: 'Em separação', descricaoPara: 'Separado', origem: 'separação finalizada no aplicativo por Carla' }))
			.toBe('Alteração de status do Orçamento: 123(5/Separado) - antes: 3/Em separação - separação finalizada no aplicativo por Carla');
	});
	test('sem status anterior (inclusão) e tirando o status (0/Nenhum)', () => {
		expect(status.textoHistorico({ codigo: 7, para: 5, descricaoPara: 'Separado', origem: 'incluído com este status' })).toBe('Alteração de status do Orçamento: 7(5/Separado) - incluído com este status');
		expect(status.textoHistorico({ codigo: 7, de: 5, para: 0, descricaoDe: 'Separado' })).toBe('Alteração de status do Orçamento: 7(0/Nenhum) - antes: 5/Separado');
	});
});

describe('trocar', () => {
	test('muda o status e grava a linha do log na mesma transação', async () => {
		const t = { id: 'trans' };
		const r = await status.trocar(t, { codigo: 10, para: 5, apelido: 'Carla', computador: 'APLICATIVO', origem: 'teste' });
		expect(r).toMatchObject({ mudou: true, de: 3, para: 5 });
		const upd = chamadas.find((c) => /UPDATE demo_principal\.cad_orca SET STATUS/.test(c.sql));
		const log = chamadas.find((c) => /INSERT INTO demo_xlog\.log_status/.test(c.sql));
		expect(upd.r).toEqual({ s: 5, c: 10 });
		expect(log.t).toBe(t);
		expect(log.r).toMatchObject({ apelido: 'Carla', computador: 'APLICATIVO', status: 5, codigo: 10 });
		expect(log.r.historico).toBe('Alteração de status do Orçamento: 10(5/Separado) - antes: 3/Em separação - teste');
		expect(chamadas.every((c) => c.t === t)).toBe(true);
	});
	test('mesmo status: não grava nada', async () => {
		mockStatusAtual = 5;
		const r = await status.trocar({}, { codigo: 10, para: 5 });
		expect(r.mudou).toBe(false);
		expect(chamadas.some((c) => /^\s*(UPDATE|INSERT)/.test(c.sql))).toBe(false);
	});
});

describe('trava: o status do pedido só muda por onde grava o log de status', () => {
	// Arquivos que trocam cad_orca.STATUS e gravam o log (status_pedido.registrar/trocar). Código novo que troque o
	// status deve usar services/vendas/status_pedido.js; a lista só cresce com um motivo.
	const PERMITIDOS = new Set([
		'services/vendas/status_pedido.js', // rotina única
		'controllers/vendas/pedido_venda.js', // trocarStatus: UPDATE + status_pedido.registrar na mesma transação
		'controllers/vendas/status.js', // update_os: código sem rota (morto), não é chamado
	]);
	const raiz = path.join(__dirname, '..', '..');
	function arquivos(dir) {
		return fs.readdirSync(path.join(raiz, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
	}
	test('ninguém mais faz UPDATE de cad_orca.STATUS nem pedido.update({ status })', () => {
		const padroes = [/cad_orca[`\s]*SET[^;`]*\bSTATUS\s*=/i, /\b[Pp]edido\.update\(\s*\{\s*status\s*:/];
		const achados = [];
		for (const f of [...arquivos('services'), ...arquivos('controllers')]) {
			if (PERMITIDOS.has(f.split(path.sep).join('/'))) continue;
			const txt = fs.readFileSync(path.join(raiz, f), 'utf8');
			txt.split('\n').forEach((l, i) => { if (padroes.some((p) => p.test(l))) achados.push(`${f}:${i + 1}`); });
		}
		expect(achados).toEqual([]);
	});
});
