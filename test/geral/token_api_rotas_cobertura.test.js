/*
 * Todo GET, POST e PUT da API pode ser chamado por um token de integração com a permissão da tela (chamado 52553): este
 * teste monta todas as rotas e reprova a que não estiver em utils/token_api_rotas_telas.js nem em FORA (com o motivo).
 * Rodar: npx jest test/geral/token_api_rotas_cobertura
 */
const express = require('express');
const { permissaoDaRota, permissaoDeOrigem, FORA } = require('../../utils/token_api_rotas');
const { TELAS } = require('../../utils/token_api_rotas_telas');
const contador = require('../../utils/contador_rotas');

const caminhoDo = (camada) => {
	const chaves = [...(camada.keys || [])];
	return camada.regexp.source.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\\\/\?\$$/, '')
		.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${(chaves.shift() || {}).name}`).replace(/\\(.)/g, '$1');
};
function listarRotas() {
	const app = express();
	require('../../endpoints')(app);
	const rotas = [];
	(function percorrer(pilha, base) {
		for (const camada of pilha) {
			if (camada.route) for (const p of [].concat(camada.route.path)) for (const m of Object.keys(camada.route.methods)) rotas.push([m.toUpperCase(), (base + (p === '/' ? '' : p)) || '/']);
			else if (camada.handle && camada.handle.stack) percorrer(camada.handle.stack, base + caminhoDo(camada));
		}
	}(app._router.stack, ''));
	return rotas;
}
const chamado = (caminho) => caminho.replace(/:[A-Za-z_]+(\([^)]*\))?\??/g, '1');
const estaFora = (caminho) => FORA.some(([p]) => caminho === p || (p !== '/' && caminho.startsWith(`${p}/`)));

let rotas;
beforeAll(() => { rotas = listarRotas(); }, 120000);

test('toda rota de consulta e gravação está liberada com permissão ou está na lista das que ficam de fora', () => {
	expect(rotas.length).toBeGreaterThan(4000);
	const faltam = rotas.filter(([m, c]) => ['GET', 'POST', 'PUT', 'PATCH'].includes(m) && !estaFora(c) && !permissaoDaRota(m, chamado(c)).permitido);
	expect(faltam.map((r) => r.join(' '))).toEqual([]);
});

test('o que fica de fora não é liberado (só a consulta das permissões do próprio token)', () => {
	const abertas = rotas.filter(([m, c]) => estaFora(c) && permissaoDaRota(m, chamado(c)).permitido);
	expect(abertas.map((r) => r.join(' '))).toEqual(['GET /auth/acesso']);
	for (const [, motivo] of FORA) expect(motivo).toBeTruthy();
});

test('os códigos têm o formato do catálogo e nenhum prefixo se repete', () => {
	const codigos = TELAS.flatMap(([, , leitura, gravacao]) => [leitura, gravacao && typeof gravacao === 'object' && !Array.isArray(gravacao) ? Object.values(gravacao) : gravacao].flat(2));
	expect(codigos.filter((c) => typeof c === 'string' && c !== 'NA_ROTA' && !/^\d{3,4}\.\d{2,3}$/.test(c))).toEqual([]);
	const prefixos = TELAS.map(([p]) => p);
	expect(prefixos.filter((p, i) => prefixos.indexOf(p) !== i)).toEqual([]);
});

test('token que já existia não perde acesso: a permissão de antes continua bastando', () => {
	const perdeu = rotas.filter(([m, c]) => {
		const antes = permissaoDeOrigem(m, chamado(c));
		const agora = permissaoDaRota(m, chamado(c));
		if (!antes.permitido) return false;
		return !agora.permitido || (agora.codigos.length > 0 && !antes.codigos.some((x) => agora.codigos.includes(x)));
	});
	expect(perdeu.map(([m, c]) => `${m} ${c} ${permissaoDeOrigem(m, chamado(c)).codigo} > ${permissaoDaRota(m, chamado(c)).codigos}`)).toEqual([]);
});

test('o contador, que é de fora da empresa, não ganha nenhuma rota nova', () => {
	const ganhou = rotas.filter(([m, c]) => contador.permissaoDaRota(m, chamado(c)).permitido && !permissaoDeOrigem(m, chamado(c)).permitido
		&& !contador.ROTAS.some(([p]) => new RegExp(`^${p.replace('$', '').replace(/:id/g, '[^/]+')}(/|$)`).test(chamado(c))));
	expect(ganhou).toEqual([]);
	for (const [m, c] of [['GET', '/agenda'], ['POST', '/pedidos_venda'], ['GET', '/mv_conta'], ['GET', '/holerite'], ['POST', '/veiculos/1/ordens_servico']]) {
		expect(contador.permissaoDaRota(m, c).permitido).toBe(false);
	}
});
